"""Generate data/terminal-mascot.json: the mascot's poses as small pixel frames for the terminal.

The terminal has no Svg, so the mascot there (mascot.terminal, hooks/src/terminal-mascot.js) is a Raster of
half-block or quadrant-block cells (mascot.terminal.size; the runtime makes both from these pixels). The runtime never rasterizes anything: it reads the frames this script writes from the
drawings in assets/mascot/ (the same files the Desktop band draws).

Why a rasterizer of its own and not rsvg-convert, cairosvg or ImageMagick: every bundled drawing is nothing but
<rect x y width height fill> inside <g class="cm-frame cm-frame-N"> groups (no transform, no path, no gradient,
no nesting), and the animation is only `opacity` switched by steps(1, end) keyframes on those groups. A converter
would draw every frame at once (it does not run the CSS), so the frames would have to be split out anyway; with
rects alone, painting them in document order on an integer grid is exact. A drawing with anything else in it is
refused (the script stops) rather than drawn wrong.

It also writes data/terminal-mascot-image.json, the same poses as PNG frames at the drawings' own size for terminals
that draw pictures (mascot.terminal.look, see build_image).

    python3 tools/build_terminal_mascot.py            # write data/terminal-mascot.json and terminal-mascot-image.json
    python3 tools/build_terminal_mascot.py --check    # fail if either is stale (CI; the PNGs by their pixels)
    python3 tools/build_terminal_mascot.py --preview  # print every state's frames in colour (truecolor terminal)
"""
import base64
import glob
import json
import os
import re
import struct
import sys
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "mascot")
OUT = os.path.join(ROOT, "data", "terminal-mascot.json")

# The box of the drawing's canvas (viewBox -20 -40 240 220) kept for the terminal: the body (y 70-156) and its
# arms (x 33-170) with a little room, the same box for every state so the body never jumps between poses. What
# sits higher (a thought bubble, helpers above the head) is cut: at this size it would be a few stray pixels.
CROP = (28, 66, 144, 96)  # x, y, w, h in drawing units (12 units a pixel both ways)
PX_W, PX_H = 12, 8  # pixels: 12 cells wide, 8 half-block pixels = 4 rows tall
# Each pose plays at its drawing's own speed: its tick is its shortest step (after the steps that look the same once
# shrunk are merged), but never under TICK_FLOOR_MS (12.5 frames a second at most, for the terminal's sake: a step
# shorter than that lasts one tick); each step then lasts as many whole ticks as is nearest to its own length.
TICK_FLOOR_MS = 80
TICK_MAX_MS = 2000
# A pixel is drawn when at least this share of it is painted; an ink pixel (the eyes, the outlines) wins over the
# body colour when at least INK_SHARE of the pixel is ink, so the face survives the shrink.
FILL_SHARE = 0.4
INK_SHARE = 0.18
SUB = 2  # sub-steps per drawing unit (walking.svg has half units)

RECT = re.compile(r'<rect\s+x="(-?[\d.]+)"\s+y="(-?[\d.]+)"\s+width="([\d.]+)"\s+height="([\d.]+)"\s+fill="([^"]+)"\s*/>')
GROUP = re.compile(r'<g class="cm-frame cm-frame-(\d+)">(.*?)</g>', re.S)
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")


def fail(msg):
    sys.exit(f"build_terminal_mascot: {msg}")


def colour(fill):
    """fill="var(--cm-color, #DD775B)" -> the fallback the Desktop draws; a plain #rrggbb as is."""
    m = re.fullmatch(r"var\(--[\w-]+,\s*(#[0-9A-Fa-f]{6})\)", fill.strip())
    c = m.group(1) if m else fill.strip()
    if not HEX.match(c):
        fail(f"a fill it cannot read: {fill}")
    return c.upper()


def parse(path):
    text = open(path, encoding="utf-8").read()
    style = re.search(r"<style>(.*?)</style>", text, re.S)
    if not style:
        fail(f"{path}: no <style>")
    body = re.sub(r"<style>.*?</style>|<title>.*?</title>", "", text, flags=re.S)
    tags = set(re.findall(r"<([a-zA-Z]+)", body))
    if not tags <= {"svg", "g", "rect"}:
        fail(f"{path}: elements this rasterizer does not draw: {sorted(tags - {'svg', 'g', 'rect'})}")
    if "transform" in body:
        fail(f"{path}: a transform")
    frames = {}
    for m in GROUP.finditer(body):
        rects = []
        for r in RECT.finditer(m.group(2)):
            x, y, w, h = (float(v) for v in r.groups()[:4])
            rects.append((x, y, w, h, colour(r.group(5))))
        if len(rects) != m.group(2).count("<rect"):
            fail(f"{path}: a rect it cannot read in frame {m.group(1)}")
        frames[int(m.group(1))] = rects
    if not frames or "<g" in "".join(m.group(2) for m in GROUP.finditer(body)):
        fail(f"{path}: no frames, or nested groups")
    css = style.group(1)
    props = set(re.findall(r"[{;]\s*([a-z-]+)\s*:", css))
    if not props <= {"opacity", "animation", "animation-play-state"}:
        fail(f"{path}: animated properties other than opacity: {sorted(props)}")
    # frame -> (keyframes name, seconds)
    anim = {}
    for m in re.finditer(r"\.cm-frame-(\d+)\s*\{\s*animation:\s*([\w-]+)\s+calc\(([\d.]+)s[^)]*\)\s*\)?\s*steps\(1,\s*end\)", css):
        anim[int(m.group(1))] = (m.group(2), float(m.group(3)))
    keyframes = {}
    for m in re.finditer(r"@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}", css):
        stops = [(float(p), float(o)) for p, o in re.findall(r"([\d.]+)%\s*\{\s*opacity:\s*([\d.]+);?\s*\}", m.group(2))]
        keyframes[m.group(1)] = sorted(stops)
    durations = {d for _, d in anim.values()}
    if len(durations) != 1 or set(anim) != set(frames):
        fail(f"{path}: frames without one shared animation length")
    return frames, {f: keyframes[name] for f, (name, _) in anim.items()}, durations.pop()


def timeline(stops_by_frame, seconds):
    """[(visible frame numbers in document order, milliseconds)] over one cycle, steps(1, end)."""
    cuts = sorted({p for stops in stops_by_frame.values() for p, _ in stops} | {0.0, 100.0})
    out = []
    for a, b in zip(cuts, cuts[1:]):
        if b <= a:
            continue
        shown = []
        for f in sorted(stops_by_frame):
            value = 0.0
            for p, o in stops_by_frame[f]:
                if p <= a:
                    value = o
            if value >= 0.5:
                shown.append(f)
        out.append((tuple(shown), (b - a) / 100.0 * seconds * 1000))
    return out


def paint(frames, shown, sub):
    """The visible frames painted in document order on CROP, `sub` grid cells per drawing unit: rows of colours
    ('#RRGGBB', or None where nothing is painted)."""
    cx, cy, cw, ch = CROP
    gw, gh = int(cw * sub), int(ch * sub)
    grid = [[None] * gw for _ in range(gh)]
    for f in shown:
        for x, y, w, h, c in frames[f]:
            x0 = max(0, round((x - cx) * sub))
            y0 = max(0, round((y - cy) * sub))
            x1 = min(gw, round((x + w - cx) * sub))
            y1 = min(gh, round((y + h - cy) * sub))
            for yy in range(y0, y1):
                row = grid[yy]
                for xx in range(x0, x1):
                    row[xx] = c
    return grid


def rasterize(frames, shown):
    """The visible frames painted in order on the crop, shrunk to PX_W x PX_H: one string, '.' for an empty pixel
    and the colour's #RRGGBB elsewhere joined by '|' (the palette is made afterwards)."""
    grid = paint(frames, shown, SUB)
    gh, gw = len(grid), len(grid[0])
    pixels = []
    for py in range(PX_H):
        for px in range(PX_W):
            gx0, gx1 = px * gw // PX_W, (px + 1) * gw // PX_W
            gy0, gy1 = py * gh // PX_H, (py + 1) * gh // PX_H
            counts = {}
            total = (gx1 - gx0) * (gy1 - gy0)
            for yy in range(gy0, gy1):
                for xx in range(gx0, gx1):
                    c = grid[yy][xx]
                    if c is not None:
                        counts[c] = counts.get(c, 0) + 1
            painted = sum(counts.values())
            if total == 0 or painted / total < FILL_SHARE and counts.get("#000000", 0) / max(1, total) < INK_SHARE:
                pixels.append(None)
                continue
            if counts.get("#000000", 0) / total >= INK_SHARE:
                pixels.append("#000000")
                continue
            pixels.append(max(sorted(counts), key=lambda k: counts[k]))
    return pixels


def steps(seq):
    """[(look index, ms)] over one cycle -> (ticks, tick ms): neighbours that look the same are one step; every step
    lasts whole ticks, at least one."""
    merged = []
    for i, ms in seq:
        if merged and merged[-1][0] == i:
            merged[-1][1] += ms
        else:
            merged.append([i, ms])
    if len(merged) > 1 and merged[0][0] == merged[-1][0]:
        merged[0][1] += merged.pop()[1]
    tick = min(TICK_MAX_MS, max(TICK_FLOOR_MS, round(min(ms for _, ms in merged))))
    ticks = []
    for i, ms in merged:
        ticks += [i] * max(1, round(ms / tick))
    return ticks, tick


def poses(look):
    """Every drawing in assets/mascot -> {name: (unique looks, ticks, tick ms)}, `look(frames, shown)` making one
    step's picture (anything comparable)."""
    files = sorted(glob.glob(os.path.join(SRC, "*.svg")))
    if not files:
        fail("no drawings in assets/mascot")
    out = {}
    for path in files:
        name = os.path.basename(path)[:-4]
        frames, stops, seconds = parse(path)
        uniq = []
        seq = []
        for shown, ms in timeline(stops, seconds):
            px = look(frames, shown)
            if px not in uniq:
                uniq.append(px)
            seq.append([uniq.index(px), ms])
        ticks, tick = steps(seq)
        out[name] = (uniq, ticks, tick)
    return out


def build():
    states = {}
    used = []
    for name, (uniq, ticks, tick) in poses(rasterize).items():
        for px in uniq:
            for c in px:
                if c is not None and c not in used:
                    used.append(c)
        states[name] = {"uniq": uniq, "ticks": ticks, "tickMs": tick}
    used.sort()
    if len(used) > 36:
        fail("more than 36 colours")
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    data = {
        "_": "GENERATED by tools/build_terminal_mascot.py from assets/mascot/*.svg; do not edit by hand. See assets/mascot/NOTICE.md.",
        "version": 2,
        "columns": PX_W,
        "rows": PX_H // 2,
        "palette": used,
        "states": {
            name: {
                "frames": ["".join("." if c is None else digits[used.index(c)] for c in px) for px in s["uniq"]],
                "tickMs": s["tickMs"],
                "ticks": s["ticks"],
            }
            for name, s in sorted(states.items())
        },
    }
    return json.dumps(data, indent=1, sort_keys=False) + "\n"


# ---- image mode: the real drawings as PNG frames (data/terminal-mascot-image.json) ---------------------------------
# For terminals that draw pictures (mascot.terminal.look; kitty, Ghostty, iTerm2 3.5+), each step of each pose at the
# drawings' own resolution: one pixel a drawing unit (the rects sit on whole units; walking's half units round), on
# the same CROP as the block frames, so the picture fills the same box of cells (144 x 96 pixels, 3:2, as 6 x 2 or
# 12 x 4 cells of 1:2 each). Steps are merged where the full-size pictures are the same, so a pose keeps every motion
# the drawing has; each pose has its own tick as above.
IMG_OUT = os.path.join(ROOT, "data", "terminal-mascot-image.json")
IMG_SUB = 1


def picture(frames, shown):
    return tuple(tuple(row) for row in paint(frames, shown, IMG_SUB))


def png_chunk(kind, data):
    return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)


def png(rows, palette):
    """An indexed PNG (colour type 3, 8 bits): index 0 transparent, palette[i - 1] after it."""
    h, w = len(rows), len(rows[0])
    index = {c: i + 1 for i, c in enumerate(palette)}
    raw = b"".join(b"\x00" + bytes(0 if c is None else index[c] for c in row) for row in rows)
    plte = b"\x00\x00\x00" + b"".join(bytes.fromhex(c[1:]) for c in palette)
    return (
        b"\x89PNG\r\n\x1a\n"
        + png_chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 3, 0, 0, 0))
        + png_chunk(b"PLTE", plte)
        + png_chunk(b"tRNS", b"\x00")
        + png_chunk(b"IDAT", zlib.compress(raw, 9))
        + png_chunk(b"IEND", b"")
    )


def build_image():
    found = poses(picture)
    used = sorted({c for uniq, _, _ in found.values() for pic in uniq for row in pic for c in row if c is not None})
    if len(used) > 255:
        fail("more than 255 colours")
    cx, cy, cw, ch = CROP
    data = {
        "_": "GENERATED by tools/build_terminal_mascot.py from assets/mascot/*.svg; do not edit by hand. See assets/mascot/NOTICE.md.",
        "version": 1,
        "width": int(cw * IMG_SUB),
        "height": int(ch * IMG_SUB),
        "states": {
            name: {
                "frames": [base64.b64encode(png(pic, used)).decode("ascii") for pic in uniq],
                "tickMs": tick,
                "ticks": ticks,
            }
            for name, (uniq, ticks, tick) in sorted(found.items())
        },
    }
    return json.dumps(data, indent=1, sort_keys=False) + "\n"


def png_content(b64):
    """A PNG's chunks with its image data decompressed: what --check compares, so another zlib (CI's) that packs the
    same pixels into other bytes is not stale."""
    raw = base64.b64decode(b64)
    out = []
    i = 8
    while i < len(raw):
        (n,) = struct.unpack(">I", raw[i:i + 4])
        kind, body = raw[i + 4:i + 8], raw[i + 8:i + 8 + n]
        out.append((kind, zlib.decompress(body) if kind == b"IDAT" else body))
        i += 12 + n
    return raw[:8], out


def image_content(text):
    try:
        d = json.loads(text)
        for s in d["states"].values():
            s["frames"] = [png_content(f) for f in s["frames"]]
        return d
    except Exception:
        return None


def preview(text):
    data = json.loads(text)
    pal = data["palette"]
    digits = "0123456789abcdefghijklmnopqrstuvwxyz"
    w, rows = data["columns"], data["rows"]
    for name, s in data["states"].items():
        print(f"{name}: {len(s['frames'])} frames, {len(s['ticks'])} ticks of {s['tickMs']} ms")
        lines = [""] * rows
        for fr in s["frames"]:
            for r in range(rows):
                out = ""
                for x in range(w):
                    top, bot = fr[(2 * r) * w + x], fr[(2 * r + 1) * w + x]
                    rgb = lambda ch: tuple(int(pal[digits.index(ch)][k:k + 2], 16) for k in (1, 3, 5))
                    if top == "." and bot == ".":
                        out += "\x1b[0m "
                    elif bot == ".":
                        out += "\x1b[0m\x1b[38;2;%d;%d;%dm▀" % rgb(top)
                    elif top == ".":
                        out += "\x1b[0m\x1b[38;2;%d;%d;%dm▄" % rgb(bot)
                    else:
                        out += "\x1b[38;2;%d;%d;%dm\x1b[48;2;%d;%d;%dm▀" % (rgb(top) + rgb(bot))
                lines[r] += out + "\x1b[0m  "
        print("\n".join(lines))


def main():
    text = build()
    if "--preview" in sys.argv:
        preview(text)
        return
    image = build_image()
    if "--check" in sys.argv:
        current = open(OUT, encoding="utf-8").read() if os.path.exists(OUT) else ""
        if current != text:
            sys.exit("data/terminal-mascot.json is stale: run python3 tools/build_terminal_mascot.py")
        current = open(IMG_OUT, encoding="utf-8").read() if os.path.exists(IMG_OUT) else ""
        if image_content(current) is None or image_content(current) != image_content(image):
            sys.exit("data/terminal-mascot-image.json is stale: run python3 tools/build_terminal_mascot.py")
        print("data/terminal-mascot.json and data/terminal-mascot-image.json up to date")
        return
    open(OUT, "w", encoding="utf-8").write(text)
    open(IMG_OUT, "w", encoding="utf-8").write(image)
    print("wrote data/terminal-mascot.json", len(text), "bytes and data/terminal-mascot-image.json", len(image), "bytes")


main()
