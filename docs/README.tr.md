# Teknik ayrıntılar

<p>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/ci.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml"><img src="https://github.com/YSamed/yalqen/actions/workflows/codeql.yml/badge.svg" alt="CodeQL"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/YSamed/yalqen"><img src="https://api.scorecard.dev/projects/github.com/YSamed/yalqen/badge" alt="OpenSSF Scorecard"></a>
</p>

[README](../README.tr.md) · [English](README.md) · Türkçe · [简体中文](README.zh-CN.md)

Yalqen'i kurma, güncelleme ve kaldırma; neleri sakladığı ve nerelere bağlandığı; kaynak koddan derleme. Özellikler ve ekran görüntüleri için [yalqen.com](https://yalqen.com) adresine bakın.

## Gereksinimler

- **macOS:** Apple Silicon üzerinde macOS 13 Ventura veya üzeri. Intel Mac'ler desteklenmez.
- **Linux:** deneysel x64 ve arm64 AppImage; Node.js 24 ile kaynak koddan da derlenebilir. İlk testler Ubuntu ve GNOME Wayland üzerinde yapıldı; Chromium sandbox koruması için ayrıcalıksız kullanıcı ad alanlarının çalışıyor olması gerekir.
- **Windows:** x64 Windows 10 veya üzeri için NSIS kurucusuyla önizleme. Arm64 paketi yoktur. [Bilinen sınırlara](#windows-önizlemesi) bakın.
- **iPhone ve iPad:** iOS 26 veya üzeri için ayrı bir beta uygulama, [TestFlight üzerinden](https://yalqen.com/ios). Bilgisayarınızdaki Yalqen'e yerel ağdan bağlanır. Kaynak kodu bu depoda değildir.

## Kurulum

### macOS

[Homebrew](https://brew.sh) ile:

```bash
brew install --cask YSamed/yalqen/yalqen
```

Ya da DMG dosyasını [Releases](https://github.com/YSamed/yalqen/releases/latest) sayfasından indirin. Uygulama Developer ID ile imzalı ve notarize edilmiştir, Gatekeeper uyarısı olmadan açılır.

### Windows önizlemesi

[En son sürümü](https://github.com/YSamed/yalqen/releases/latest) açın, **Assets** bölümünü genişletin ve `Yalqen-<version>-x64.exe` dosyasını indirin. Kurucuda yalnız geçerli kullanıcıya ya da bütün kullanıcılara kurulum yapmayı seçebilirsiniz.

Bilinen sınırlar:

- Kurucu imzasız olduğu için Windows SmartScreen uyarı gösterebilir ([#462](https://github.com/YSamed/yalqen/issues/462)).
- CI, Yalqen'i Windows'ta derler ve test eder. Gerçek bilgisayardaki denemeleri ise yalnız x64 Windows 11 kullanan bir gönüllü yaptı. Windows 10 denenmedi.
- Yarı saydam cam pencere yalnız macOS'ta vardır.

### Linux önizlemesi

[En son sürümü](https://github.com/YSamed/yalqen/releases/latest) açın ve **Assets** bölümünü genişletin. Hangi AppImage dosyasını indireceğinizden emin değilseniz `uname -m` komutunu çalıştırın:

- `x86_64`: `Yalqen-<version>-x64.AppImage` dosyasını indirin.
- `aarch64`: `Yalqen-<version>-arm64.AppImage` dosyasını indirin.

İndirdiğiniz AppImage dosyasını açmadan önce `chmod +x` ile dosyaya çalıştırma izni verin.

Ya da Linux üzerinde Node.js 24 ve Git ile derleyin:

```bash
git clone https://github.com/YSamed/yalqen.git
cd yalqen/apps/browser
npm ci
npm run package:linux -- --publish never
```

AppImage, `apps/browser/build/release/` klasörüne yazılır. Açmadan önce çalıştırma izni verin. Chromium sandbox koruması için ayrıcalıksız kullanıcı ad alanlarının çalışması gerekir; Yalqen, `--no-sandbox` ile çalışmayı reddeder.

## Güncellemeler

Linux'ta AppImage güncellemeleri denetler, arka planda indirir ve güncelleme düğmesiyle yeniden başlattığınızda ya da Yalqen kapanınca kurar. Yeniden başlatarak güncelleme, x64 AppImage ile Ubuntu 24.04 ve X11 üzerinde denendi; arm64 AppImage, normal kapanışta kurulum ve Wayland henüz doğrulanmadı. 0.5.13 ve önceki sürümler güncellemeden sonra yeniden açılmayabilir; bu durumda AppImage'ı tekrar açın. Elle güncellemek için **Ayarlar › Hakkında › Güncellemeleri otomatik denetle** seçeneğini kapatın, ardından yeni AppImage dosyasını indirin ya da kaynak kodu güncelleyip yeniden derleyin.

Windows'ta Yalqen güncellemeleri denetler, arka planda indirir ve güncelleme düğmesiyle yeniden başlattığınızda ya da kapanınca kurar. Bir gönüllü, tek kullanıcılı ve bütün kullanıcılara yapılan kurulumlarda güncelleme bildirimini ve yeniden başlatmayı doğruladı. 0.5.26'dan 0.5.27'ye geçişte sekmeler ve ayarlar korundu.

macOS'ta Yalqen güncellemeleri arka planda denetler ve yeniden başlatınca kurar. Güncellemeyi Homebrew ile yapmak için:

```bash
brew upgrade --cask yalqen
```

## Kaldırma

Uygulamayı kaldırınca [verileriniz](#verileriniz) kalır; sonraki kurulum onları yeniden bulur. Verileri de silmek için klasörlerini silin.

- **macOS:** `brew uninstall --cask yalqen` komutunu çalıştırın ya da Yalqen'den çıkıp uygulamayı Çöp Sepeti'ne taşıyın. `brew uninstall --zap --cask yalqen` verileri de Çöp Sepeti'ne taşır.
- **Windows:** Ayarlar › Uygulamalar › Yüklü uygulamalar bölümünü açın, Yalqen'i bulup **Kaldır**'ı seçin.
- **Linux:** AppImage dosyasını silin.
- **Uygulama olarak kurulan siteler:** önce **Sekme › Kurulu web uygulamaları** menüsünden kaldırın; bu, başlatıcılarını da siler. Aksi halde başlatıcıları kendiniz silin: macOS'ta `~/Applications/Yalqen Apps`, Windows'ta Başlat menüsündeki **Yalqen Apps** klasörü, Linux'ta `~/.local/share/applications` içindeki `yalqen-app-*.desktop` dosyaları.

## Verileriniz

Yalqen'de hesap yoktur ve Yalqen'in kendi sunucusu yoktur. Verilerinizi bilgisayarınızdaki tek bir klasörde tutar:

| Sistem  | Klasör                                                    |
| ------- | --------------------------------------------------------- |
| macOS   | `~/Library/Application Support/yalqen-electron-prototype` |
| Windows | `%APPDATA%\yalqen-electron-prototype`                     |
| Linux   | `~/.config/yalqen-electron-prototype`                     |

| Ne                                         | Dosya                                                   | Şifreli mi                                        |
| ------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------- |
| Ayarlar, açık sekmeler, space'ler          | `settings.json`, `tabs.json`, `workspaces.json`         | Hayır                                             |
| Geçmiş                                     | `history.db` (SQLite)                                   | Hayır                                             |
| Yer imleri, okuma listesi, indirme listesi | `bookmarks.json`, `reading-list.json`, `downloads.json` | Hayır                                             |
| Site izinleri                              | `permissions.json`                                      | Hayır                                             |
| Uzantılar ve izinleri                      | `extensions.json`                                       | Hayır                                             |
| Site başına okuma görünümü                 | `reader.json`                                           | Hayır                                             |
| Uygulama olarak kurulan siteler            | `web-apps.json`, `web-app-icons/` (Windows, Linux)      | Hayır                                             |
| Uzantıların sağ tık menülerine ekledikleri | `extension-menus.json`                                  | Hayır                                             |
| VPN uzantısının son proxy ayarı            | `extension-proxy.json`                                  | Hayır                                             |
| Parolalar                                  | `passwords.json`                                        | Parola şifrelidir; site ve kullanıcı adı değildir |
| Kayıtlı adresler ve kartlar                | `autofill.json`                                         | Evet                                              |
| Çerezler                                   | `Partitions/` içinde                                    | Evet                                              |

- **Şifreleme:** anahtar macOS Anahtar Zinciri'nde, Windows DPAPI'de veya Linux anahtarlığındadır. Klasörün kopyası başka bir bilgisayarda şifreli bölümleri açmaz. Linux'ta anahtarlık yoksa Yalqen parola kaydetmez.
- **Başka bilgisayara geçiş:** **Ayarlar › Genel › Ayar dosyası** veya **Eşitleme klasörü** seçeneğini, **Ayarlar › Şifreler** içindeki **CSV dışa aktar…** düğmesini ve yer imleri sayfasındaki **Yer imlerini HTML olarak dışa aktar…** seçeneğini kullanın. CSV dosyasındaki parolalar okunabilir durumdadır; içe aktardıktan sonra dosyayı silin.
- **Eşitleme klasörü:** Yalqen space'leri, sabitlenmiş sekmeleri ve ayarları, seçtiğiniz klasördeki `Yalqen Sync` içine okunabilir JSON olarak yazar. Geçmiş, parolalar, açık sekmeler, ajan erişimi ve proxy bilgisayarda kalır.
- **Profiller:** kalıcı profilin bu dosyalardan `profiles/` içinde kendi kopyası vardır. Kendi profili olan bir space; geçmişini, yer imlerini, okuma listesini, parolalarını ve izinlerini `space-data/` içinde tutar. Space silinince bunlar da silinir.
- **Gizli ve geliştirici pencereleri:** ziyaretler geçmişe eklenmez. Çerezler ve site verileri bellekte durur, bu türdeki son sekme veya pencere kapanınca silinir.
- **Bozulan dosyalar:** Yalqen ayarları, sekmeleri, space'leri, yer imlerini, parolaları ve otomatik doldurma verilerini son sağlam açılışın `.bak` kopyasından geri yükler; bozuk dosyayı `.corrupt` adıyla saklar.
- **Çökmeler:** hiçbir şey bir yere gönderilmez. **Görünüm › Çökme Günlüğünü Göster**, `crash-log.txt` dosyasını gösterir; bu dosyada site adı yoktur. `Crashpad/` içindeki `.dmp` dosyaları sayfa içeriği barındırabilir; bunları paylaşmayın.

## Ağ bağlantıları

Yalqen kullanım verisi toplamaz. Açtığınız siteler ile sayfaların ve uzantılarınızın yüklediği içerik dışında şuralara bağlanır:

| Hizmet                                            | Ne zaman                                                                                                                                                                                      | Nasıl kapatılır                                                                                      |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| Arama motorunuz veya yazdığınız site              | Adres çubuğunu açınca ya da yazınca bağlantı önceden kurulur. Metniniz arama motoruna yalnızca Enter'a basınca gider; öneriler kendi sekmelerinizden, yer imlerinizden ve geçmişinizden gelir | Arama motorunu **Genel** bölümünden seçin                                                            |
| DNS                                               | Her site adı için. **Otomatik**, sisteminizin DNS sağlayıcısını kullanır; sağlayıcı destekliyorsa sorgular şifrelidir                                                                         | **Gelişmiş › Güvenli DNS** (Cloudflare, Google, Quad9 veya kapalı)                                   |
| `raw.githubusercontent.com`, `filters.adtidy.org` | Reklam engelleme listeleri, 7 günden eski olunca                                                                                                                                              | **Gizlilik › Reklam engelleyici**                                                                    |
| `hole.cert.pl`, `raw.githubusercontent.com`       | Kimlik avı sitelerinin listesi 5 dakikada bir, zararlı dosyaların listesi günde bir. Sayfalar ve dosyalar bilgisayarınızda denetlenir                                                         | **Gizlilik › Kimlik avı ve zararlı indirme koruması**                                                |
| GitHub Releases                                   | Uygulama güncellemeleri, açılıştan 30 saniye sonra ve 6 saatte bir. Güncelleme kitaplığı rastgele bir kurulum kimliği gönderir; Yalqen bu kimliği kullanmaz                                   | **Hakkında › Güncellemeleri otomatik denetle**                                                       |
| `clients2.google.com`                             | Mağaza uzantılarının güncellemeleri, açılıştan 60 saniye sonra ve 6 saatte bir                                                                                                                | **Uzantılar › Mağaza uzantılarını otomatik güncelle**                                                |
| Google'ın bileşen sunucusu                        | Korumalı video için Widevine modülü, ilk açılışta; sonra modülün güncellemeleri                                                                                                               | **Gizlilik › Varsayılan izinler › Korumalı içerik (DRM)** için **Engelle**'yi seçip yeniden başlatın |
| Google'ın indirme sunucusu                        | Yazım denetimi sözlükleri, her dil için bir kez. Yalnızca Windows ve Linux                                                                                                                    | —                                                                                                    |
| `translate.googleapis.com`                        | Sayfa veya seçim çevirince metin gider. Bağlantı, seçime sağ tıklayınca kurulur                                                                                                               | **Genel › Sayfa çevirisi**                                                                           |
| `mail.google.com`                                 | İmleci bir Gmail sekmesinin veya favorisinin üzerinde tutunca okunmamış postalar                                                                                                              | —                                                                                                    |
| `api.frankfurter.dev`                             | Adres çubuğuna döviz çevirisi yazınca kurlar. Tutar gönderilmez                                                                                                                               | —                                                                                                    |
| Her canlı klasörün kaynağı                        | Açılıştan 15 saniye sonra ve 30 dakikada bir                                                                                                                                                  | Canlı klasörü kaldırın                                                                               |
| Anthropic, OpenAI veya Google                     | AI panelini kullanınca. [Neyin gönderildiğine](../.github/SECURITY.md#agent-connection) bakın (İngilizce)                                                                                     | Paneli kullanmayın                                                                                   |
| iPhone'unuz                                       | Bağladıktan sonra yerel ağda. [Nasıl korunduğuna](../.github/SECURITY.md#iphone-link) bakın (İngilizce)                                                                                       | **Genel › iPhone › Bağlantıyı kes**                                                                  |

**Gelişmiş › Proxy sunucusu** sayfaları, uzantıları ve bu bağlantıları kapsar. AI paneli ve iPhone bunun dışındadır. Bu ayar kapalıyken bir [VPN uzantısı](#uyumluluk) aynı bağlantıları kapsayabilir.

## Uyumluluk

- **Chrome uzantıları:** normal pencerelerde çalışır. Gizli ve geliştirici pencerelerinde, bir de kendi profili olan space'lerde çalışmaz. Bir uzantı sonradan ek izin isterse Yalqen ne istediğini gösterir ve siz onaylamadan izin vermez. Onaylayınca uzantı birkaç saniye içinde yeniden başlar. Kilidini yeniden açmanızı isteyebilir; önceden açık olan sekmelerde çalışması için sekmeyi yenileyin. Bazı uzantılar düğmelerinin menüsüne öğe ekler, örneğin bir sitede açılmak için. Kenar çubuğuna sabitlediğiniz uzantıya sağ tıklayın ya da uzantılar menüsünde yanındaki üç noktaya basın. Bitwarden, uBlock Origin Lite ve Dark Reader ile yapılan [macOS denemesine](README.md#chrome-web-store-compatibility) bakın (İngilizce).
- **VPN uzantıları:** Yalqen'in kendi VPN'i yoktur. Chrome Web Mağazası'ndaki [Proton VPN](https://chromewebstore.google.com/detail/jplgfhpmjnbigmhklmmbgecoobifkmpa) gibi bir uzantı, trafiği o sağlayıcının sunucusundan geçirebilir. Kurulu olduğu kalıcı profilin gizli pencereler dahil bütün pencerelerini ve Yalqen'in kendi bağlantılarını kapsar. Diğer kalıcı profilleri, AI panelini, iPhone bağlantısını ve bilgisayarınızdaki diğer programları kapsamaz. VPN sunucusu yanıt vermezse sayfalar normal bağlantınızla açılmaz. Uzantıyı kurduktan sonra Yalqen'i bir kez yeniden başlatın, VPN'e bağlandıktan sonra açık sekmeleri yenileyin; süren indirmeleri yeniden başlatın. [Bilinen sınırlara ve denemeye](README.md#vpn-extensions) bakın (İngilizce).
- **DRM'li video ve ses:** Widevine ile oynar (yazılım, L3). Bu yüzden bazı hizmetler HD veya 4K vermez. Linux arm64 için Widevine modülü yoktur; korumalı video orada oynamaz. [Denenen hizmetlere](README.md#drm-playback) bakın (İngilizce).
- **macOS'ta geçiş anahtarları:** Yalqen geçiş anahtarı oluşturabilir ve bunları Touch ID ile açar (**Ayarlar › Gizlilik › Touch ID geçiş anahtarları**). Anahtarlar bu Mac'te kalır. iCloud Anahtar Zinciri'ndeki, parola yöneticilerindeki veya telefondaki anahtarlar henüz çalışmaz; bunun için Apple'ın her tarayıcıya ayrı izin vermesi gerekir ([#745](https://github.com/YSamed/yalqen/issues/745)).

## Geliştirme

Uygulama `apps/browser` klasöründedir. macOS, Linux veya Windows üzerinde Node.js 24 kullanın; Windows'ta [Git for Windows](../.github/CONTRIBUTING.md#testing-windows) da gerekir.

```bash
cd apps/browser
npm ci
npm start
```

| Komut                                                 | Ne yapar                                                                       |
| ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| `npm start`                                           | Uygulamayı derler ve açar                                                      |
| `npm run dev`                                         | Uygulamayı açar; `src/renderer` içindeki arayüz değişiklikleri anında yüklenir |
| `npm run check:static`                                | Lint, biçim denetimi ve tip denetimi                                           |
| `npm run test:macos`, `test:windows`, `test:linux`    | Ortak birim testleri ve o sistemin testleri                                    |
| `npm run check`                                       | `check:static` ve bütün birim testleri; yalnızca macOS'ta geçer                |
| `npm run test:runtime`                                | Uygulamayı derler ve Electron içinde test eder                                 |
| `npm run check:tab-organize`                          | Uygulamayı derler ve **Sekmeleri düzenle** komutunu uçtan uca test eder        |
| `npm run format`                                      | Bütün dosyaları biçimlendirir                                                  |
| `npm run bench`                                       | Açılışı, sayfa yüklemeyi, komut çubuğunu ve boşta kullanımı ölçer              |
| `npm run bench:backend`, `bench:interface`            | Yalnızca ana süreç kodunu veya yalnızca arayüzü ölçer                          |
| `npm run package:mac`, `package:win`, `package:linux` | `build/release/` içine paket derler; sonuna `-- --publish never` ekleyin       |

Git hook'ları, commit mesajları ve pull request'ler için [CONTRIBUTING.md](../.github/CONTRIBUTING.md) dosyasını okuyun.

## Daha fazlası

- [Proje haritası](project-structure.tr.md): kodda neyin nerede olduğu
- [Optimizasyon analizi](optimization-analysis.md): Aralık 2026 performans ölçümleri
- İngilizce: [mimari](architecture.md), [tasarım sistemi](design-system.md), [katkı rehberi](../.github/CONTRIBUTING.md), [sürüm yayınlama](../apps/browser/RELEASING.md), [Linux paketleri](../packaging/README.md) ve [güvenlik politikası](../.github/SECURITY.md)

## Lisans

- Yalqen [MIT Lisansı](../LICENSE) ile yayınlanır.
- Uygulamaya eklenen kitaplıklar ve indirilen filtre listeleri kendi lisanslarını korur, bkz. [THIRD_PARTY_NOTICES.md](../apps/browser/THIRD_PARTY_NOTICES.md).
- Yalqen adı ve logosu MIT Lisansı kapsamında değildir.
