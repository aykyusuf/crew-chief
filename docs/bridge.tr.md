# Crew Chief Bridge

## Aynı projenin oturumlarını bul

İki cihazda da projeyi aç. Codex panelinde **Bridge → Otomatik bağlantıyı başlat** seçeneğini kullan veya Claude’a “Bu projedeki Windows oturumlarını bul” de. Oturum açılışında yalnız yerel Git bilgisi okunur. Her iki tarafta keşfe izin ver. Parmak izlerini güvenilir bir kanaldan karşılaştırıp iki tarafta da doğru oturumu kabul et. Kod yazman gerekmez.

- Git `origin` adresi aynıysa klasör ve dal farklı olabilir. GitHub için SSH ve HTTPS adresleri eşleştirilir. Birden fazla aday varsa ajan hedefi sorar. Test görevi verirken hangi commit’in kullanılacağını belirt.
- Onay aynı bilgisayardaki çalışma dizini ve sohbet kimliği için saklanır. Aynı sohbet yeniden açılınca eşleşme korunur. Yeni sohbet veya başka klon ayrı onay ister. Dinleyici için Codex panelini veya Claude izleyicisini çalışır tut. Etkileşimli Claude Code izleyicisi oturum kimliği mevcutsa onaydan sonra dinler. Boştaki Claude’a mesaj kimliğini bildirir. Codex paneli mesajları görüntüler. Codex modelinin kendiliğinden yanıt vermesi beklenmemeli. Gelen mesaj işlem yetkisi vermez.
- Yerel ağda cihaz etiketi, açık anahtarlar, proje özeti, dal, ajan ve kısa oturum kimliği görülebilir. GitHub seçeneği ayrıca onaylanırsa `gh` ile özel depoda işaretli **Crew Bridge** kaydı bulunur veya açılır. Kartlar ve iletişim bilgileri repo üyelerine görünür, dal adı GitHub kartında yer almaz. Mesaj içeriği iki yolda da şifrelenir. Yerel bağlantı kesilince bekleyen iletiler bu kayıt üzerinden de denenir. Teslim onayı işin bittiği anlamına gelmez.
- Eşleşmeleri ve anahtarları `~/.crew-chief/auto/` saklar. Durdurma yeni iletişimi keser, geçmişi silmez. Otomatik modda en fazla 32 oturum eşleştirilir. Mesaj aktarım süresi 7 gün, panel geçmişi son 100 iletidir.

## Gelişmiş yöntemler (eski kurulumlarla uyum)

Aynı projede bir kez eşleştirmen yeterli. Yeni bir sohbet açıldığında kod girmen gerekmez. Alt klasörler en yakın Git çalışma dizininin eşleşmesini kullanır. Ayrı klonlar, iç içe depolar ve worktree’ler bağımsızdır.

### Elle kurulum

Codex’te **crew panel → Bridge** ekranını aç. Windows’taki bağımsız kurulumda komut `/crew-bridge:crew-bridge` olur. Claude Code’da `/crew-chief:crew-bridge` kullan. Her iki tarafta farklı kısa cihaz adları seç. Küçük İngilizce harfle başla, boşluk yerine tire kullan.

- **Yerel ağ** seçeneğinde iki bilgisayarda da Yerel ağda başlat düğmesine bas. Açık cihaz kartları ve adları yerel ağa duyurulur. Kimlikleri doğrulamak için ekrandaki parmak izlerini karşılaştır ve her iki tarafta karşı cihazı seç. Kod, ortak klasör ve GitHub gerekmez. Eşleşen cihazlar mesajlarını şifreli olarak doğrudan gönderir. Codex Bridge panelini veya Claude izleyicisini açık tut. Ağ cihazları birbirinden yalıtıyorsa GitHub yöntemini kullanabilirsin. Yöntemler arasında otomatik geçiş yapılmaz.
- **Paylaşılan klasör** seçeneğinde iki bilgisayarın da okuyup yazabildiği, projeye özel ve güvenilir bir klasör göster. Örneğin aynı ağ paylaşımı birinde `/Volumes/Ekip/Proje`, diğerinde `Z:\Proje` olabilir. Dosyalar ayrı ayrı imzalanır. GitHub gerekmez. Bu seçenek yerel ağ taraması yapmaz.
- **GitHub** seçeneğinde özel depoyu seç. GitHub CLI oturumu ve yorum yazma izni gerekir. Depo adı tanınan GitHub origin adresinden önerilir. İş numarasını boş bırakırsan mevcut açık kayıtlar arasından başlığı tam olarak **Crew Bridge** olan tek kayıt seçilir. Böyle bir kayıt yoksa veya birden fazlaysa bir kaydın numarasını belirt. Bridge kendiliğinden kayıt açmaz.

Kurulumu başlatınca seçtiğin yere cihaz adı ve açık anahtar yazılır. Diğer cihazı bulmak için **Cihazları ara** düğmesine bas. İlk bağlantıda her iki tarafta yalnız tanıdığın cihazı kabul et. Adlar karışırsa gösterilen anahtar özetlerini karşılaştır. Eşleşme proje klasörüne kaydedilmez. Claude oturumunu eşleştirmeden sonra yeniden aç. Claude izleyicisi açık oturumda klasörü ve GitHub’ı 30 saniyede, yerel ağı yaklaşık üç saniyede bir kontrol eder. Codex’te **Eşitle** seçeneği mesajları getirir, kapalı sohbeti başlatmaz.

Node.js 22 ile elle kullanımda Claude paketindeki `codex/bridge.mjs` veya Codex paketindeki `bridge.mjs` dosyasını proje konumundan çalıştır. `lan CİHAZ`, `share KLASÖR CİHAZ`, `join SAHİP/DEPO [KAYIT] CİHAZ`, `discover` ve `accept ANAHTAR` komutlarını eklenti senin yerine çalıştırabilir.

## Komutlar ve sınırlar

| Komut | Sonuç |
| --- | --- |
| `status` | Yerel eşleşme. Ortak klasörü veya GitHub’ı sorgulamaz. |
| `sync` | Son yedi gündeki doğrulanmış iletilerin son 100 tanesi. |
| `send "metin"` | En fazla 2.000 karakterlik yeni ileti ve kimliği. |
| `read UUID` | Bildirimdeki kimliğe ait doğrulanmış ileti. |
| `reply UUID "metin"` | Karşıdan gelen yanıtsız iletiye tek yanıt. Yeni konuşma için send kullan. |
| `disable` | Yerel eşleşmeyi keser. Her iki cihazda ayrı çalıştır. |

İzleyici Claude’a yalnız ileti türünü, kimliği ve zamanı bildirir. İletinin kendisi bir çalıştırma izni vermez. VM, sürüm, dosya ve yayın işlemlerinde ayrıca o projenin yetki kuralları uygulanır. Yeniden açıldığında bildirim tekrarlanabilir. GitHub geçmişinde bir yanıtın bulunması diğer tarafın bunu okuduğu anlamına gelmez.

## Gizlilik ve uyumluluk

Ed25519 imzası gönderen anahtarını ve içeriği doğrular. GitHub ve klasör iletileri şifrelenmez. Yerel ağda keşif kartları açıktır, ileti içeriği X25519 ve AES-256-GCM ile korunur. Kimlikler yerelde saklanır. Yerel ağı kapatmak anahtarları ve geçmişi yerelde arşivler. Klasöre veya depoya erişimi olan kişiler içeriği görebilir ve GitHub bildirim alıcılarına iletebilir. Anahtar, müşteri verisi veya ham log gönderme. Paylaşılan dosyalar ve yorumlar yedi günden sonra da kalır. Eşleşmeyi kesmek cihaz kartını silmez. Cihaz anahtarı ve eşleşme `~/.crew-chief/bridge/<klasör özeti>/` altında kalır. Eklentiyi kaldırmak bunları silmez. Codex, doğru eşleşmeyi seçmek için sohbetin çalışma dizinini yerel sohbet ayarlarında tutar.

Eski v2 kurulumunda `init` sonuna `--legacy` eklenirse aynı cihazın mevcut özel anahtarı kullanıcı dizininden okunur. Karşı cihazın doğrulanmış açık anahtarı `pair-file win /tam/yol/win.pub` ile alınabilir. Özel anahtar yeni klasöre kopyalanmaz. Eski dinleyiciyi ve yeni Claude izleyicisini aynı proje için birlikte çalıştırma.

[Teknik kaynaklar ve İngilizce kılavuz](bridge.md)

## 14 Aralık 2026 ek sınamalar

- Mac’te aynı dizinde iki gerçek Claude Code oturumu açıldı. Birinci, ikinci ve tekrar birinci oturuma giden üç mesaj için yalnız hedef oturum ilgili kimliği döndürdü. Deneme boyunca model araçları devre dışıydı.
- Özel GitHub deposunda ilk keşif iki kayıt açtı. İkisi de kapatıldı. Eklenti artık aynı makinede keşfi sıraya alır, son bir dakikada bulduğu kaydı doğrudan doğrular ve boş listeyi yeniden sorgular. Düzeltme sonrası açık test kaydı iki profilden bulundu. Şifreli aktarım ve teslim onayı geçti. Ayrı makinelerde tam eşzamanlı ilk açılış hâlâ birden fazla kayıt oluşturabilir.
- Codex 0.4.0 ile yeni App Server, Bridge içeren panel-v4 kaynağını verdi. Güncelleme öncesinden açık sohbet eski paneli göstermeye devam etti. Güncellemeden sonra oturum yenilenmeli ve değişen hook’lar gözden geçirilmelidir.

## 14 Aralık 2026 otomatik oturum testleri

- Fiziksel Mac ve Windows üzerinde iki turda farklı dallar eşleşti. Geçici Codex ve Claude profilleri karşılıklı mesaj, PONG yanıtı ve teslim onayı aldı. Testler önce yerel ağı kullandı, sonra dinleyicileri kapatıp ağ arayüzünü yalnız bu süreçler için geri döngüye aldı. İkinci aktarım mevcut özel GitHub kaydından geçti.
- Otomatik iş kaydı açma, genel depoyu reddetme ve yinelenen istekler sahte GitHub servisiyle sınandı. Canlı depoda yeni kayıt açılmadı.
- 35 Codex, 4 tarayıcı, 537 Node ve 576 Claude testi geçti. Kurulu Mac paketleriyle ayrıca Codex sunucusu ve Claude komut satırı arasında yeniden açma, hedefli yanıt, yeni oturum onayı ve proje değişikliği sınandı. Mevcut masaüstü sohbetlerinin kendiliğinden uyanması ve gerçek VM görevi bu testlere dahil değildi.

## 14 Aralık 2026 gelişmiş yöntemlerin önceki doğrulaması

- Gerçek Mac ve Windows aynı ağda cihaz kartlarını buldu. Test iki cihazın parmak izlerini mevcut güvenilir kanal üzerinden karşılaştırdı. Şifreli deneme mesajı ve yanıt doğrudan yerel ağdan geçti. Güvenlik duvarı ve ağ profili değiştirilmedi.
- İki geçici profilde kurulu Codex ve Claude paketleri aynı özel GitHub kaydında birbirini buldu. Anahtarlar doğrulandı, iki test kartı kaldırıldı.
- İki sistemde de yerel klasörle iletim ve yanıt doğrulandı. İki makine arasında imzalı dosyalar test sırasında GitHub üzerinden taşındı. Ortak SMB bağlantısı bulunmadığı için SMB üzerinde okuma, yazma ve eşzamanlılık henüz doğrulanmadı.
- Ayrı süreçlerde Codex panel sunucusu yeniden açıldığında eşleşme korundu. Claude izleyicisi mesaj gövdesi yerine yalnızca bildirim bilgisi verdi.
- Otomatik kontrollerde 28 Codex, 3 Chrome, 550 Node ve 597 Claude testi geçti. Codex kurulumu geçici profilde sınandı. Gerçek masaüstü penceresindeki panel görünümü ayrıca doğrulanmadı.
