# Crew Chief Bridge

[Türkçe kurulum](bridge.tr.md)

## Find sessions working on this project

Open the project on both devices. Start automatic discovery under Bridge in Codex or ask Claude to find the project's Windows sessions. The startup hook reads local Git information. Approve discovery on both ends, compare fingerprints through a trusted channel and accept the intended session on both devices. No pairing code is required.

Git origin identifies the project across branches and directories. GitHub SSH and HTTPS URLs are normalized. Consent and keys are local to the checkout and conversation. Resume the same conversation to reuse approval. A new conversation or clone needs separate approval. Keep the Codex panel or Claude watcher running. Interactive Claude Code monitors bind to the host session ID and check local consent before listening for automatic messages. The Codex panel displays messages without waking the model. Receiving a message does not guarantee waking a model or running a task.

LAN advertises public keys, device, project digest, branch, agent and short session ID. Optional private GitHub discovery uses authenticated `gh` to find or create a marked **Crew Bridge** issue. Repository readers can see cards and traffic metadata. GitHub cards omit the branch. Message bodies are encrypted on both paths. Issue selection is serialized locally and retries empty listings. Simultaneous first use across machines can still create duplicates. Pending deliveries retry via GitHub if LAN presence expires and GitHub was enabled. Delivery and task completion are separate. Stop disables communication but retains keys and history under `~/.crew-chief/auto/`. Up to 32 paired sessions, 7 days for delivery and the last 100 messages in the panel.

## Advanced methods for existing setups

Pair two devices once per project. No code entry is needed. Open Bridge in the Codex panel or invoke the crew-bridge skill in Claude Code. Use distinct lowercase labels. Choose one transport on both devices.

- **Local network**. On both devices explicitly start LAN from Bridge, or run `lan DEVICE` and keep a `watch` process running during setup. Public device names and signed cards are announced via IPv4 multicast 239.255.42.73 port 45973 with TTL 1. Compare fingerprints on the two screens and approve each peer. Only signed, encrypted content travels directly between paired peers. To limit the interface set CREW_BRIDGE_LAN_IPV4 to a local private address. Network isolation can prevent discovery. No automatic switch to another transport occurs.
- An existing trusted shared folder, such as a mounted network share. No GitHub login or LAN scan is required. Use a dedicated directory per project.
- An existing private GitHub issue. Sign in with gh. The GitHub origin is suggested locally. Leave the issue number blank to find a single open issue titled **Crew Bridge**. No issues are created automatically.

Starting setup publishes a signed public device card. Discover peers and confirm the intended device on each side. Check the account and key fingerprint if labels are ambiguous. Reopen interactive Claude Code after pairing. Project subdirectories inherit the nearest Git checkout. Separate clones and nested repositories require separate setup.

For scripting use Node 22 with the bundled bridge.mjs from the project directory. Use `share FOLDER DEVICE` or `join OWNER/REPO [ISSUE] DEVICE`, then `discover` and `accept KEY`. The panel handles the keys. Legacy explicit code exchange remains available.

Reopen Claude Code with the plugin in the project. The interactive monitor checks LAN roughly every three seconds, other transports every 30 seconds and backs off on failure. It only prints message type, ID and time. Use `node BRIDGE read UUID` to inspect a notification.

In a new Codex chat open **crew panel → Bridge** and sync. An open panel does not wake an idle Codex model. CLI alternatives are `status` (local), `sync`, `send "message"`, and `reply UUID "message"`. Check sync before retrying an uncertain write. A reply cannot itself receive a reply.

Use `node BRIDGE disable` on each side to unpair. Configuration and private keys stay under ~/.crew-chief/bridge/ until manually removed. Codex stores the project directory in local chat state.

All messages are signed. LAN messages use X25519, HKDF and AES-256-GCM. LAN disable archives identity and history locally. Folder and GitHub messages are readable by those with access. Folder users, repository readers and notification recipients can see the comments. Do not send secrets, raw logs or customer data. The UI shows the last 100 verified messages from the last seven days. This filter does not delete comments or files. Unpairing leaves the public card in place. Restarting a monitor can repeat notifications. No message authorizes shell execution, VM access or releases.

## Implementation references

- [Codex plugins](https://developers.openai.com/codex/plugins/) and [hook working directory](https://developers.openai.com/codex/hooks/) underpin the packaged skill and project-scoped MCP panel.
- [Claude Code plugin monitors](https://code.claude.com/docs/en/plugins/components#monitors) and [manifest reference](https://code.claude.com/docs/en/plugins-reference#monitors) describe the interactive process and its permissions.
- [GitHub issue comments](https://docs.github.com/en/rest/issues/comments) are the shared transport. For high volume see [GitHub API guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api). This version reads paginated history on sync and is intended for low-volume queues.
