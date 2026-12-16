# Crew Chief · Codex App

Bu sürüm Codex’in yerel masaüstü ortamı içindir. Node.js 22 ve eklenti hook’larını destekleyen bir Codex sürümü gerekir. CLI 0.167.0 ile paket yükleme ve App Server üzerinden keşif test edildi. Claude Code eklentisinin ayarlarını, ajanlarını ve hook’larını kullanmaz.

## Kurulum

Codex marketplace dosyası yalnızca `codex/` klasörünü paketler. Bu dalı kullanırken repo kökünden çalıştır.

```sh
codex plugin marketplace add "$PWD"
codex plugin add crew-chief@crew-chief-codex
codex plugin list --marketplace crew-chief-codex
```

Yerel marketplace bir klasöre bağlıdır. Dal değiştirirken de kullanılacaksa `.agents/plugins/marketplace.json` ve `codex/` klasörünü aynı dizin yapısıyla kalıcı bir klasöre kopyalayıp onun yolunu kullan. Codex kurulumda paket kopyasını önbelleğe alır. Kaynağı değiştirdikten sonra kurulu kopyanın sürümünü doğrula.

1. Masaüstünde **Settings → Hooks** ekranında yalnız Crew Chief’e ait yedi komutu incele (`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `SubagentStart`, `SubagentStop`, `PostToolUse`, `PostModelRequest`). Her biri kurulu paketin `hook.mjs` dosyasını Node ile çağırır. Güvendiğin komutları etkinleştir. Bir sürüm değişikliğinden sonra yeniden inceleme gerekebilir.
2. Yeni bir yerel Codex sohbetinde normal bir mesaj gönder. Crew Chief ilk mesajda paneli bir kez açmayı dener. Denemek için `crew status` da yazabilirsin. Yeni sohbetin varsayılan modu Kalite.
3. Panel görünmezse veya kapattıysan `crew panel` gönder. Codex önce sohbet içi kart açarsa kartın sağ üstündeki çapraz oklarla genişlet. Masaüstünde bu görünüm sağ sekmede açılabilir. Yerleşimi istemci seçer.
4. Sohbet otomatik bağlanamazsa `crew kod` yaz ve tek kullanımlık kodu beş dakika içinde panele gir.

## Kullanım

Her komut ayrı bir kullanıcı mesajı olmalı. Panelin mod düğmeleri ve mesaj komutları aynı sohbet kaydını değiştirir. Sonraki kullanıcı mesajında ajan güncel tercihi alır. Çalışmakta olan ajanların modeli değişmez.

| Mesaj | Davranış |
|---|---|
| `crew quality` veya `crew kalite` | Kalite öncelikli. Zor işlerde ve önemli incelemelerde Astra. |
| `crew saver` | Dengeli. Dar kapsamda Luna, rutin kodda Sol, ekranlarda Terra, zor işlerde Astra. |
| `crew ultra` | Ultra Saver. Açıkça seçilmiş Luna veya Sol. Astra için ayrı onay. |
| `crew astra` | Ultra Saver’da yalnız bu turda, en fazla beş dakika geçerli tek bir GPT-6.3 Astra çağrısı izni. Yeni bir mesajda kullanılamaz. |
| `crew status` veya `crew durum` | Etkin yönlendirme tercihi. |
| `crew panel` | Paneli açar. Uygulama sohbet kimliğini verirse otomatik bağlanır. |
| `crew kod` | Elle bağlantı için yeni eşleştirme kodu. Önceki kod geçersiz olur. |

Her yeni sohbet Kalite ile başlar. Aynı sohbet devam ettiğinde modu korunur. Sıkıştırmayı Codex yönetir. Sağ üstteki ayarlardan seçilen renk paleti (Leylak, Lila, Okyanus, Gün batımı veya Grafit), sistem/açık/koyu görünüm, kedi çizimleri, animasyon, biten ajanları gösterme ve satır aralığı tüm projelerde ortaktır. Ana model ve efor seçimi kullanıcıda kalır.

[17 rolü kapsayan yönlendirme becerisi](../codex/skills/crew-routing/SKILL.md) kısa işleri ana oturumda tutar, bağımsız işler için görev tarifi ve model önerir. Bunlar göreve göre kullanılan rol tarifleridir. Kurulum proje içine özel TOML ajanları veya AGENTS.md yazmaz. Model erişimi, kullanıcının izinleri ve Codex ayarları belirleyicidir. Rol talimatları ayrı bir dosya güvenlik sınırı oluşturmaz.

Ultra Saver kontrolü, güven verilen `PreToolUse` hook’una ulaşan `spawn_agent` ve `Agent` isteklerinin model alanını denetler. Belirsiz model seçimi de durdurulur. Bu kontrol hesap kotasını sınırlamaz, başka araçlarla yapılan API çağrılarını veya mevcut ajanların sonraki işlerini yönetmez. Diğer modların model tercihleri yönlendirme talimatlarıdır. Tasarruf miktarı ölçülmedi.

## Panel ve yerel kayıtlar

### İlk mesaj ve bağlantı

**Ayarlar → İlk mesajda paneli aç** tüm projelerde yeni sohbetler için geçerlidir. Varsayılan olarak açıktır. `SessionStart` yeni ve çatallanmış sohbetleri (`startup` ve `fork`) işaretler. İlk `UserPromptSubmit` mesajı Codex’ten bir kez `crew_panel` aracını çağırmasını ister. Yeni bir ajan başlatmaz. Mevcut sohbeti sürdürmek, bağlamı sıkıştırmak veya daha sonra mesaj göndermek yeni bir açma talebi oluşturmaz. Codex araç çağrısını atlayabilir. Başlangıç hook’u tek başına masaüstü sekmesini açamaz. MCP sunucusu da bu aşamada henüz hazır olmayabilir.

Panel açıldığında yalnızca uygulamanın `tools/call` isteğindeki `_meta.threadId` ile o sohbete ait yerel işareti eşleştirir. İlk mesaj hook’u çalışmadıysa veya kimlik gelmediyse kod ister. Son etkin pencereyi veya klasörü kullanarak sohbet tahmin etmez. Otomatik bağlantının her okuma ve yazma işleminde uygulamanın göndermiş olduğu kimlik tekrar denetlenir. Paneli yeniden açmak için yeni kod gerekmez.

Başka bir sohbete elle bağlanmak için hedef sohbette `crew kod` gönder ve panelde **Ayarlar → Başka sohbete bağlan** seçeneğini kullan. Elle bağlantı 12 saat geçerlidir ve yeni bir elle eşleştirme öncekinin yerine geçer. Panel yeniden yüklenirse açık olduğu sohbeti otomatik bağlamayı dener. Paneldeki kısa kimlik sohbet kimliğinin özetinden üretilir.

### Özet ve ayrıntılar

- **Dağılım** seçili modun model ve efor önerilerini gösterir. Bir satırı açarak ilgili rolleri görebilirsin.
- **Alt ajanlar** özetinde en fazla üç ajan görünür. **Tümü** ekranında en fazla 50 ajan listelenir, çalışanlar başa alınır. Rol aksesuarları ve animasyonlar duruma göre değişir. İşletim sisteminin hareketi azalt tercihi de geçerlidir.
- Bir ajana dokunarak model, efor, süre ve varsa ölçülen tokenları görebilirsin. **İstenen** alanları başlatma isteğinden gelir. **Bildirilen** alanlar Codex’in gönderdiği verilerdir. Eşleşme yalnızca aynı ajan kimliğiyle yapılır. Özel rol etiketi alınmadıysa Codex’in gönderdiği tür kullanılır.
- **Kullanım** ekranı hesap limitlerini ve sohbetin ölçülen isteklerini ayrı gösterir. Önbellek girdiye, akıl yürütme çıktıya dahildir. Toplam token miktarı kalan bağlam kapasitesini veya maliyeti göstermez.

Panel görünürken etkinlik dört saniyede bir güncellenir. Bir duruş olayı ulaşmazsa ajan etkin görünebilir. Tokenlar yalnızca `PostModelRequest` ile alınan isteklerden toplanır. Eski sohbet dökümü taranmaz. Codex ajan kimliğini veya ölçümü iletmezse ayrıntılar eksik kalabilir.

### Bridge

[Kurulum ve mesajlaşma](bridge.tr.md) için iki cihazı proje bazında eşleştir. Panelde Bridge → Eşitle ile yerel ağ, paylaşılan klasör veya özel GitHub kaydı üzerinden mesajları al. Bu konuma erişimi olanlar iletileri görebilir.

### Limitler ve gizlilik

Eşleştirilen panel limitler için yerel `codex app-server --disable plugins` üzerinden `account/rateLimits/read` çağırır. Codex hesap hizmetine bağlanabilir. Codex CLI’ın MCP sunucusunun PATH’inde bulunması ve hesabın limit bildirmesi gerekir. Ana ekranda ilk iki pencere, Kullanım ekranında tüm pencereler ve yerel yenilenme zamanları gösterilir. Panel açıkken sorgu iki dakikada bir yapılır. Elle yenilemede en az 15 saniye beklenir. Erişim kesildiğinde son kayıt işaretlenir. Süresi geçen oran yeni dönemin değeri gibi gösterilmez. Limit verileri diske yazılmaz.

`~/.crew-chief-codex/` altında sohbet başına çalışma dizini, mod, eşleştirme ve geçici onay kayıtları, ajan kimliklerinin özetleri, rol, model, varsa efor, zamanlar, istek ve token sayaçları tutulur. Görünüm ayarları `settings.json` içindedir. Crew Chief sohbet metnini, araç çıktılarını, hesap kimliğini, anahtarları veya ajan yanıtlarını kaydetmez. Kayıtlar elle temizlenene kadar kalır. Süresi dolan kodlar erişim sağlamaz.

### 0.3 sürümüne geçiş

Yerel marketplace kaynağını güncelledikten sonra `codex plugin add crew-chief@crew-chief-codex` ile yeni sürümü kur. Uygulamayı yeniden aç, Settings → Hooks altında yedi Crew Chief komutunu incele. Yeni bir sohbet başlat. Mevcut sohbetlerde `crew panel` kullan. Mod ve mevcut görünüm tercihleri korunur.

## Kaldırma

```sh
codex plugin remove crew-chief@crew-chief-codex
codex plugin marketplace remove crew-chief-codex
```

Uygulamayı kapattıktan sonra kayıtları da silmek istersen yalnızca yukarıdaki Crew Chief veri klasörünü temizle.

## Geliştirme

```sh
node tools/build_codex_cats.mjs --check
node --test tests/codex/*.test.mjs
python3 tests/codex/install.py
```

İlk komut, Codex için paketlenen çizimlerin repodaki kaynağa uyduğunu kontrol eder. Güncellemek için `node tools/build_codex_cats.mjs` çalıştır. Çalışma anında Claude Code paketine gerek yoktur.

Testler ayrı geçici profiller kullanır. Son komut Codex CLI kurulumunu, güven bekleyen hook’ları, beceriyi ve MCP panel kaynağını App Server ile doğrular. İki geçici sohbette gerçek App Server üzerinden otomatik eşleştirmeyi ve sohbetler arası erişimin reddini sınar. Hook girdileri testte üretilir. Canlı model çağrısı gerektirmez.

İsteğe bağlı tarayıcı testi için Google Chrome ve Node tarafından erişilebilen `playwright-core` gerekir. `node tests/codex/panel.browser.mjs` yerel MCP sunucusunu bir test çerçevesine bağlar. Örnek ajan ve limit verileriyle eşleştirmeyi, mod geçişlerini, ayrıntı ekranlarını, ayarları, limit hatalarını, tek kullanımlık kodu ve üç farklı genişliği denetler.

[OpenAI hook rehberi](https://learn.chatgpt.com/docs/hooks) · [Alt ajanlar](https://learn.chatgpt.com/docs/agent-configuration/subagents) · [Hesap limitleri](https://learn.chatgpt.com/docs/app-server) · [Görünüm tercihi](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#display-modes) · [Sohbet yan paneli](https://github.com/openai/mcp-extensions/blob/main/docs/spec.md#thread-entrypoint)
