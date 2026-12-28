# Yalqen optimizasyon analizi

Bu belge, optimizasyon çalışmalarının başlangıç haritasıdır. Her bulgu bir `OPT-NN` kimliği taşır. Çalışmaları bu kimliklerle tek tek ele alın.

## 0. Kapsam ve taban

| Alan | Değer |
| --- | --- |
| İncelenen kod | `origin/main` @ `b19bd33a` (v0.5.15, 2026-12-04) |
| Yerel çalışma kopyası | `feat/address-in-sidebar`, `origin/main`'in 13 commit gerisinde. Satır numaraları yerel kopyada kayabilir. |
| Kaynak boyutu | `src/main` 230 dosya / 40.3k satır · `src/renderer` 128 / 22.6k · `src/shared` 57 / 9.2k · `src/preload` 13 / 2.1k · `src/page-scripts` 3 / 0.6k · `native` 1 / 70 |
| Test boyutu | 189 `*.test.mjs` (main 157, shared 21, platform 5, preload 4, renderer 1, scripts 1) + 61 runtime test dosyası |
| Paket boyutları | `apps/browser/dist` içindeki eski yerel derlemeden alındı. Bu değerler **yaklaşıktır**. |
| Ölçüm durumu | 2026-12-04: tüm performans bulguları ölçüldü. Sonuçlar her kartın "Ölçüm", "Sonuç" ve "Durum" alanlarında ve bölüm 9'dadır. Değişiklikler `perf/hot-paths` dalındadır. |

Dosya referansları `yol:satır` biçimindedir ve hepsi `b19bd33a` için geçerlidir. Kök: `apps/browser/`.

---

## 1. Katman şablonu

```
┌──────────────────────────────────────────────────────────────────────┐
│ L0  Derleme · paketleme · CI                                          │
│     vite, tsc, build-preload, build-native, electron-builder,         │
│     sign-mac / sign-win / vmp-sign, GitHub Actions                    │
├──────────────────────────────────────────────────────────────────────┤
│ L1  Electron çekirdeği (castLabs ECS v45.2.1+wvcus)                   │
│     fuses · session/partition · süreç modeli · Widevine               │
├──────────────────────────────────────────────────────────────────────┤
│ L2  Ana süreç  src/main  (Node, tek iş parçacığı)                     │
│     app · window · tabs · address-bar · pages · library · privacy     │
│     extensions · agent-bridge · devtools · storage · bench            │
├──────────────────────────────────────────────────────────────────────┤
│ L3  Ara katman                                                        │
│     src/preload (contextBridge) · src/shared (tipler, i18n, durum)    │
│     IPC: 112 ipcMain kaydı · BrowserState JSON yayını                 │
├───────────────────────────────┬──────────────────────────────────────┤
│ L4  Ön yüz  src/renderer       │ L5  Web sayfası katmanı              │
│     Svelte 5, 8 giriş noktası  │     page-preload (her sekme)         │
│     window · settings · agent  │     page-scripts (reader, dark,      │
│     command-bar · find · peek  │     component-inspector)             │
│     confirm · import · public  │     yalqen:// iç sayfalar            │
├───────────────────────────────┴──────────────────────────────────────┤
│ L6  İşletim sistemi entegrasyonu                                       │
│     macOS: native/fullscreen-titlebar.mm, vibrancy, sysctl, xattr      │
│     Windows: WCO, NSIS kayıt defteri, AppUserModelId, Git Bash         │
│     Linux: AppImage, sandbox zorunluluğu, xdg/gio                      │
└──────────────────────────────────────────────────────────────────────┘
```

### L0 — Derleme, paketleme, CI

| Öğe | Dosya | Not |
| --- | --- | --- |
| Ana süreç derlemesi | `tsconfig.main.json` | `tsc` ile paketlemeden CJS çıktı: 285 modül, ~2.0 MB JS |
| Preload derlemesi | `scripts/build-preload.mjs` | 8 preload + 3 page-script için **sırayla** 11 ayrı Vite derlemesi. Preload'lar küçültülmez (`minify: false`). |
| Ön yüz derlemesi | `vite.config.mts` | 8 HTML girişi. `__YALQEN_PLATFORM__` derleme anında `process.platform` ile sabitlenir. |
| Yerel modül | `scripts/build-native.mjs` | Yalnız macOS. `clang++` ile arm64+x86_64 evrensel `.node` üretir. |
| Paketleme | `package.json` → `build` | mac: dmg+zip, hardened runtime · win: NSIS (`oneClick: false`) · linux: AppImage |
| Fuse ayarları | `package.json` → `electronFuses` | runAsNode kapalı, ASAR bütünlüğü açık, yalnız ASAR'dan yükleme açık |
| İmzalama | `scripts/sign-mac.mjs`, `sign-win.mjs`, `vmp-sign.mjs` | Windows'ta Authenticode yok, yalnız VMP imzası var (`sign-win.mjs:4`) |
| CI | `.github/workflows/ci.yml` | mac: `test:macos` · linux: `check:static` + `test:linux` + AppImage paketi · win: `test:windows` + paket |
| Sürüm çıktısı | GitHub Release v0.5.27 | `arm64.dmg/zip`, `x64.exe`, `x64.AppImage`, `arm64.AppImage`. Intel Mac ve Windows arm64 paketi yok. |

### L1 — Electron çekirdeği

| Öğe | Dosya | Not |
| --- | --- | --- |
| Electron | `package.json` | `castlabs/electron-releases#v45.2.1+wvcus` (Widevine DRM) |
| Oturumlar | `src/main/app/sessions.ts:16-25` | `persist:daily`, `private`, `developer` ve her alan için ayrı bir partition |
| Ek Chromium özelliği | `src/main/main.ts:213` | `SpareRendererForSitePerProcess` |
| Widevine bekleme | `src/main/app/widevine.ts` | Açılış en çok 3 sn bekler (`WIDEVINE_WAIT_MS`) |
| Sayfa güvenliği | `src/main/tabs/tabs.ts:205-213` | `sandbox: true`, `contextIsolation: true`, `nodeIntegration: false` |

### L2 — Ana süreç

| Klasör | Dosya / satır | Sorumluluk | Sıcak yol |
| --- | --- | --- | --- |
| `main.ts` | 1 / 1597 | 120 import satırı (2 tanesi yalnız tip), tüm depoların kurulumu, 45 IPC kaydı, yaşam döngüsü | Açılış |
| `window/` | 25 / 5696 | `YalqenWindow` (3100 satır), katmanlar (overlay), cam, tam ekran | Her durum değişikliği |
| `tabs/` | 25 / 5543 | `TabManager` (3057 satır), dondurma, bellek koruyucu, kalıcılık | Her sayfa olayı |
| `agent-bridge/` | 48 / 8217 | Ajan sohbeti, ACP, terminal (node-pty), MCP araçları | Ajan akışı |
| `extensions/` | 23 / 5496 | Chrome uzantıları, Web Store, net-request kuralları | Her ağ isteği (kurallar) |
| `library/` | 22 / 4376 | Geçmiş, yer imleri, indirmeler, içe aktarma, alanlar | Açılış, ziyaret |
| `privacy/` | 35 / 3648 | Reklam engelleme, çerezler, HTTPS-only, parolalar, tehdit listeleri | **Her ağ isteği** |
| `devtools/` | 8 / 1203 | CDP, cihaz öykünme, istek kuralları | İsteğe bağlı |
| `pages/` | 13 / 964 | `yalqen://` yönlendirici, iç sayfalar | Her iç sayfa |
| `address-bar/` | 7 / 947 | Komut çubuğu görünümü, öneriler, ön bağlantı | Her tuş vuruşu |
| `app/` | 19 / 2053 | Ayarlar, menü, profiller, güncelleyici, Widevine | Açılış |
| `storage/` | 1 / 102 | `JsonFile`: geciktirilmiş, atomik JSON yazma | Her depo değişikliği |
| `bench/` | 2 / 338 | Ölçüm işaretleri, olay döngüsü gecikmesi, yazma sayaçları | Yalnız ölçümde |

Ağır bağımlılıklar zaten tembel yüklenir. Örnekler: `claude-agent-sdk`, `node-pty`, `parse5`, `electron-updater`, Ghostery motoru (`privacy/adblock.ts:12-15`). Yeni bağımlılıklar için bu deseni koruyun.

### L3 — Ara katman (preload, IPC, shared)

| Öğe | Dosya | Not |
| --- | --- | --- |
| Pencere arayüzü API'si | `src/preload/preload.ts` | `window.yalqen`: 60+ metot. Çoğu `invoke`, durum ise `subscribe`. |
| Katman preload'ları | `command-`, `find-`, `confirm-`, `import-`, `peek-preload.ts` | Her biri 11-35 satır |
| Sayfa preload'u | `src/preload/page-preload.ts` (669 satır, ~47 KB çıktı) | **Her sekmede** çalışır: kaydırma hareketi, parola doldurma, okuma listesi, boosts, easels, karanlık mod |
| Uzantı API'leri | `src/preload/extension-apis.ts` (770 satır, ~24 KB) | Uzantı sayfaları |
| IPC kanalları | `src/shared/ipc-types.ts` | 64 kanal adı. `ipcMain` kayıtlarının 45'i `main.ts` içinde. |
| Gönderen doğrulama | `src/main/main.ts:1209-1217` | `senderWindow`, `uiContents` ve ana çerçeve eşleşmesi |
| Durum yayını | `src/main/window/window.ts:799-812` | Tüm `BrowserState` her değişiklikte `JSON.stringify` ile dizgiye çevrilir |
| Durum yeniden kullanımı | `src/shared/browser-state.ts` | Ön yüz, değişmeyen nesneleri korur. Svelte yalnız değişen alanı çizer. |
| Çeviri | `src/shared/i18n.ts:1-3` | `en`, `tr`, `zh` statik import edilir (toplam ~297 KB kaynak) |

### L4 — Ön yüz (Svelte 5)

| Klasör | Dosya / satır | En büyük dosyalar |
| --- | --- | --- |
| `window/` | 24 / 5819 | `TabPanel.svelte` 1272, `Toolbar.svelte` 1096, `App.svelte` 812 |
| `agent/` | 25 / 5293 | `ChatComposer` 829, `AgentChat` 681, `AgentPanel` 543 |
| `settings/` | 22 / 4629 | `Sites` 609, `Settings` 595 |
| `public/` | 19 / 3171 | İç sayfa şablonları ve betikleri, `tokens.css` |
| `command-bar/` | 6 / 1332 | `CommandBar` 532 |
| Diğer | `import-screen`, `peek`, `confirm`, `find-bar`, `ui`, `chrome` | |

Eski yerel derlemedeki yaklaşık parça boyutları:

| Parça | Boyut | Yükleyen |
| --- | --- | --- |
| `app-*.js` (ortak parça, 3 dili içerir) | ~346 KB | **8 girişin hepsi** (find ve confirm dahil) |
| `AgentTerminal-*.js` (xterm) | ~338 KB | Tembel yüklenir (`AgentPanel.svelte:164`) |
| `es6-*.js` (tldts) | ~270 KB | Tembel yüklenir (`Sites.svelte:209`) |
| `AgentPanel-*.js` | ~170 KB | Tembel yüklenir (`App.svelte:204`) |
| `settings-*.js` | ~109 KB | `settings.html` |
| `index-*.js` | ~88 KB | Pencere arayüzü |

### L5 — Web sayfası katmanı

| Öğe | Dosya | Not |
| --- | --- | --- |
| Sayfa betikleri | `src/page-scripts/*.ts` | IIFE, küçültülmüş: dark-reader ~108 KB, reader ~68 KB, component-inspector ~42 KB |
| Sayfa dinleyicileri | `page-preload.ts:175, 216, 598-615` | `wheel` (capture, passive), her tıklamada IPC gönderen `pointerdown`, parola alanları için `subtree` MutationObserver |
| İç sayfalar | `src/main/pages/*` | CSP yalnız satır içi stile izin verir. `tokens.css` sayfaya gömülür. |

### L6 — İşletim sistemi entegrasyonu

Ayrıntılar için bölüm 3'e bakın. Platform kontrolleri 42 dosyada 176 kez geçer. En yoğun dosyalar: `platform.ts` (24), `window.ts` (15), `main.ts` (14), `App.svelte` (12), `shared/shortcuts.ts` (10).

---

## 2. Süreç modeli ve sıcak yollar

### 2.1 Açılış zinciri

```
modules-loaded   main.ts: 120 import satırı, 285 CJS modülü ASAR'dan require edilir
  │              registerInternalScheme, profil kaydı, SettingsStore (1. kez okunur, main.ts:211)
app-ready        app.whenReady()                                     main.ts:1590
  │              await widevineReady()  ≤ 3 sn                      main.ts:1593
  │              startBrowser(): ~25 depo, çoğu readFileSync ile     main.ts:215+
stores-loaded    SettingsStore 2. kez okunur (main.ts:221)
  │              await extensions.loadAll()                          main.ts:1559
extensions-loaded
  │              openInitialWindows → YalqenWindow                   main.ts:1484
windows-opened   arayüz yüklenir, yerleşimini bildirir, sonra pencere gösterilir
ui-loaded / window-shown / first-page-loaded
                 komut çubuğu ön ısıtması: ilk did-stop-loading veya 5 sn   main.ts:1475-1482
```

Bu işaretleri `npm run bench` zaten kaydeder (`scripts/bench.mjs` → `STARTUP_MARKS`).

### 2.2 Durum yayını (her değişiklik)

```
tabs / ayarlar / ajan olayı ──► pushState()            window.ts:799
                                 setImmediate ile birleştirme
                                 state(): tüm sekme anlık görüntüleri + favoriler + canlı klasörler
                                          + indirmeler + ajan durumu ...      window.ts:820-860
                                 JSON.stringify(tüm durum) → önceki dizgiyle karşılaştır
                                 uiContents.send + floatingChat.send
renderer ──► JSON.parse ──► reuseBrowserState (derin karşılaştırma) ──► Svelte $derived alanlar
```

### 2.3 Ağ isteği (her istek, her oturum)

```
onBeforeRequest      adblock gate: threatGuard + net-request kuralları + Ghostery   privacy/adblock.ts:136-150
onBeforeSendHeaders  sorted(send stages) → signIn, cookies, adBlock, extensions     privacy/header-stages.ts:76
onHeadersReceived    sorted(receive stages), stage başına {...details} kopyası, async  header-stages.ts:77-82
onCompleted / onErrorOccurred   3. taraf çerez temizliği                          privacy/third-party-cookies.ts:95-103
```

Her adım ana sürece bir JS geçişi demektir. Electron her olay için tek dinleyici tutar. Bu nedenle tüm aşamalar `header-stages.ts` ile birleştirilir.

### 2.4 Sekme yaşam döngüsü

- **Dondurma:** etkin olmayan sekme 10 sn sonra CDP ile `frozen` yapılır (`tabs/tab-freezer.ts`).
- **Atma (discard):** her 15 sn bir kontrol yapılır. Varsayılan eşik 30 dk'dır (`tabs/memory-saver.ts`).
- **Bellek baskısı:** yalnız macOS'ta, `sysctl` alt süreciyle okunur (`memory-saver.ts:42-50`).

### 2.5 Katman görünümleri (overlay)

Pencere başına ayrı `WebContentsView` örnekleri: arayüz, komut çubuğu (ortak, ön ısıtılmış), bul çubuğu, onay, içe aktarma, ipucu, gezinti ipucu, üzerine gelme önizlemesi, sayfa bildirimi, link peek, yüzen sohbet ve ajan paneli. Hepsi tembel oluşturulur. Hiçbiri boşta kapatılmaz; yalnız çıkışta yok edilir.

---

## 3. Platform analizi

2026-12-16'da kenar çubuğunda adres, bellek baskısı, sürüm mimarisi, GAP-01 ve GAP-05 satırları v0.5.27'ye göre güncellendi. Diğer satırlar bölüm 0'daki tabana aittir.

### 3.1 Özellik matrisi

| Konu | macOS | Windows | Linux | Kaynak |
| --- | --- | --- | --- | --- |
| Başlık çubuğu | `hiddenInset`, trafik ışıkları | `hidden` + Window Controls Overlay | `hidden` + WCO | `window.ts:389-390` |
| Cam / saydamlık | `vibrancy: 'hud'`, saydam pencere | Yok | Yok | `window/glass.ts:3` |
| Tam ekran başlık şeridi | Yerel modül gizler | — | — | `window/fullscreen-titlebar.ts`, `native/*.mm` |
| Kenar çubuğunda adres | Var | Var, yeni pencerelerde geçerli olur | Var, yeni pencerelerde geçerli olur | `window.ts` → `drawnCaption` |
| Uygulama menüsü | Sistem menüsü | Pencere menüsü (`windowMenu`) | Pencere menüsü | `window.ts:830`, `app/menu.ts:68` |
| Çıkış onayı | Var | Yok | Yok | `main.ts:561` |
| Varsayılan tarayıcı | `setAsDefaultProtocolClient` | NSIS kayıt defteri + `ms-settings:defaultapps` | `setAsDefaultProtocolClient` + mimeTypes | `app/default-browser.ts`, `build/installer.nsh` |
| Bildirim kimliği | — | `setAppUserModelId` | — | `main.ts:194` |
| Bellek baskısı | `sysctl` (15 sn) | `os.freemem()` (15 sn) | `os.freemem()` (15 sn), baskı Chromium'a da iletilir | `tabs/memory-saver.ts`, `app/memory-pressure-relay.ts` |
| Yazım denetimi | Sistem denetleyicisi | Hunspell dilleri ayarlanır | Hunspell dilleri ayarlanır | `app/sessions.ts:51` |
| İndirme karantinası | `xattr com.apple.quarantine` | Yok | Yok | `platform.ts` → `quarantineFile` |
| Ekran görüntüsü izleme | Var | Yok | Yok | `main.ts:692` |
| Sistem izin panoları | Var | — | — | `privacy/system-access.ts` |
| Passkeys | Provisioning profile gerekir | — | — | `privacy/passkeys.ts:27` |
| Kaydırma ile geri/ileri | Trackpad | Tekerlek çentikleri filtrelenir | Tekerlek çentikleri filtrelenir | `page-preload.ts:189` |
| Terminal kabuğu | `/bin/zsh` | Git Bash (`winBash`), PATHEXT, cygpath | `which bash` / `/bin/sh` | `platform.ts` |
| Metin olarak aç | `open -t` | `open` + editör listesi | `xdg-mime` + `gio` | `platform.ts` → `openAsText` |
| Sandbox | Varsayılan | Varsayılan | `--no-sandbox` ile açılmaz | `main.ts:177` |
| Güncelleme | electron-updater, zip | electron-updater, `latest-win` kanalı | AppImage, `CHROME_DESKTOP` geçici çözümü | `app/updater.ts:27-41` |
| İmzalama | Apple + VMP (EVS) | Yalnız VMP, Authenticode yok | Yok, provenance kaydı var | `scripts/sign-*.mjs` |
| Sürüm mimarisi | yalnız arm64 | yalnız x64 | x64 ve arm64 | GitHub Release v0.5.27 |
| CI | `test:macos` + `build:renderer` | `test:windows` + paket | `check:static` + `test:linux` + paket | `.github/workflows/ci.yml` |

### 3.2 Platform boşlukları

| Kimlik | Platform | Boşluk | Etki |
| --- | --- | --- | --- |
| GAP-01 | Windows, Linux | Kapandı (OPT-22). Gerçek düşük bellekli cihazda denenmedi. | Düşük bellekli cihazda performans |
| GAP-02 | Windows | Cam malzemesi yok. Electron `setBackgroundMaterial('mica' / 'acrylic')` sunar. | Görsel eşitlik |
| GAP-03 | Windows | Authenticode imzası yok | SmartScreen uyarısı |
| GAP-04 | macOS | Intel paketi yok. Yerel modül yine de x86_64 dilimi derler. | Intel kullanıcıları dışarıda, modülde fazladan dilim |
| GAP-05 | Windows | arm64 paketi yok. Linux arm64 AppImage yayımlanıyor. | Snapdragon cihazlar dışarıda |
| GAP-06 | Linux | Yalnız AppImage. deb, rpm ve Flatpak yok. | Kurulum ve güncelleme yolu sınırlı |
| GAP-07 | Hepsi | Ön yüz platform değeri derleme anında sabitlenir (`vite.config.mts`) | Çapraz derleme yanlış arayüz üretir. Paket hedef işletim sisteminde derlenmelidir. |

---

## 4. Bulgu kartı şablonu

Her optimizasyon çalışmasını bu kartla başlatın. Kartı doldurmadan kod değiştirmeyin.

```markdown
### OPT-NN — <kısa başlık>

| Alan | Değer |
| --- | --- |
| Katman | L0 / L1 / L2 / L3 / L4 / L5 / L6 |
| Platform | Hepsi / macOS / Windows / Linux |
| Kanıt | `dosya:satır@b19bd33a` |
| Sıklık | Açılış / Her durum değişikliği / Her ağ isteği / Her sayfa / Her DOM değişikliği / Periyodik / Derleme |
| Metrik | Ör. `extensions-loaded - app-ready` (ms), olay döngüsü p99, RSS (MB), parça boyutu (KB) |
| Ölçüm yöntemi | Komut ve senaryo (bölüm 6) |
| Taban değer | Ölçülen değer + tarih + makine |
| Hedef | Sayısal hedef |
| Değişiklik | En küçük çözüm |
| Riskler ve kısıtlar | Bölüm 7'deki ilgili kısıtlar |
| Kapsayan testler | `test/...` dosyaları ve runtime testleri |
| Sonuç | Ölçülen yeni değer, fark |
| Durum | Hipotez / Ölçüldü / Uygulandı / Reddedildi |
```

---

## 5. Bulgular

Bu bulgular statik okumayla başladı ve 2026-12-04 tarihinde ölçüldü. "Hipotez" durumundaki bir bulguyu değiştirmeden önce taban değerini ölçün.

### Açılış

#### OPT-01 — Açılış zinciri sıralı ilerliyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L1, L2 / Hepsi |
| Kanıt | `main.ts:1590-1595` (`await widevineReady()` → `startBrowser`), `main.ts:1559` (`extensions.loadAll()` bitmeden pencere açılmaz) |
| Sıklık | Açılış |
| Metrik | `app-ready → stores-loaded → extensions-loaded → windows-opened → window-shown` |
| Fikir | Pencere arayüzünün yüklenmesini uzantı yüklemesiyle paralel başlatmak. Sayfa yüklemesi uzantılar hazır olana kadar bekler. |
| Risk | Uzantı içerik betikleri ilk sayfayı kaçırabilir. Widevine sırası DRM için korunmalı (bölüm 7). |
| Ölçüm | `components.whenReady()` kurulu CDM ile 3 ms, boş profilde 12-20 sn (indirme). Bench her çalıştırmada boş profil açtığı için açılışa her seferinde 3000 ms ekliyordu (`app-ready → stores-loaded` ≈ 3050 ms). |
| Sonuç | Kurulu tarayıcıda Widevine beklemesi yok sayılabilir. 3 sn yalnız ilk açılışta ve yeni profilde olur. Bench artık CDM'i `bench/.cache/WidevineCdm` içinden kopyalar; açılış ölçümleri gerçek kullanımı yansıtır. |
| Durum | Ölçüldü; uygulama değişikliği gerekmedi, bench düzeltildi |

#### OPT-02 — Ana süreç paketlenmiyor, derleme önbelleği yok

| Alan | Değer |
| --- | --- |
| Katman / Platform | L0, L2 / Hepsi |
| Kanıt | `tsconfig.main.json` (yalnız `tsc`), `main.ts` 120 import satırı (2 tanesi yalnız tip), 285 CJS modülü (~2.0 MB). `module.enableCompileCache` kullanılmıyor. |
| Sıklık | Açılış |
| Metrik | `modules-loaded` işareti |
| Fikir | Önce `module.enableCompileCache()` (en küçük değişiklik). Sonra gerekirse ana süreci tek dosyada paketlemek. |
| Risk | Testler `dist/` içindeki modülleri tek tek import eder. Paketleme ayrı bir çıktı gerektirir. `__dirname` göreli yollar (`fullscreen-titlebar.ts`, `threat-lists.ts:81` worker, `app/paths.ts`) ve tembel `require` sınırları korunmalı. |
| Ölçüm | Profil: modül yükleme ~58 ms (derleme 22 ms, dosya okuma 10 ms). `NODE_COMPILE_CACHE` ile `modules-loaded` 126-133 ms → 126 ms. |
| Sonuç | Derleme önbelleği en çok ~7 ms kazandırır. Paketleme en çok derleme ve okuma payını (~32 ms) kazandırabilir, ama test düzenini bozar (bölüm 7, madde 5). |
| Durum | Reddedildi (ölçüldü) |

#### OPT-03 — Depolar açılışta eşzamanlı okunuyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `src/main` içinde 91 eşzamanlı `fs` çağrısı. ~25 depo kurucuda `readFileSync` kullanır (ör. `library/history.ts:34`, en çok 5000 kayıt). `SettingsStore` iki kez okunur (`main.ts:211`, `main.ts:221`). |
| Sıklık | Açılış |
| Metrik | `stores-loaded - app-ready` |
| Fikir | İlk pencere için gerekmeyen depoları ertelemek. Ayar dosyasını bir kez okumak. |
| Risk | Depo sırası ve göç kodu (`migrateDarkOptOuts`) |
| Ölçüm | `app-ready → stores-loaded` ≈ 37 ms (50 sekmeli profil, kurulu CDM) |
| Sonuç | Erteleme en çok birkaç ms kazandırır. Göç sırası riski buna değmez. |
| Durum | Reddedildi (ölçüldü) |

### Ara katman ve durum

#### OPT-04 — Her değişiklikte tüm `BrowserState` yeniden kuruluyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2, L3, L4 / Hepsi |
| Kanıt | `window.ts:799-812` (`JSON.stringify(this.state())`), `window.ts:820-860` (tüm sekmeler, favoriler, canlı klasörler, indirmeler, ajan durumu) |
| Sıklık | Her durum değişikliği: yükleme ilerlemesi, başlık, medya, indirme |
| Metrik | `bench` → `title` senaryosu, olay döngüsü p99, `bench:interface` |
| Fikir | Yavaş değişen alanları (favoriler, canlı klasörler, ajan, ayar türevleri) ayrı kanala almak veya sekme anlık görüntüsünü önbelleğe almak |
| Risk | `reuseBrowserState` sözleşmesi, `test/helpers/interface-harness.mjs` sabit durumu |
| Ölçüm | `title` senaryosu, 50 sekme: 15 sn'de 15 itme, itme başına 39 KB, toplam serileştirme 11-13 ms. Profil: `pushState` 12.5 ms (itme başına ~0.8 ms), bunun 2.7 ms'i `darkApplies`. 40 koyu site seçimiyle `darkApplies` itme başına 0.623 ms → 0.029 ms. Ön yüzde uygulama 200 sekmede 0.7 ms (OPT-10). |
| Sonuç | Kanal ayırma itme başına 1 ms'den az kazandırır ve `reuseBrowserState` sözleşmesini değiştirir. Yalnız `darkSite` alan adı sorgusu önbelleğe alındı (`library/boosts.ts`, en çok 1024 kayıt). Bench artık `state` yazma satırını raporlar (`window.ts`). |
| Durum | Kısmen uygulandı |

#### OPT-05 — Ajan akışında tüm sohbetin serileştirilmesi

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2, L3 / Hepsi |
| Kanıt | İlk bulgu yanlıştı: `window.ts:1242-1243` ve `:1286-1287` yalnız proje etkinleştirme ve sağlayıcı seçiminde çalışır, her parçada çalışmaz. Gerçek yol: `agent-chat.ts` `changed()` yayını 32 ms ile sınırlar. `publish()` her yayında tüm mesajları `JSON.stringify` eder (en çok 120 mesaj / 1 MiB). |
| Sıklık | Ajan yanıtı akarken en çok 32 ms'de bir |
| Metrik | Akış sırasında olay döngüsü p99 ve IPC bayt sayısı |
| Ölçüm | 120 mesaj (866 KB): ana süreçte serileştirme 0.53 ms. Ön yüzde ayrıştırma 0.32 ms ve `reuseChatSnapshot` 0.16 ms. Saniyede ~30 yayında ana süreç CPU'sunun ~%1.6'sı. Ön yüz değişmeyen mesajların nesne kimliğini korur, yalnız akan mesaj yeniden çizilir. |
| Sonuç | Önek önbelleği, yerinde değişen mesajlar nedeniyle (`agent-chat.ts:911`, `:1087`) geçersiz kılma gerektirir. Kazanç riske değmez. |
| Durum | Reddedildi (ölçüldü) |

#### OPT-06 — IPC yüzeyi dağınık

| Alan | Değer |
| --- | --- |
| Katman / Platform | L3 / Hepsi |
| Kanıt | 112 `ipcMain` kaydı. 45'i `main.ts` içinde. Kanal adları `shared/ipc-types.ts` içinde. |
| Sıklık | Bakım |
| Fikir | `main.ts` IPC kayıtlarını alan modüllerine taşımak (`*-handlers.ts` deseni zaten var) |
| Durum | Bakım bulgusu, performans etkisi yok. Bu çalışmada ele alınmadı. |

### Ağ

#### OPT-07 — Ağ isteği başına birden çok JS geçişi ve sıralama

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `privacy/header-stages.ts:26` (`sorted()` her istekte dizi oluşturur ve sıralar), `header-stages.ts:53` (aşama başına `{...details}` kopyası), `privacy/adblock.ts:136-150`, `privacy/third-party-cookies.ts:95-103`. Hiçbir dinleyici URL filtresi kullanmaz. |
| Sıklık | **Her ağ isteği** |
| Metrik | `bench` → `pages` senaryosu, olay döngüsü p99, ilk sayfa yükleme süresi |
| Fikir | Sıralı diziyi aşama değişince bir kez hesaplamak. Aşama yoksa dinleyiciyi kaldırmak. |
| Risk | Aşama sırası anlamı, Ghostery CSP aşaması |
| Ölçüm | `pages` profili (5 sayfa): gönderme aşamaları 3.7 ms, alma aşamaları 10.7 ms. Bunun ~2.5 ms'i `sorted()`. İstek kapısı ~38 ms, bunun 34 ms'i Ghostery eşleştirmesi. |
| Sonuç | Sıralı dizi artık `attachHeaderStages` içinde bir kez kurulur. Aşamalar yalnız `setSendStage` ve `setReceiveStage` ile değişir, ikisi de yeniden bağlar. Aşama başına `{...details}` kopyası kaldı: her alma aşaması önceki aşamanın başlıklarını görmelidir. |
| Durum | Uygulandı |

#### OPT-08 — Çerez engelleyicide sınırsız alan adı önbelleği

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `privacy/third-party-cookies.ts:62` (`domains` Map) |
| Sıklık | Her yeni ana makine adı |
| Sonuç | Bulgu yanlış. `siteOf` önbelleği 256 kayıtla sınırlar ve en eski kaydı siler (`third-party-cookies.ts:14-17`). |
| Durum | Reddedildi |

#### OPT-20 — Reklam engelleyici yenilemesi ana iş parçacığında

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `privacy/adblock.ts:84-114`: motor eskiyse (`adblock-engine.ts:10`, 7 gün) veya listeler değiştiyse, 30 sn sonra ve sistem en az 10 sn boştayken `fetchEngine` motoru yeniden kurar. `pages` profilinde ~210 ms tek uzun görev. |
| Sıklık | Haftada bir civarı, sistem boştayken |
| Fikir | Liste ayrıştırmasını `worker_threads` içine almak. Ana süreç yalnız serileştirilmiş motoru yükler (~12 ms). |
| Risk | Ghostery motoru ve istisna uygulaması (`applyAdBlockExceptions`) ana süreçte kalmalı |
| Durum | Uygulandı |
| Değişiklik | Listeler ana süreçte indirilir, `adblock-engine-worker.ts` içinde ayrıştırılıp serileştirilir; ana süreç yalnız `deserialize` eder. İş parçacığı açılamazsa eskisi gibi ana süreçte ayrıştırılır. |
| Ölçüm | Paketli uygulamada (Electron 45, asar), 12 listenin 11'i (adtidy listesi ağda kapalıydı), 4 tur: ana iş parçacığındaki en uzun blok ilk kurulumda 527-590 → 30-31 ms, sonrakilerde 193-274 → 24-27 ms. Toplam süre arka planda ~520-600 ms; motor boyutu ve içeriği aynı (4.45 MB). |
| Test | `test/main/privacy/adblock-engine.test.mjs`: ana süreçteki ayrıştırıcı hata atacak şekilde bozulduğunda motor yine kurulur; iş parçacığı kaldırılınca test düşer. |

### Ön yüz

#### OPT-09 — Üç dil her ön yüz sayfasına yükleniyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L3, L4 / Hepsi |
| Kanıt | `shared/i18n.ts:1-3` üç dili statik import eder. `renderer/locale.ts` bunu her girişte çalıştırır. Eski derlemede ortak `app-*.js` (~346 KB) find, confirm ve peek dahil 8 girişin hepsine yüklenir. |
| Sıklık | Her katman görünümü ve pencere oluşturma |
| Metrik | Parça boyutu, katman ilk çizim süresi, `bench:interface` |
| Fikir | Ön yüzde yalnız seçili dili yüklemek. Ana süreç üç dili tutmaya devam eder. |
| Risk | `t()` eşzamanlı çağrılır. Dil, bileşenler bağlanmadan önce hazır olmalı. |
| Ölçüm | V8 derleme + çalıştırma (Node, 15 tekrar medyanı): yalnız `en` 97 KB → 0.76 ms; `en+tr+zh` 267 KB → 1.44 ms. Kazanç görünüm oluşturma başına ~0.7 ms. |
| Sonuç | Kazanç küçük. Ana süreç ve testler dillerin eşzamanlı yüklenmesine bağlı. Ayırma için takma ad veya üst düzey `await` gerekir ve modül sırası riski getirir. |
| Durum | Reddedildi (ölçüldü) |

#### OPT-10 — Sekme listesi sanallaştırılmamış

| Alan | Değer |
| --- | --- |
| Katman / Platform | L4 / Hepsi |
| Kanıt | `renderer/window/TabPanel.svelte` (1272 satır). Ön yüzde sanallaştırma veya `content-visibility` kullanımı yok. |
| Sıklık | Çok sekmeli pencerede her durum değişikliği ve kaydırma |
| Metrik | 200+ sekmeli sabit durumla `bench:interface` |
| Ölçüm | `bench:interface`, durum uygulama medyanı (JS, düzen ve çizim hariç). Arka plan başlığı: 50 sekme 0.2 ms, 200 sekme 0.7 ms, 1000 sekme 3.6 ms. İndirme ilerlemesi: 0.1 / 0.3 / 1.7 ms. |
| Sonuç | Maliyet sekme sayısıyla doğrusal, ama 200 sekmede 1 ms'nin altında. Sanallaştırma sürükle-bırak, seçim ve erişilebilirlik riski getirir. |
| Durum | Ertelendi (ölçüldü). 1000+ sekme gerçek kullanımda görülürse yeniden ele alın. |

#### OPT-11 — Büyük bileşenler ve dosyalar

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2, L4 / Hepsi |
| Kanıt | `window.ts` 3100, `tabs.ts` 3057, `main.ts` 1597, `TabPanel.svelte` 1272, `Toolbar.svelte` 1096, `ChatComposer.svelte` 829, `App.svelte` 812 satır. Ön yüz için yalnız 1 birim test dosyası var. |
| Sıklık | Bakım |
| Fikir | Tek sorumluluk ilkesine göre bölmek. Önce çok değişen kısımlardan başlamak. |
| Durum | Bakım bulgusu. Bu çalışmada ele alınmadı. |

### Süreç ve bellek

#### OPT-12 — Katman görünümleri hiç boşta kapatılmıyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L1, L2 / Hepsi |
| Kanıt | `window/overlay-view.ts`, `tooltip-overlay.ts:127`, `navigation-hint.ts:102`, `hover-preview.ts:306`, `page-notice.ts:104`. Her biri ayrı `WebContentsView` ve büyük olasılıkla ayrı bir renderer sürecidir. Yalnız çıkışta yok edilir. |
| Sıklık | Pencere başına kalıcı bellek |
| Metrik | `app.getAppMetrics()` süreç sayısı ve süreç başına bellek |
| Fikir | Küçük `data:` katmanlarını (ipucu, gezinti ipucu, sayfa bildirimi) tek görünümde birleştirmek veya boşta kapatmak |
| Risk | Katmanlar sayfa görünümlerinin üstünde çizilmek zorunda. Bu yüzden ayrı görünümdür. |
| Ölçüm | Açılıştan sonra 7 süreç, ~751 MB çalışma kümesi. Her `data:` katmanı ayrı bir süreçtir (~16 MB footprint). İpucu gösterimi: sıcak görünümle ~7 ms, yeni görünümle ~65 ms. |
| Sonuç | İpucu, gezinti ipucu, sayfa bildirimi ve üzerine gelme önizlemesi gizlendikten 60 sn sonra kapanır (`overlay-view.ts` → `closeWhenIdle`). Sonraki gösterim yeni görünüm yükler. `test/runtime/window/tooltips.mjs` sürecin kapandığını ve ipucunun yeniden açıldığını doğrular. Üzerine gelme önizlemesi boşta kapanırken `hide()` çağırmaz, bu yüzden `begin()` ile başlamış bir bilet geçerli kalır. Tek görünümde birleştirme seçilmedi: katmanların boyut ve konum mantığı farklıdır. |
| Risk (kalan) | 60 sn'den uzun aradan sonraki ilk ipucu ~60 ms geç görünür. Komut çubuğu ön ısıtması (~93 MB) ve yedek renderer bu değişikliğin dışındadır. |
| Durum | Uygulandı |

#### OPT-13 — Bellek baskısı okuması

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2, L6 / macOS (maliyet), Windows ve Linux (eksik özellik, GAP-01) |
| Kanıt | `tabs/memory-saver.ts:81-89`: atılabilir bir sekme varken her 15 sn'de `sysctl` alt süreci başlatılır. `memory-saver.ts:43`: diğer platformlar her zaman `normal` döndürür. |
| Sıklık | Periyodik (15 sn) |
| Fikir | Linux için `/proc/pressure/memory`, Windows için `process.getSystemMemoryInfo()`. macOS'ta alt süreç yerine daha ucuz bir kaynak. |
| Sonuç | macOS'ta `sysctl` yalnız atılabilir sekme varken 15 sn'de bir çalışır. Maliyet küçük. Windows ve Linux eşikleri bu makinede ayarlanamaz ve doğrulanamaz. |
| Durum | Windows ve Linux kısmı OPT-22 ile uygulandı. macOS'taki `sysctl` maliyeti küçük olduğu için değişmedi. |

#### OPT-14 — Dondurma CDP hata ayıklayıcısı kullanıyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `tabs/tab-freezer.ts:1` (`attachDebugger` / `detachDebugger`) |
| Sıklık | Her dondurma ve çözme |
| Sonuç | Electron sekmeyi dondurmak için `Page.setWebLifecycleState` (`tab-freezer.ts:82`) dışında bir API sunmaz. Hata ayıklayıcı yalnız durum değişirken bağlanır. |
| Durum | Reddedildi |

### Web sayfası katmanı

#### OPT-15 — Sayfa preload'u büyük ve küçültülmemiş

| Alan | Değer |
| --- | --- |
| Katman / Platform | L0, L5 / Hepsi |
| Kanıt | `scripts/build-preload.mjs` (`minify: false`). `page-preload.js` ~47 KB, her sekmede çalışır. |
| Sıklık | Her sayfa yüklemesi |
| Metrik | Preload çalışma süresi, sayfa başına bellek |
| Risk | Sandbox preload'u tek dosya olmalı, ortak parça kullanamaz. Kaynak eşlemeleri korunmalı. |
| Ölçüm | `page-preload.js` 47 KB. V8 derlemesi sayfa başına ~0.3 ms. |
| Sonuç | Küçültme en çok ~0.3 ms kazandırır ve hata ayıklamayı zorlaştırır. |
| Durum | Reddedildi (ölçüldü) |

#### OPT-16 — Her sayfada sürekli çalışan dinleyiciler

| Alan | Değer |
| --- | --- |
| Katman / Platform | L5 / Hepsi |
| Kanıt | `page-preload.ts:216` (her `pointerdown` için IPC, yalnız bölünmüş görünümde gerekir), `page-preload.ts:598-615` (`subtree` MutationObserver eklenen her düğümde `querySelector` çalıştırır), `page-preload.ts:350` (100 ms aralıklı kontrol, süre sınırlı) |
| Sıklık | Her tıklama, her DOM değişikliği |
| Metrik | DOM'u yoğun değiştiren bir sayfada (ör. akış yapan sohbet sayfası) performans profili |
| Sonuç | Sürekli maliyet yok. `pointerdown` IPC yalnız tıklamada gider. Parola alanı `MutationObserver`'ı `FILL_WATCH_MS` (10 sn) sonra kapanır (`page-preload.ts:313`, `:624`). |
| Durum | Reddedildi (incelendi) |

### Depolama

#### OPT-17 — JSON serileştirme ana iş parçacığında

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `storage/json-file.ts` → `serialize()` her yazmada tüm veriyi `JSON.stringify` eder. Çıkışta ~14 depo eşzamanlı yazılır (`main.ts:1434-1466`). |
| Sıklık | Her depo değişikliği (500 ms birleştirme), çıkış |
| Metrik | `bench` yazma sayaçları (`countWrite`: sayı, bayt, `serializeMs`) |
| Ölçüm | En büyük depo geçmiştir: yazma başına ~1 MB / ~3 ms. Yazma 5 sn ertelenir. Başlık değişiklikleri sayfa başına sınırlıdır (`history.ts:9`, `MAX_TITLE_CHANGES`). |
| Sonuç | Uzun görev üretmez. Worker'a taşıma veri kopyalama maliyeti getirir. |
| Durum | Reddedildi (ölçüldü) |

### Derleme ve CI

#### OPT-18 — Preload derlemeleri sırayla çalışıyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L0 / Geliştirme |
| Kanıt | `scripts/build-preload.mjs`: 11 `vite build` çağrısı `for ... await` ile sırayla çalışır |
| Sıklık | Her `build`, `test`, `dev` |
| Fikir | Derlemeleri paralel çalıştırmak |
| Ölçüm | `node scripts/build-preload.mjs` toplam 0.18 sn (11 derleme) |
| Durum | Reddedildi (ölçüldü) |

#### OPT-19 — Runtime testleri CI'da çalışmıyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L0 / Hepsi |
| Kanıt | `.github/workflows/*.yml` içinde `test:runtime` yok. 61 runtime test dosyası yalnız yerelde çalışır. |
| Etki | Ön yüz optimizasyonları için tek gerçek güvence yerel çalıştırmadır |
| Durum | Geçersiz (2026-12-14). CI runtime testlerini her platformda `node scripts/test-runtime.mjs` ile çalıştırıyor (`.github/workflows/ci.yml`, macOS, Linux ve Windows işleri). |

---

## 6. Ölçüm araçları

| Araç | Komut | Ölçtüğü |
| --- | --- | --- |
| Uçtan uca ölçüm | `npm run bench` | Açılış işaretleri, `pages` ve `title` senaryoları, olay döngüsü gecikmesi, yazma sayaçları |
| Ana süreç ölçümü | `npm run bench:backend` | Yalnız ana süreç |
| Arayüz ölçümü | `npm run bench:interface` | Pencere arayüzü çizimi |
| Stil karşılaştırması | `node scripts/capture-ui.mjs --out <dir>` ve `--compare` | Görsel gerilemeler |
| Süreç ve bellek | `app.getAppMetrics()` | Süreç sayısı, süreç türü, bellek |
| Taban karşılaştırması | `--module-dir`, `--renderer-dir` | Önceki derlemeye karşı fark |

Sayfa listesi `bench/pages.txt` içindedir. Sonuçlar `bench/results/` içine yazılır.

### Bench düzeltmeleri (2026-12-04)

| Sorun | Etki | Düzeltme |
| --- | --- | --- |
| Her çalıştırma boş profil açar, Widevine CDM'i yoktur | Açılışa her seferinde 3000 ms `WIDEVINE_WAIT_MS` eklenir | CDM ilk tam indirmeden sonra `bench/.cache/WidevineCdm` içine kopyalanır ve her profile geri yüklenir |
| Motor önbelleği `.lists` dosyası olmadan kopyalanır | Uygulama motoru eski sayar ve `pages` sırasında ~210 ms yeniden kurar | Motor ve `.lists` birlikte kopyalanır. Önbellek ikisi de varsa geçerlidir. |
| `startup` ve `title` sekme geri yüklemez | Durum itmesi gerçek kullanımı yansıtmaz | `--tabs` değeri kadar sekme geri yüklenir |
| Durum itmesi yazma satırlarında yok | OPT-04 ölçülemez | `state` satırı eklendi (`window.ts` → `bench.countWrite`) |

Ek araçlar (depo dışında): `node:inspector` profili için `NODE_OPTIONS --require` sarmalayıcısı, `app.getAppMetrics()` süreç dökümü. Sarmalayıcı `process.type !== 'browser'` ise çıkmalıdır, yoksa npm ve preload süreçleri `electron` modülünü bulamaz.

---

## 7. Kısıtlar

1. **Fuse seti sabit.** castLabs EVS yalnız bir fuse setini imzalar. v0.5.14 bu yüzden başarısız oldu. `electronFuses` alanına dokunan her fikir (V8 snapshot dahil) engellidir veya yüksek risklidir.
2. **Widevine sırası.** `widevineReady()` pencerelerden önce çalışır. Açılış sırasını değiştiren her iş DRM'i yeniden doğrulamalıdır.
3. **Tek `webRequest` dinleyicisi.** Electron her olay için tek dinleyici tutar. Yeni ağ mantığı `header-stages.ts` aşaması olarak eklenmelidir.
4. **Sandbox preload'ları tek dosyadır.** Preload'lar ortak parçaya bölünemez.
5. **Testler `dist/` modüllerini import eder.** Ana süreç paketlemesi test düzenini bozar.
6. **Ön yüz platform değeri derleme anında sabitlenir.** Paket hedef işletim sisteminde derlenmelidir (GAP-07).
7. **Test başlatmaları odağı çalar.** Ölçümler için geçici `appData` ile gizli çalıştırma kullanılmalıdır.
8. **Yalnız macOS ve CodeQL zorunlu CI denetimidir.** Windows ve Linux hataları birleştirmeyi engellemez. Bu platformlardaki değişiklikleri ayrıca doğrulayın.

---

## 8. Öncelik sırası

Sıralama ölçütü: sıklık × tahmini etki ÷ risk. Tüm değerler ölçülene kadar geçicidir.

| Sıra | Kimlik | Neden önce |
| --- | --- | --- |
| 1 | OPT-07 | Her ağ isteğinde çalışır. Değişiklik küçük ve yereldir. |
| 2 | OPT-04 | Her durum değişikliğinde tüm durumu serileştirir. Sekme sayısıyla büyür. |
| 3 | OPT-09 | Her katman ve pencere 3 dili ayrıştırır. Etkisi kolay ölçülür. |
| 4 | OPT-02 | Açılışta 285 modül. `enableCompileCache` tek satırlık bir deneme olabilir. |
| 5 | OPT-01, OPT-03 | Açılış süresi. Önce `bench` taban değeri alınmalı. |
| 6 | OPT-16, OPT-15 | Her sayfada çalışır. Profil gerekir. |
| 7 | OPT-12, OPT-13, GAP-01 | Bellek. Windows ve Linux eşitliği. |
| 8 | OPT-05, OPT-08, OPT-17 | Belirli kullanımlarda etkili |
| 9 | OPT-10, OPT-11, OPT-06 | Ölçek ve bakım |
| 10 | OPT-14, OPT-18, OPT-19 | Düşük etki veya altyapı |

Önerilen başlangıç: `npm run bench` ile tüm senaryolar için bir taban değer kaydedin. Sonra listeyi yukarıdan aşağı izleyin.

---

## 9. Sonuç özeti (2026-12-04)

Ölçümler macOS üzerinde, kurulu CDM ve 50 sekmeli profille alındı.

| Kimlik | Durum | Ana sayı |
| --- | --- | --- |
| OPT-07 | Uygulandı | İstek başına sıralama kalktı (5 sayfada ~2.5 ms) |
| OPT-04 | Kısmen uygulandı | `darkApplies` itme başına 0.623 → 0.029 ms (40 seçim) |
| OPT-12 | Uygulandı | Kullanılmayan katman başına ~16 MB süreç 60 sn sonra kapanır |
| OPT-01 | Bench düzeltildi | Kurulu CDM 3 ms'de hazır |
| OPT-02 | Reddedildi | Derleme önbelleği ≤ 7 ms |
| OPT-03 | Reddedildi | Depolar ~37 ms |
| OPT-05 | Reddedildi | 120 mesajda yayın başına 0.53 ms |
| OPT-08 | Reddedildi | Önbellek zaten sınırlı |
| OPT-09 | Reddedildi | Görünüm başına ~0.7 ms |
| OPT-10 | Ertelendi | 200 sekmede 0.7 ms |
| OPT-13, GAP-01 | OPT-22 ile uygulandı | Gerçek Windows ve Linux cihazında izlenmeli |
| OPT-14 | Reddedildi | Alternatif API yok |
| OPT-15 | Reddedildi | Sayfa başına ~0.3 ms |
| OPT-16 | Reddedildi | Sürekli maliyet yok |
| OPT-17 | Reddedildi | Geçmiş yazımı ~3 ms |
| OPT-18 | Reddedildi | Toplam 0.18 sn |
| OPT-20 | Uygulandı | İlk kurulumda ana iş parçacığı bloğu ~550 → ~30 ms |
| OPT-06, OPT-11 | Kapsam dışı | Bakım ve altyapı |
| OPT-19 | Geçersiz | CI runtime testlerini zaten çalıştırıyor |

Açılış zaten kısadır: `window-shown` ≈ 435 ms. En büyük paylar modül yükleme (~58 ms), `YalqenWindow` kurucusu (~54 ms, çoğu yerel kod) ve `startBrowser` (~29 ms) içindedir.

### Uçtan uca A/B

Taban: `origin/main` + yalnız bench ölçüm satırı. Yeni: bu daldaki tüm değişiklikler. Derlemeler her çalıştırmada sırayla değiştirildi (4 tur, `startup` ve `title`, reklam engelleyici açık, 50 sekme).

| Ölçü (medyan) | Taban | Yeni |
| --- | --- | --- |
| `startup` → `windows-opened` | 284.5 ms | 284.5 ms |
| `startup` → `window-shown` | 466.5 ms | 454.5 ms |
| `startup` açılış döngüsü p99 | 139.2 ms | 142.7 ms |
| `title` → `window-shown` | 458.5 ms | 464.0 ms |
| `title` boşta ana süreç CPU (15 sn) | 248.2 ms | 256.5 ms |
| `title` durum serileştirme (15 sn) | 12.9 ms | 12.3 ms |
| Bellek (katman kullanılmadan) | 764 MB | 762.5 MB |

Sonuç: Uçtan uca fark ölçüm gürültüsünün içindedir. Yan yana çiftlerde `title` CPU farkı −45 ms ile +62 ms arasında değişir. Gerileme yok. Kazançlar olay başına 1 ms'nin altındadır ve yalnız mikro ölçümde görünür. OPT-12'nin bellek kazancı yalnız katman kullanıldıktan sonra görünür; bench katman açmaz.

### Ölçüm sırasında görülenler

- **Soğuk ilk açılış.** Yeni derlemenin her turdaki ilk açılışı uzadı (937, 1218 ve 368 ms). Olası neden: yeni derlenmiş yerel modülün (`dist/native/*.node`) ve dosyaların ilk yüklenmesi. 368 ms'lik tur bunu tam açıklamaz. Karşılaştırmadan önce her derlemeyi bir kez açın veya derlemeleri her çalıştırmada sırayla değiştirin.
- **Gösterilmeyen pencere.** Bir turda pencere hiç gösterilmedi (`window-shown` yok). O turda CPU ve döngü değerleri düşük çıkar. Bu turlar karşılaştırmadan çıkarılmalıdır.
- **`pages` kapanışta takılır.** Uygulama `done` yazar, sonra kapanmaz. Bench 5 dk sonra süreci öldürür. Veri geçerlidir, ama her çalıştırma ~4 dk boşa bekler. Olası neden: kapanışta her sekmenin `beforeunload` kontrolü beklenir. Bir sekme 15 sn içinde cevap vermezse kapanış sessizce iptal olur (`tabs/before-unload.ts:28`, `tabs.ts:1012-1021`). `confirmClose` sekmeyi çözen `unfreeze` Promise'ini beklemez (`tabs.ts:1026`, `tab-freezer.ts:58-63`). Bu yüzden donmuş bir sekme kontrol sırasında hâlâ donmuş olabilir. Gerçek kullanımda ⌘Q'nun hiçbir şey yapmaması olarak görünebilir. Doğrulanmadı.

---

## 10. Ek bulgular (2026-12-13)

Ölçümler Linux üzerinde, Xvfb altında, `apps/browser` içindeki Electron ile alındı. Ölçüm betikleri depo dışındadır; yöntemler aşağıda.

#### OPT-21 — Her sayfa yüklemesinde eşzamanlı koyu mod sorusu

| Alan | Değer |
| --- | --- |
| Katman / Platform | L3, L5 / Hepsi |
| Kanıt | `preload/page-preload.ts` → `ipcRenderer.sendSync(BoostChannel.darkStart)`. `window.ts` her sekme görünümüne `darkStart: true` verir, koyu mod hiç kullanılmasa da. |
| Sıklık | Her sekmenin her ana çerçeve yüklemesi |
| Ölçüm | Preload içinde `sendSync` süresi, 40 yükleme: ana süreç boştayken medyan 1.3 ms (p90 3.4 ms). Ana süreç 30 ms'lik dilimlerle meşgulken medyan 11.2 ms (p90 29.1 ms). Sayfa bu süre boyunca ayrıştırmaya başlayamaz. |
| Değişiklik | `darkStart` artık bir işlev: `darkMayApply(settings)` yanlışsa (genel koyu mod kapalı, "her zaman" listesi boş) yeni görünüm bayrağı almaz ve soru hiç sorulmaz. Bu durumda `darkApplies` her adres için zaten yanlıştır. |
| Risk | Koyu mod açıldıktan sonra, açık sekmeler bir sonraki yeni görünüme kadar erken koyu temayı `dom-ready` ile alır (kısa beyaz parlama). |
| Durum | Uygulandı |

#### OPT-22 — Windows ve Linux'ta bellek baskısı okunmuyor (GAP-01)

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2, L6 / Windows, Linux |
| Kanıt | `tabs/memory-saver.ts` → `readMemoryPressure` macOS dışında her zaman `normal` döner. |
| Değişiklik | `os.freemem()` (Linux'ta `MemAvailable`, Windows'ta kullanılabilir fiziksel bellek) ve `os.totalmem()`. Eşikler Chromium'un Windows değerlendiricisinden: toplam bellek ≥ 1.5 GB ise 1000 MB altı uyarı, 400 MB altı kritik; daha küçük makinelerde 500 / 200 MB. Alt süreç yok. |
| Ölçüm | Bu makinede bellek baskısı oluşturulmadı. Eşikler birim testle doğrulandı. Linux'ta `os.freemem()` değerinin `MemAvailable` ile eşleştiği kontrol edildi. |
| Durum | Uygulandı, gerçek Windows ve Linux cihazında izlenmeli |

#### OPT-23 — Kapatma ve çıkışta her sekmeye sırayla sorulması

| Alan | Değer |
| --- | --- |
| Katman / Platform | L2 / Hepsi |
| Kanıt | `tabs.ts` → `confirmClose`: her canlı sekmede `checkBeforeUnload` (iki sayfa gidiş dönüşü). `confirmCloseAll` sekmeleri sırayla bekler. `unfreeze` beklenmeden kontrol başlar. |
| Ölçüm | 30 gerçek sekme, sırayla: 86-175 ms (sekme başına 2.9-5.8 ms). Donmuş sekmelerde bekletilmeyen `unfreeze` bu makinede askıda kalmadı; yarış yeniden üretilemedi. |
| Değişiklik | Son gezintiden beri kullanıcı girdisi almamış sekme (`!tab.interacted`) kapanışı durduramaz (`will-prevent-unload` dinleyicisi), bu yüzden sorulmaz. Donmuş sekmede kontrol `unfreeze` tamamlandıktan sonra başlar. |
| Risk | Dokunulmamış sayfaların `beforeunload` işleyicisi kapanış kontrolünde artık çalışmaz. |
| Durum | Uygulandı |

#### OPT-24 — Sekme listesi her güncellemede tüm satırları ölçüyor

| Alan | Değer |
| --- | --- |
| Katman / Platform | L4 / Hepsi |
| Kanıt | `TabPanel.svelte` → listeli ve sabitlenmiş satırlarda `animate:reorder`. Svelte, animasyonlu anahtarlı listenin dizisi her değiştiğinde, sıra aynı kalsa bile her satırda `getBoundingClientRect` çağırır (güncellemeden önce ve sonra). `section.entries.filter(...)` her durum gönderiminde yeni dizi üretir. |
| Sıklık | Herhangi bir sekmenin başlığı, yükleme durumu veya simgesi değiştiğinde |
| Ölçüm | `scripts/bench-interface.mjs`, `background-title`, medyan. Profilde 200 sekmede oluşturucu süresinin %39'u `getBoundingClientRect` idi. 200 sekme: 2.6 ms → 1.7-2.1 ms. 500 sekme: 6.3-6.5 ms → 4.9-5.2 ms. `download-progress` değişmedi (1.2-1.5 ms). |
| Değişiklik | `createOrderKeeper` (shared/browser-state.ts) sıra aynıyken önceki diziyi geri verir; `{@const}` ve `$derived` aynı diziyi gördüğü için liste yeniden eşleştirilmez. Her satır güncel sekmeyi `tabsById` üzerinden okur. Sıra değişince animasyon eskisi gibi çalışır. |
| Kalan | 500 sekmede kalan sürenin çoğu Svelte'nin her satırı kirli işaretlemesi (`tabsById` tek bir Map), `JSON.parse` ve `reuseBrowserState`. Satır başına ayrı reaktif kaynak daha büyük bir değişiklik ister. |
| Durum | Uygulandı |

#### Süreç başına bellek (açılış, 50 sekme, 1 canlı, reklam engelleyici açık)

`bench-driver.ts` artık her süreci içindeki sayfalarla kaydeder. Toplam 786 MB:

| Süreç | MB |
| --- | --- |
| Tarayıcı (ana) | 201 |
| GPU | 145 |
| Arayüz (`interface/index.html`) | 120 |
| Etkin sekme | 90 |
| Komut çubuğu ön ısıtması (`command.html`) | 88 |
| Ağ hizmeti | 81 |
| Yedek oluşturucu (sayfasız, `SpareRendererForSitePerProcess`) | 61 |

Komut çubuğu ve yedek oluşturucu, kullanılmadan önce toplamın ~%19'unu (~150 MB) tutar. İkisi de bilinçli hız tercihleri (anında açılan komut çubuğu, daha hızlı yeni sayfa) olduğu için değiştirilmedi.

Ana süreç boştayken 4 saniyelik CPU profili neredeyse tamamen boştu; boşta CPU bulgusu yok. Arayüzün ilk yüklediği JavaScript ~460 KB (app 358 KB, index 92 KB); ajan paneli ve terminal ayrı ve geç yükleniyor.

#### OPT-02 (yeniden) — Ana süreç derleme önbelleği

| Alan | Değer |
| --- | --- |
| Kanıt | Açılış profilinde ana süreç ~630 ms meşgul; bunun ~217 ms'i modül yükleme, ~87 ms'i derleme (`wrapSafe`). |
| Ölçüm | 6 çift dönüşümlü açılış, `modules-loaded` medyanı ~220 ms → ~192 ms (-%13), `app-ready` ~271 ms → ~252 ms. 4 Aralık'ta hızlı bir Mac'te kazanç ~7 ms ölçülmüştü; yavaş disk ve işlemcide kazanç büyüyor. |
| Değişiklik | `app/compile-cache.ts`, `main.ts`'in ilk importu: `module.enableCompileCache(<userData>/Compile Cache)`, 10 sn sonra `flushCompileCache` (bu zamanlı yazmayı OPT-45 kaldırdı). Paylaşılan geçici klasör kullanılmadı: Linux'ta başka kullanıcının oluşturduğu `/tmp/node-compile-cache` önbelleği sessizce kapatıyordu. |
| Risk | Önbellek açılamazsa kendini kapatır. Paketlenmiş (asar) uygulamada ayrıca doğrulanmalı. |
| Durum | Uygulandı |

#### OPT-25 — Arayüz sayfaları V8 kod önbelleğini kullanmıyor

| Alan | Değer |
| --- | --- |
| Kanıt | `pages/internal-pages.ts`: `yalqen:` şeması `codeCache` ayrıcalığı olmadan kayıtlı. Arayüz ilk açılışta ~460 KB JavaScript derler (app 358 KB, index 92 KB). |
| Ölçüm | Aynı profille ardışık açılışlar, arayüzün `domContentLoaded` değeri (yeni bench alanı `ui`): ısınmış medyan ~202 ms → ~172-175 ms (-%13). İlk boyama (Xvfb) belirgin değişmedi. Önbellekte 10 betik (~1.1 MB) oluştu, öncesinde 2. |
| Değişiklik | `codeCache: true` (yalnız `standard` şemada çalışır, `yalqen:` standart). Arayüz, komut çubuğu, ayarlar ve yeni sekme sayfası yararlanır. |
| Risk | Chromium betik içeriği değişince önbelleği geçersiz sayar; güncelleme sonrası ilk açılış eskisi kadar sürer. |
| Durum | Uygulandı |

#### OPT-26 — Durum gönderimi varsayılan değerleri de taşıyor

| Alan | Değer |
| --- | --- |
| Kanıt | 200 gerçek sekmeli bir durum 161 KB; sekme başına 833 bayt, bunun ~%70'i varsayılan değerler (`overrides` 162 bayt, `translation` 53 bayt, `null`/`false` alanlar). Başlık değişen her sekmede tamamı gönderilir. |
| Deneme | Varsayılanları göndermeyip arayüzde geri koymak: 161 KB → 39 KB (-%76). Node'da ayrıştırma 0.34 → 0.11 ms, ana süreçte dizgiye çevirme 0.39 → 0.33 ms. `bench-interface` 300 sekme, 5 dönüşümlü çalıştırma: oluşturucu medyanı aynı (~3.0 ms), gidiş dönüş ~3.8 → ~3.7 ms. |
| Sonuç | Bayt azaldı ama ölçülebilir hız kazancı yok; yeni bir protokol katmanına değmez. |
| Durum | Reddedildi (ölçüldü) |

#### Boşta CPU

Uygulama normal açılıp 30 sn beklendi, sonra 30 sn boyunca tüm süreçlerin CPU süresi okundu: toplam ~430 ms (tek çekirdeğin ~%1.4'ü; GPU 190 ms, tarayıcı 110 ms, oluşturucular 0-70 ms). Ana sürecin JS profili boş, açık sayfalarda (`newtab`, arayüz, komut çubuğu) çalışan animasyon yok. Kalan pay Chromium'un kendi işi (bu makinede yazılımla çizim). Yalqen kodundan gelen bir boşta CPU bulgusu yok.

#### Çok sekmede bellek: ürün seçenekleri

Arka plandaki sekme 10 sn boşta kalınca dondurulur (CPU durur, bellek kalır), 30 dk sonra bellekten atılır. Bu makinede basit bir sayfanın süreci ~90 MB; gerçek sitelerde genelde daha fazla. Karar gerektirenler:

1. **Sabitlenmiş sekmeler** hiç dondurulmaz ve atılmaz. Seçenekler: (a) olduğu gibi kalsın; (b) yalnız bellek baskısında atılsın; (c) normal sekmeler gibi dondurulsun ve atılsın. (b) seçildi ve uygulandı (OPT-27).
2. **Atma süresi** varsayılan 30 dk (ayarlardan değişir). 10-15 dk, çok sekme açanlarda belleği daha erken boşaltır; geri dönülen sekme yeniden yüklenir.
3. **Komut çubuğu ön ısıtması** (~88 MB) ve **yedek oluşturucu** (~61 MB): kapatmak ~150 MB kazandırır, ama komut çubuğu ilk açılışta ve yeni sayfalar biraz daha yavaş açılır. Seçenek: yalnız toplam belleği 8 GB'ın altındaki makinelerde kapatmak.

#### OPT-27: Sabitlenmiş sekmeler bellek azalınca en son boşaltılır; "arka planda çalışsın" siteleri

- **Ne değişti:** Sabitlenmiş sekmeler yine dondurulmaz ve 30 dk zamanlayıcısıyla atılmaz. Bellek baskısında (`pressureVictim`) artık atılabilirler, ama yalnızca boşaltılacak başka sabitlenmemiş sekme kalmadığında; aralarında en uzun süredir bakılmayan önce gider. Firefox'un sekme boşaltıcısı da sabitlenmişleri en sona bırakır.
- **Uyanık tutulan siteler:** Ayarlarda `keepAwakeSites` listesi. Listedeki bir sitenin (aynı kayıtlı alan adı, ör. `mail.example.com` ve `example.com`) sekmeleri hiç dondurulmaz, ne zamanlayıcıyla ne bellek baskısında atılır. Adres çubuğundaki site menüsünden "Bu site arka planda çalışmaya devam etsin" ile açılıp kapanır; Ayarlar > Siteler'de görünür ve kapatılabilir. Liste değişince açık pencerelerde hemen uygulanır. Gizli ve geliştirici pencerelerinde menüde yoktur.
- **Bedel:** Bellek azaldığında sabitlenmiş bir sekme boşaltılırsa, tıklanınca yeniden yüklenir ve o sırada bildirim alamaz. Bunu istemeyen siteyi listeye ekler.
- **Testler:** `memory-saver.test.mjs` (sıra ve liste), `keep-awake.test.mjs` (site eşleşmesi), `tab-freezer.test.mjs`, `site-info.test.mjs`, gerçek Chromium sekmeleriyle `test/runtime/tabs/keep-awake.mjs`.

#### CI: `page-files.mjs` takılması

Linux CI'da `page-files.mjs` iki kez 30 sn sınırına takıldı. Yükte 8 kopya paralel çalıştırınca her turda 1-2'si takıldı. Takılan adım `await server.close()`: Node, Chromium'un açık tuttuğu boştaki bağlantı kapanana kadar bekliyordu. Test artık sunucuyu kapatırken bağlantıları da kapatıyor (`closeAllConnections`); aynı yükte 40 çalıştırmada hiç takılmadı.

#### OPT-28: Arayüz durumu alan alan ve sekme sekme işaretlenir

| Alan | Değer |
| --- | --- |
| Kanıt | `bench-interface` 500 sekme: indirme ilerlemesi gibi sekmelerle ilgisiz bir değişiklik bile ~4.8 ms sürüyordu, bir sekmenin başlığı ~5.6 ms. Profilde zamanın çoğu Svelte'in `Batch.mark` adımı: tüm durum tek sinyaldi (`browser`) ve Svelte bir sinyal değişince altındaki her türevi ve etkiyi, sonucu aynı çıkacak olsalar bile, dolaşıyor (`batch.js`, `mark`; ~100 000 bağımlılığa kadar tekrar ziyaretleri ayıklamıyor). Her satır `tabsById` üzerinden okuduğu için her itme 500 satırın bağımlılıklarını yürüyordu. |
| Değişiklik | `chrome/browser-fields.svelte.ts`: durumun her üst düzey alanı ayrı bir `$state.raw`; `reuseBrowserState` değişmeyen parçaları koruduğu için yalnızca değişen alanın sinyali tetiklenir. Sekmeler için de sekme başına bir sinyal; `TabPanel` satırları sekmesini `tabOf(id)` ile okur, `tabsById` haritasını değil. App'teki `$derived(browser.x)` satırları `fields.get('x')` okur. |
| Ölçüm | 500 sekme: başlık 5.6 → 1.9 ms, indirme 4.8 → 1.1-1.5 ms. 50 sekme: başlık 0.8 → 0.4 ms, indirme 0.6 → 0.2-0.3 ms. Kalan pay neredeyse tümüyle `JSON.parse` ve `reuseBrowserState` (500 sekmede ~1.5 ms). Açılış (500 sekme, pencerenin görünmesi) değişmedi: ~425-430 ms. |
| Doğrulama | Benchmark son sekmenin başlığının ekranda değiştiğini doğrular. 1319 birim testi ve sekme, sabitleme, seçim, bölme testleri dahil çalışma zamanı testleri geçti (yalnız anahtarlık isteyen 3 test bu makinede önceden de başarısız). |
| Durum | Uygulandı |

#### OPT-29: Arayüz sayfalarında yalnız gösterilen dili yüklemek

| Alan | Değer |
| --- | --- |
| Deneme | `en` sabit kaldı, `tr`/`zh` sayfanın diline göre dinamik içe aktarıldı (`locale.ts` içinde üst düzey `await`). Sayfa başına yüklenen kod ~194 KB azaldı (ör. ana pencere 466 → 272 KB). |
| Ölçüm | Açılış, 6'şar çalıştırma, 50 sekme. İngilizce: arayüzün yüklenmesi 169 → 153 ms, pencerenin görünmesi aynı (402 → 406 ms). Türkçe: arayüz 164 → 130 ms ama pencere 396 → 408 ms; dil dosyası ancak ana modül grafiği yüklenince istenebildiği için ilk çizimin önüne bir istek daha giriyor. Süreç belleğinde fark görülmedi (Node'da dil başına ~0.7 MB yığın). |
| Sonuç | Türkçe kullanıcı için kazanç yok, hafif kayıp var. Kod önbelleği (OPT-25) sıcakken iki fazla dilin derleme bedeli zaten düşük. |
| Durum | Reddedildi (ölçüldü) |

#### OPT-30: Uzun sekme listesi kademeli çizilir

| Alan | Değer |
| --- | --- |
| Kanıt | 500 sekmeyle açılışta arayüzün ilk çizimi 250-430 ms; bunun ~220 ms'si 500 satırın Svelte ile kurulması (her satırda iki `IconButton`, favicon, seçim düğmesi). |
| Değişiklik | `TabPanel`: pencere çok sekmeyle açılınca yalnız ekrana sığan satırlar (+10) ve etkin sekme ilk karede çizilir. Kalanlar her karede 50'şer eklenir (pencere kare çizmiyorsa 100 ms'lik zamanlayıcıyla). Çizilmeyen satırların `<li>` öğesi 36 px yüksekliğiyle yerinde durur, liste kaymaz; sürükleme ve kaydırma aynı kalır. Az sekmede (ekrana sığanlar) hiçbir şey değişmez. |
| Ölçüm | Açılış, 500 sekme, 8'er çalıştırma: arayüzün yüklenmesinden pencerenin görünmesine 346 ms (252-432) → 259 ms (257-260); pencerelerin açılmasından görünmesine 554 → 444 ms medyan. Kararlı durumdaki güncelleme maliyeti değişmedi (`bench-interface` satırlar tamamlanınca ölçer). |
| Durum | Uygulandı (Samed'in seçimi) |

#### OPT-31: Yedek oluşturucu bellek azalınca kapanır

| Alan | Değer |
| --- | --- |
| Değişiklik | Chromium'un `KillSpareRenderOnMemoryPressure` özelliği açıldı: bellek uyarısı gelince bekleyen yedek oluşturucu (~60 MB) kapanır; Chromium bellek düşükken zaten yenisini açmaz. macOS ve Windows'ta uyarıyı Chromium kendisi üretir. Linux'ta Chromium belleği izlemediği için Yalqen 15 sn'de bir kullanılabilir belleği okur ve her daralmada (`normal`→`uyarı`→`kritik`) arayüz sayfası üzerinden `Memory.simulatePressureNotification` gönderir (`app/memory-pressure-relay.ts`). Komut çubuğu ön ısıtması değişmedi. |
| Doğrulama | Gerçek Chromium ile `test/runtime/app/spare-renderer.mjs`: sayfa + yedek = 2 oluşturucu, uyarıdan sonra 1. Özellik kapalıyken yedek kalıyor. Birim testi uyarının yalnız daralmada ve bir kez gittiğini sınar. |
| Bedel | Bellek azken açılan yeni sayfa yedek süreç olmadan, biraz daha geç açılır. Linux'ta uyarı tüm süreçlere gider, onlar da önbelleklerini boşaltır (macOS ve Windows'ta Chromium zaten böyle yapıyor). |
| Durum | Uygulandı (Samed'in seçimi) |

#### OPT-32: Pencere ilk kare çizilince gösterilir

| Alan | Değer |
| --- | --- |
| Kanıt | Pencere gizli açılır ve `revealWhenPainted` arayüzün `paint` kaydını bekler. Gizli pencerede bu kayıt gösterilmeden gelmez, bu yüzden pencere çoğu zaman 200 ms'lik süre dolunca açılıyordu. İzleme: arayüz ilk kareyi kurulumdan ~10 ms sonra çiziyor, `firstPaint` ise ~110 ms sonra geliyor. |
| Değişiklik | Bekleme, `paint` kaydı ve 200 ms'ye ek olarak ikinci `requestAnimationFrame` geri çağrısıyla da biter. İkinci geri çağrı geldiğinde ilk kare çizilmiş olur. Kare gelmeyen platformda davranış eskisi gibi kalır. |
| Ölçüm | 50 sekme, 6 açılış: `ui-loaded → window-shown` 236 → 62 ms, `windows-opened → window-shown` 407 → 226 ms. 500 sekme (OPT-30 ile birlikte, eski main'e göre): 396 → 111 ms ve 604 → 300 ms. Gösterimden sonra ekran görüntüleri: iki sürümde de ilk görüntü boş, 30-60 ms içinde arayüz tam. Yeni pencere (Ctrl+N) de aynı yoldan açılır. |
| Durum | Uygulandı |

#### Sekme başına bellek (sayfa preload'u)

Boş Electron sekmesi ~84 MB, boş bir preload ile ~86-87 MB, Yalqen'in sayfa preload'u ile ~89-90 MB (JS yığını 0,42 → 0,64 → 1,04 MB). Koyu mod dünyasının erken açılması yalnız ~0,17 MB yığın tutuyor. Preload'u tembel yüklemek sekme başına en çok ~2-3 MB kazandırır; ölçüm gürültüsü ±1 MB. Değiştirilmedi.

#### Gerçek bellek: paylaşılan sayfalar düşülünce

Şimdiye kadarki tablolar çalışma kümesini (RSS) topluyordu; her süreç Chromium ve Electron kodunu ayrı ayrı saydığı için toplam şişiyor. Linux'ta `/proc/<pid>/smaps_rollup` ile paylaşılan sayfalar süreçlere bölününce (PSS), 10 sekmeyle açılışta (yalnız etkin sekme yüklü, reklam engelleyici kapalı):

| Süreç | RSS (MB) | PSS (MB) | Yalnız kendine ait (MB) |
|---|---|---|---|
| Ana süreç | 189 | 120 | 102 |
| GPU (Xvfb, yazılım çizimi) | 140 | 92 | 72 |
| Arayüz | 111 | 43 | 23 |
| Yerel sayfa | 87 | 26 | 11 |
| Komut çubuğu ön ısıtması | 86 | 26 | 11 |
| Ağ hizmeti | 79 | 27 | 15 |
| Yedek oluşturucu | 61 | 15 | 6 |
| Toplam | ~753 | ~349 | ~240 |

Ana sürecin JS yığını yalnız 17-28 MB. Komut çubuğu ön ısıtması ile yedek oluşturucunun gerçek maliyeti ~150 MB değil, ~40 MB (PSS). Bir web sitesinin sekmesi ise sitenin kendi yığını, DOM'u ve resimleriyle büyür; çok sekmede belleği belirleyen sitelerdir. Bu ortamdan gerçek sitelere çıkılamadığı için onlar ölçülemedi.

Denenip alınmayanlar (yerel, çok çöp üreten bir sayfa; çöp toplandıktan sonraki kalıcı bellek):
- `--js-flags=--optimize-for-size` ve `--enable-low-end-device-mode`: sayfa yüklenirken tepe bellek 258 → 105-135 MB, ama çöp toplandıktan sonra fark yok (~80 MB) ve yükleme ~%30 yavaş.
- `--disable-site-isolation-trials`: her biri 5 farklı siteden iframe içeren 3 sekmede oluşturucu süreçleri 8 → 3, toplam PSS 421 → 362 MB. Siteler birbirinin belleğini okuyamasın diye konan korumayı kaldırdığı için ürün ve güvenlik kararı.

#### OPT-33: Dondurulan sekmenin çöpü hemen toplanır

| Alan | İçerik |
|---|---|
| Kanıt | Arka plandaki sekme 10 sn sonra `Page.setWebLifecycleState` ile dondurulur. Gizli bir sayfada V8 çöpü kendiliğinden ~20-30 sn sonra toplar; donmuş sayfada da sonunda topluyor, ama o zamana kadar çöp bellekte kalıyor. |
| Değişiklik | Dondurma bittikten sonra aynı hata ayıklama oturumundan `HeapProfiler.collectGarbage` gönderilir, sonra oturum bırakılır. Sekme bu arada geri açıldıysa gönderilmez. |
| Ölçüm | Çok çöp üreten 8 yerel sayfa, toplam PSS: 15. sn'de 1859 → 1021 MB, 20. sn'de 1726 → 1020 MB; 30. sn'den sonra ikisi de ~870 MB. Tek sayfada 261 → 79 MB, eskiden ~30. sn'de, şimdi dondurulduğu anda. Kalıcı bellek değişmez; değişen, çöpün ~15-20 sn erken bırakılması. |
| Test | `test/runtime/tabs/freeze-garbage.mjs`: değişiklik olmadan düşer (27 MB → 27 MB), değişiklikle geçer (27 MB → 1 MB). |

#### Ele alınmayanlar

- **Komut çubuğu ön ısıtması** (~88-93 MB, OPT-12) değişmedi; yedek oluşturucu için OPT-31. OPT-20 sonradan uygulandı.

---

## 11. Ek bulgular (2026-12-14)

Ölçümler Linux üzerinde, Xvfb altında alındı. Bu ortamda Google'ın güncelleme sunucularına çıkılamadığı için Widevine indirilemedi; açılış ölçümlerinde Widevine beklemesi yerel bir yamayla atlandı (depoya girmedi).

#### OPT-34: Eklenti geçmiş karşılaştırması yalnız dinleyen eklenti varken çalışır

| Alan | Değer |
| --- | --- |
| Kanıt | `extensions/extension-library.ts` → `historyChanges`: her ziyaret, başlık ve simge değişikliğinde tüm geçmiş (en çok 5000 ziyaret) Chrome `history` olayları için karşılaştırılıyordu; geçmiş izni olan eklenti olmasa da. |
| Sıklık | Sayfa yüklemesi başına 3 geçmiş değişikliği (ziyaret, başlık, simge) |
| Değişiklik | Taban artık geçmiş listesinin kendisi; karşılaştırma yalnız `wants('history')` doğruyken yapılır. Kaydın kimliği ve adresi değişmediği için tutulan liste geçerli taban olarak kalır. |
| Ölçüm | 5000 ziyaretli profil, 20 sayfa yüklemesi: sayfa başına ana süreç işi 3.3 → 0.1 ms. Açılışta ilk karşılaştırma (~10 ms) kalktı. Dinleyen eklentiyle maliyet aynı (~1.7 ms). |
| Durum | Uygulandı |

#### OPT-35: Widevine indirilemezse her açılış bekler

| Alan | Değer |
| --- | --- |
| Kanıt | `app/widevine.ts` → `widevineReady`: CDM kurulu değilse pencereler `components.whenReady()` sonucunu en çok 3 sn bekler. İndirme başarısız olursa (Google sunucularını engelleyen ağ, çevrimdışı) bu her açılışta tekrarlanır. |
| Ölçüm | Bu makinede `app-ready → stores-loaded` 1.2 sn (CDM kuruluyken ~30 ms). |
| Seçenek | Önceki açılışta indirme başarısız olduysa beklememek; indirme arka planda sürer, DRM'li sayfa CDM gelince yenilenir. |
| Durum | Uygulandı: boşa beklenen açılış `widevine-missing` işareti bırakır, sonrakiler beklemez. Asılı bağlantıda macOS'ta ilk açılış 3110 ms, ikinci 60 ms. |

#### Doğrulananlar

- **Paketli uygulamada açılış.** `electron-builder --linux dir`, aynı profille 6 sıcak açılış: pencerenin görünmesi 326-375 ms (geliştirme derlemesinde 366-414 ms). İlk açılış 598 ms. Modül yükleme asar içinden daha hızlı (paketli ~125 ms, geliştirme ~158 ms).
- **Derleme önbelleği asar içinde çalışıyor (OPT-02).** Paketli uygulamanın ilk açılışında `modules-loaded` 280 ms, sonrakilerde ~125 ms; `Compile Cache` klasörü doluyor.
- **Sekme aç-kapa sızıntısı yok.** 6 tur × 25 sekme açılıp kapatıldı: ana süreç JS yığını 10.1 → 11.2 MB (geçmiş büyümesi kadar), webContents sayısı her turda başa döndü.
- **Başlık değiştiren sayfa.** Her saniye başlık değiştiren sayfada ana sürecin JS işi değişiklik başına ~2.5 ms; kalan işlemci Chromium'un kendi işi.
- **Bench her çalıştırmada boş profil açar.** Derleme önbelleği ve kod önbelleği her turda soğuktur; bench sayıları ilk açılışa yakındır, sıcak açılış ~100 ms daha kısadır.

#### Ele alınmayanlar

- **Açılışta yüklenen eklenti ve ajan modülleri** (75 modül, ~600 KB): derleme önbelleğiyle toplam ~25 ms; IPC kayıtları açılışta gerektiği için tembel yüklemeye değmez.
- **Üçüncü taraf çerez engeli** her istekte iki ek dinleyici çalıştırır (`onCompleted`, `onErrorOccurred`), ama varsayılan olarak kapalı.

## 12. Reklam engelleyici (2026-12-14)

Ölçümler gerçek filtre listeleriyle kurulan motorla alındı (122.964 kural, 4.8 MB önbellek). AdGuard ve Ghostery sunucularına bu ortamdan çıkılamadığı için listeler GitHub kopyalarından indirildi; Türkçe liste yerine AdGuard'ın aynı listesinin depo kopyası kullanıldı.

#### Motorun kendi maliyeti

| Ölçüm | Değer |
| --- | --- |
| Açılışta önbellekten yükleme | ~9.5 ms, JS yığınına +0.4 MB (motor ~5 MB arabellek) |
| İstek başına eşleşme | ~7 µs |
| Sayfa başına görünüm kuralları | ilk çağrı 0.1-4.4 ms, sonrakiler 0.05-0.35 ms; genel gizleme CSS'i ~10-11 KB |
| YouTube | çerçeve başına 29 betik, toplam 240 KB |
| 300 istekli sayfa, engelleyici açık ve kapalı | ana süreç işlemcisi ve yükleme süresi aynı (fark ölçüm gürültüsünün altında) |

Engelleyicinin kendisi ucuz. Asıl maliyet, `webRequest` dinleyicilerinin her isteği ana süreçten geçirmesi: 300 istekli sayfada tüm dinleyiciler kaldırılınca ana süreç işlemcisi ~200 → ~80 ms, yükleme ~%28 kısalıyor. `onBeforeRequest` tehdit listesi, reklam engelleme ve eklenti kuralları için gerekli; başlık dinleyicileri ise çoğu zaman boş çalışıyordu.

#### OPT-36: İstek başlığı dinleyicisi yalnız gerekince kurulur

| Alan | Değer |
| --- | --- |
| Kanıt | `privacy/header-stages.ts` her aşama değişikliğinde iki başlık dinleyicisini de kuruyordu. Varsayılan ayarlarda istek başlığı aşaması yalnız eklenti kuralları içindi ve kural yokken boş dönüyordu; yani her istek boşuna ana sürece uğruyordu. |
| Değişiklik | Bir olayın aşaması yoksa dinleyicisi kaldırılır. Eklenti başlık aşamaları (`extensions/net-request.ts`) yalnız kuralı olan bir eklenti varken kurulur. Üçüncü taraf çerez engeli açılınca ya da kurallı eklenti yüklenince dinleyici geri gelir. |
| Ölçüm | 900 istekli sayfa, aynı oturumda dönüşümlü 30 yükleme (iki tur): ana süreç işlemcisi 539 → 530 ms ve 600 → 576 ms (~%2-4), yükleme 728 → 703 ms ve 815 → 785 ms (~%3-4). |
| Durum | Uygulandı |

#### Denenip bırakılanlar

- **Yanıt başlığı dinleyicisini yalnız belgelere daraltmak.** Ölçümde işlemciyi %13-15 azaltıyordu, ama DRM aşaması servis çalışanının getirdiği belgeleri `other` türünde de görmeli ve Electron'un süzgeci `other` türünü kabul etmiyor (`Invalid type other`). Süzgeç bu belgeleri kaçırırdı.
- **Yanıt aşamalarını eşzamanlı çalıştırmak.** JS tarafı yanıt başına 0.5 → 0.1 µs; 900 istekte 0.4 ms. Karmaşıklığa değmez.
- **YouTube betiklerini tek çağrıda birleştirmek.** Ghostery'nin kendi kodunu yeniden yazmayı gerektirir; kazanç sayfa başına birkaç ms ile sınırlı.
- **Görünüm kuralı gözlemcisi.** Ghostery değişiklikleri zaten topluyor ve bilinen sınıf ve kimlikleri tekrar sormuyor.

### 2026-12-16: Geçmiş SQLite'a taşındı

#### OPT-37: 5.000 ziyaret sınırı kalktı, adres çubuğu hızı korundu

| Alan | Değer |
| --- | --- |
| Kanıt | `library/history.ts` 5.000 ziyaretten eskisini siliyordu. Her değişiklikten sonra da bütün öneri dizini yeniden kuruluyordu. |
| Değişiklik | Geçmiş `history.db` dosyasında (`node:sqlite`) durur. Çağıran yerler yalnız gereken satırları ister. Adres çubuğu en yeni 20.000 sayfayı bellekte tutar ve bir ziyaret yalnız kendi sayfasını günceller. |
| Ölçüm | `scripts/bench-backend.mjs --omnibox`, Electron'un Node'u ile, tuş başına p95. 5.000 ziyaret: 0,18 → 0,18 ms. 50.000: 1,4 ms. 500.000: 1,5 ms. Eski dizin sınırsız olsaydı sırasıyla 1,3 ve 16,5 ms olurdu. 2 ms eşiği aşılmadığı için worker eklenmedi. |
| Yavaş yollar | 50.000 ziyarette bütün geçmişi silme yaklaşık 110 ms. Eski dosyanın tek seferlik taşınması 5.000 ziyarette 34 ms. |
| Durum | Uygulandı |

#### OPT-38: Geçmişte arama, silme ve simge sorguları yalnız gereken satırları okur

| Alan | Değer |
| --- | --- |
| Kanıt | `library/history.ts` eşleşmeyen aramada ve eklenti aramasında bütün ziyaretleri sayfalarıyla birleştiriyordu. Tek kayıt silinince adres çubuğu dizini baştan kuruluyordu. |
| Değişiklik | Arama önce ziyaretleri seçer, sonra sayfalarını okur. Eklenti araması ziyaret yerine sayfa tablosunu kullanır. Silme, dizinde yalnız dokunduğu sayfaları günceller. Dosya biçimi değişmedi. |
| Ölçüm | 50.000 ziyaret, ortanca. Silme ve ardından dizin: 36 → 0,3 ms. Eşleşmeyen arama: 15,5 → 2,5 ms. Eklenti araması: 26 → 0,1 ms. Site simgeleri: 11 → 1,8 ms. |
| Bedel | Çok sonuçlu arama 1 → 4 ms. Dizin 20.000 sayfayla doluysa silme onu yine baştan kurar. |
| Durum | Uygulandı |

## 13. Dosya dosya temizlik (2026-12-22)

`src`, `native` ve `scripts` klasörlerindeki dosyalar tek tek okundu. Testler tekrar, ölü alan ve kullanılmayan yardımcı taramasından geçti; taramanın bulduğu dosyalar okundu. Taban: `origin/main` @ `be9c93fe` (v0.5.31).

#### OPT-39: Eklenti istek kuralları her istekte baştan taranmaz

| Alan | Değer |
| --- | --- |
| Kanıt | `extensions/net-request-rules.ts` adresi her kural kümesi için yeniden parçalıyordu. İstek, yanıt ve başlık kurallarını birlikte tarıyor, alan adı listelerini tek tek karşılaştırıyordu. |
| Değişiklik | İstek bir kez parçalanır. Kurallar üç gruba ayrılır (istek, yanıt, başlık) ve o aşamada kuralı olmayan küme atlanır. Alan adı listeleri `Set` oldu; istek alan adı olan kural yalnız o adlarda aday olur. |
| Ölçüm | 2 eklenti, 16 kural kümesi × 2.500 kural: istek başına ana süreç işi ortanca 237 → 14 µs, 300 istekte 71 → 4 ms. |
| Doğrulama | Rastgele kural ve isteklerle eski ve yeni eşleştirici karşılaştırıldı: 2 milyondan çok istekte karar ve başlık farkı 0. |
| Durum | Uygulandı |

#### OPT-40: Sık çalışan küçük yollar

| Yol | Koşul | Önce | Sonra |
| --- | --- | --- | --- |
| Her durum gönderiminde arka plan sohbetleri (`agent-project.ts`) | 3 sohbet × 120 mesaj | 520 µs | 0,5 µs |
| Eklentiler için yer imi ağacı (`extension-library.ts`) | 5.000 yer imi | 9,4 ms | 0,5 ms |
| Yer imi panosunun ağacı (`shared/bookmarks-panel.ts`) | 5.000 yer imi | 4,6 ms | 0,1 ms |
| Yer imlerini açık sekmelerle eşleme, her sekme değişikliğinde | 200 yer imi × 60 sekme | 3,8 ms | 0,1 ms |
| Canlı klasör akışını okuma (`shared/live-folders.ts`) | 1,8 MB | 18,8 ms | 0,2 ms |
| Sohbet anlık görüntüsünü karşılaştırma (`shared/chat-snapshot.ts`) | 200 mesaj | 0,51 ms | 0,09 ms |
| Yerel sayfada metin kodlaması denetimi (`pages/local-pages.ts`) | 21,6 MB dosya | 32 ms | 1,6 ms |

Çıktılar eski derlemeyle aynı. Ayrıca klasör eşitleme bu cihazın kendi dosyasını artık 30 saniyede bir okumaz. Ajanın her okuması da kimsenin kullanmadığı bir durum gönderimi başlatmaz.

#### Düzeltilen hatalar

- **Profil kilidi çıkışta bırakılmıyordu.** `ProfileController.stop()` kaydı silmiyordu. Süreç numarası sonradan başka bir programa geçerse kapalı profil "çalışıyor" görünebilir ve silinemezdi. `test/main/app/profiles.test.mjs` bunu sınar.
- **Gizlenen doldurma düğmesi kaydırınca geri geliyordu.** Alan odağı kaybettikten sonra kaydırma artık düğmeyi göstermez.
- **Cihaz etiketi her dilde `%62` yazıyordu.** Yüzde artık arayüz diline göre yazılır.
- **Eklenti menüsü her dilde Türkçe sıralanıyordu.** Artık sistem diline göre sıralanır.
- **Araç çubuğunda yenile düğmesi klavye odağını kaybediyordu.** Yenile ve durdur iki ayrı düğmeydi; yükleme başlayınca veya bitince odaktaki düğme siliniyordu. Artık aynı düğme kalır. Bölünmüş görünüm de bu düğmeyi kullanır ve ipucunda kısayolu gösterir.

#### Kaldırılan ölü kod

0.5.0 arayüz yenilemesinden beri ulaşılamayan parçalar: eklenti araç çubuğu düğmeleri (ana süreç hep boş liste gönderiyordu), kitaplık ve geliştirici menüleri, engellenen açılır pencere kaydı, kullanılmayan yenilik çizimleri ve dört dilde 41 çeviri anahtarı. Yalnız testlerin çağırdığı üyeler de gitti. Preload paketi 131 → 126 KB, `app` 486 → 477 KB, `settings` 127 → 121 KB, `index` 101 → 96 KB oldu.

On bir çalışma zamanı testi pencere durumunun tamamını elle kopyalıyordu. Hepsi `test/helpers/interface-harness.mjs` yardımcısına geçti (`openTabs`). Eski ve yeni testler, bilerek bozulmuş üç derlemedeki 33 durumun tümünde aynı sonucu ve aynı hata metnini verdi.

#### Test çalıştırma

- **Birim testleri 6,4 sn yerine 4,4 sn sürer.** Bir indirme testi ad sorusunu yanıtsız bırakıyor ve bütün koşuyu 5 saniye bekletiyordu.
- **Testler geçici klasör bırakmaz.** Birim koşusu 51, çalışma zamanı koşusu yaklaşık 70 klasör bırakıyordu. Depoların gecikmeli kaydı ve kapanan Chromium, silinen klasörü yeniden oluşturuyordu. Artık birim testleri `test/helpers/temp-folder.mjs` kullanır; `scripts/test-runtime.mjs` her teste kendi geçici klasörünü verir ve süreç kapanınca siler.

#### Arayüzün değişmediğinin kanıtı

Eski ve yeni derleme 63 ekran durumunda, açık ve koyu temada, üzerine gelme, basma ve odak hâlleriyle karşılaştırıldı (315 resim). Tek gerçek fark, düzeltilen cihaz etiketidir. Bir yenilik çiziminde iki çizginin sırası değiştiği için en çok 16 piksel farklıdır. Diğer farklar en çok 62 piksel ve 2 renk birimidir. Bölünmüş görünümün yenile düğmesi ipucunda artık kısayolu da gösterir.

#### Bilerek bırakılanlar

- **Tam ekran menü çubuğu yoklaması** (`menu-bar-watch.ts`): çağrı başına 1,9 µs.
- **Katman görünümlerinin yaşam döngüsü** (komut çubuğu, bulma, ipucu, önizleme): benzer görünür, ama her birinin kapanma ve odak kuralı farklıdır.
- **İç sayfaların ortak CSS'i** (`public/*.html`): sayfalar tek dosya olarak sunulur; birleştirme sunum yolunu değiştirir.
- **`tab-drag.svelte.ts`**: davranışı yalnız gerçek fareyle doğrulanabilir.
- **`await` sonrası `destroyed` denetimleri ve disk, IPC, eklenti ve sayfa verisi doğrulamaları**: linter gereksiz sayar, ama yarış ve bozuk veriye karşı gereklidir.

## 14. Bugünün araçlarıyla yeniden bakış (2026-12-24)

Soru: Proje bugün baştan yazılsaydı ne farklı olurdu? Büyük fikirler önce ölçüldü. Taban: `origin/main` @ `425f6913` (v0.5.32).

Sonuç: çalışma hızında ölçülebilir bir kazanç kalmamış. Kazanç kodun yapısında ve geliştirme komutlarının süresinde.

#### Uzun dosyalar modüllere ayrıldı

| Dosya | Önce (satır) | Sonra | Ayrılan işler |
| --- | --- | --- | --- |
| `main.ts` | 1.512 | 884 | `main/app/` altında 16 modül: depolar, ayar değişiklikleri, pencere kaydı, çıkış, izinler, form doldurma |
| `extensions/extension-bridge.ts` | 1.214 | 474 | API ailesi başına bir modül, ayrıca alıcılar, izinler ve olaylar |
| `extensions/extension-library.ts` | 616 | 75 | Geçmiş, yer imleri ve indirmeler |
| `extensions/extensions.ts` | 676 | 437 | Güncelleme ve eklenti menüsü |
| `agent-bridge/agent-chat.ts` | 696 | 551 | İstemciyi yükleme ve oturum seçenekleri |
| `pages/local-pages.ts` | 576 | 197 | Belge türleri, açılan dosyaların kaydı, erişim kuralları |
| `tabs/tabs.ts` | 1.693 | 1.652 | Sekme modları |
| `preload/autofill.ts` | 429 | 201 | Alan okuma, seçici ve alandaki düğme |
| `renderer/agent/ChatComposer.svelte` | 818 | 492 | Sohbet ayarları, eklenen bağlam, bekleyen mesajlar |
| `renderer/agent/AgentChat.svelte` | 666 | 469 | Tek mesaj ve karşılama ekranı |
| `renderer/settings/Sites.svelte` | 614 | 244 | Site satırı, macOS izinleri, liste hesabı |

53 yeni modülün en uzunu 285 satırdır. Modüller arasında döngüsel bağımlılık yoktur. 42 yeni ana süreç dosyası açılışı yavaşlatmaz: pencerenin görünmesi 360 → 361 ms, ana süreç belleği 212 → 212 MB (9 koşu, ortanca).

#### OPT-41: Derleme ve denetimler aynı anda çalışır

| Alan | Değer |
| --- | --- |
| Kanıt | `npm run build`, `typecheck` ve `check:static` birbirinden bağımsız adımları sırayla çalıştırıyordu. ESLint ve Prettier her koşuda değişmeyen dosyaları da yeniden okuyordu. |
| Değişiklik | `scripts/run-parallel.mjs` adımları aynı anda çalıştırır, her adımın çıktısını tek parça yazar ve biri başarısızsa hata verir. Üç yerel modül de aynı anda derlenir. ESLint ve Prettier sonuçlarını `node_modules/.cache` altında saklar. |
| Ölçüm | İki koşu, 10 çekirdekli makine. `build`: 6,6-7,2 → 3,5-3,8 sn. `typecheck`: 6,0 → 3,3-3,6 sn. `check:static`: 17,6 → 9,6-10,0 sn, önbellek doluyken 3,8-4,5 sn. Derleme çıktısı eskisiyle aynı. |
| Bedel | Prettier önbelleği eklenti sürümünü izlemez. `prettier-plugin-svelte` güncellenince `node_modules/.cache/prettier` klasörünü silin; `npm ci` bunu kendisi yapar. |
| Durum | Uygulandı |

#### Denenip bırakılanlar

- **Ana süreci tek dosyada paketlemek (OPT-02'nin ikinci fikri).** Paket 11,1 → 6,8 MB ve bellek 213 → 206 MB oldu. Açılış hızlanmadı: pencere iki sürümde de 360 ms'de göründü. Paketleme ayrıca testlerin denediği dosyalarla dağıtılan dosyayı ayırır.
- **Geri ve ileri önbelleği (BFCache).** Electron onu gömülü uygulamalar için kapatır (`BackForwardCacheDisabledForDelegate`). Komut satırı bayrağı bunu değiştirmez.
- **Yanıt başlığı dinleyicisini yalnız belgelere daraltmak.** 300 istekte ana süreç işi 154 → 140 ms. Electron'un süzgeci `other` türünü kabul etmez; hizmet çalışanlarının istekleri bu türdedir ve denetimsiz kalırdı.
- **TypeScript 7.** Ana süreç derlemesi 2,8 → 0,3 sn, JavaScript çıktısı aynı. `typescript-eslint` henüz 6.1 ve üstünü desteklemediği için iki TypeScript sürümünü yan yana tutmak gerekir. Destek gelince tek sürüme geçmek yeterlidir.

#### Davranışın değişmediğinin kanıtı

| Karşılaştırma | Kapsam | Fark |
| --- | --- | --- |
| Eklenti köprüsü, eski ve yeni kod | 6 rastgele dizi × 12.000 işlem | 0 |
| Yapay zekâ sohbeti, eski ve yeni kod | 23 rastgele dizi × 8.000 adım | 0 |
| Yerel sayfalar, eski ve yeni kod | 10 rastgele dizi × 6.000 adım | 0 |
| Bütün uygulama: IPC kanalları, oturumlar, menüler, ayarlar | 122 adım, 6'şar koşu | 0 |
| Arayüz: stil, konum, metin ve piksel | 28 ekran, açık ve koyu tema | 0 |

Bütün uygulama karşılaştırmasında rastgele kimlikler, saatler ve adres çubuğu önerilerinin sırası dışarıda tutuldu. Sınama üç sayfayı aynı anda açtığı için bu sıra iki sürümde de değişir: 24 koşuda eskisinde 7, yenisinde 5 kez.

Eklenti köprüsünde bilerek bırakılan iki iç fark vardır. `nativeMessaging` izni artık sayfaya dinleyici eklenmeden önce denetlenir. `downloads.removeFile` ise dosya yolunu işlemin başında sabitler.

Karşılaştırma araçları bilerek bozulmuş kodla sınandı ve 62 hatanın 51'ini buldu. Kalanlar birim testlerinin yakaladığı, başka bir kuralın zaten karşıladığı veya aynen taşınan satırlardır. `scripts/capture-ui.mjs` eksik sahte veri yüzünden pencereyi ve parola ekranını boş çekiyordu; düzeltildi.

#### Bilerek bölünmeyenler

- **`Toolbar.svelte`**: stilleri üst öğenin durumuna ve pencere sürükleme alanlarına bağlıdır.
- **`CommandBar.svelte`**: tek bir giriş alanı ve imleç mantığıdır.
- **`tabs.ts` içindeki görünüm yaşam döngüsü**: beş test dosyası bu üyeleri doğrudan kullanır.
- **`window.ts`, `App.svelte`, `TabPanel.svelte`**: aynı günlerde Bay Morfi çalışması bu dosyaları değiştiriyordu.
- **`tools.ts`, `password-handlers.ts`, `menu.ts`**: uzun ama düz listelerdir; bölmek yalnız parametre taşır.

## 15. Ana ekranın akıcılığı (2026-12-24)

Kullanıcı ana ekranın ve genel işlerin daha akıcı ve daha hızlı olmasını istedi. Gerçek uygulama görünmeyen bir pencerede çalıştırıldı ve kareleri Chromium izlemesiyle ölçüldü: kenar çubuğunu açıp kapatma, kenardan gösterme, sekme geçişi, yeni sekme, komut çubuğu, yazma, kaydırma, boyutlandırma ve boşta bekleme. Dört sorun bulundu ve düzeltildi. İki sorunu daha (OPT-46, OPT-47) CI'da düşen bir test gösterdi. Arayüzün görünümü değişmedi.

#### OPT-42: Kenar çubuğu ile sayfa aynı karede hareket eder

| Alan | Değer |
| --- | --- |
| Kanıt | Arayüzü ve sayfayı ekrana iki ayrı çizici taşır. Arayüz, sayfanın konumunu karenin başında gönderiyordu. Bu konumun o karede mi yoksa sonrakinde mi çizileceği şansa bağlıydı ve bir kez kayan sayfa hareketin sonuna kadar bir kare ayrı kalıyordu. Kenar çubuğu ile sayfa arasında 44-51 piksellik bir boşluk görünüyordu. |
| Değişiklik | `renderer/window/sidebar-motion.ts`: sayfaya sonraki karedeki konumu, karenin %40'ında gönderilir. Arayüz sonraki karede aynı konumu çizer. İlk kare geç kalırsa hareket ikinci kareyle başlar. |
| Neden %40 | %35-%70 arasındaki her nokta 32 geçişin hepsinde boşluksuz çalıştı. %80'de 8 geçişin 3'ünde boşluk oldu, çünkü macOS zamanlayıcıları 1,4-4,5 ms geç çalışır. %40, 120 Hz ekranda da bu gecikmeye yer bırakır. |
| Bedel | Bir harekette arayüzün işi 31 → 38 ms (25 kare, kare başına en çok 3,5 ms). Düşen kare iki sürümde de 0. |
| Sınır | Apple M4 ve 60 Hz ekranda ölçüldü. 120 Hz yalnız birim testinde denendi. Windows ve Linux ölçülmedi. |
| Durum | Uygulandı |

| Arayüze eklenen yük (kare başına) | Eş kareler | En büyük boşluk |
| --- | --- | --- |
| Yok, açma ve kapama | %54 → %100 | 51 → 0 px |
| 10 ms | %76 → %92 | 51 → 51 px |
| 22 ms | %56 → %79 | 115 → 32 px |

Kenardan gösterme ve gizleme de 20 hareketin 20'sinde 0 piksel farkla ilerledi.

#### OPT-43: Sayfanın öğeleri sürükleme alanı olarak toplanmaz

| Alan | Değer |
| --- | --- |
| Kanıt | Sayfaların pencereyi sürükleyen alan açmasını engelleyen kural `* { app-region: no-drag }` idi. Chromium bu değeri taşıyan her öğeyi bir alan sayar, her yerleşimde hepsini toplar ve listeyi ana sürece gönderir. |
| Değişiklik | Kural `initial` değerini kullanır. Sayfanın kendi sürükleme alanı yine kapanır ve liste boş kalır. |
| Ölçüm, 4.906 öğe | Yerleşim başına ana süreç 1,17 → 0,07 ms, gönderilen veri 264 KB → 0, sayfanın işi 4,73 → 4,17 ms. |
| Ölçüm, 20.306 öğe | Yerleşim başına ana süreç 2,68 → 0,06 ms, gönderilen veri 1.092 KB → 0, sayfanın işi 9,04 → 7,38 ms. |
| Risk | `test/runtime/tabs/page-drag-regions.mjs` sayfanın `!important` ile bile alan açamadığını denetler. Kullanıcı gerçek fareyle de denedi (2026-12-24): ChatGPT'nin üst düğmeleri, pencereyi araç çubuğundan sürükleme ve araç çubuğuna çift tıklama sorunsuz çalıştı. |
| Durum | Uygulandı |

#### OPT-44: ChatGPT ışığı ekranı her karede yeniden boyamaz

| Alan | Değer |
| --- | --- |
| Kanıt | Komut çubuğundaki ve yeni sekmedeki dönen ışık, renk geçişinin açısını değiştiriyordu. Tarayıcı bu yüzden saniyede 60 kez yeniden boyuyordu, kullanıcı hiçbir şey yapmasa bile. |
| Değişiklik | Işık artık dönen bir karedir ve metindeki parıltı kayan bir maskedir. İkisini de çizici hareket ettirir. Klasör düzenleme ışığı aynı yöntemi zaten kullanıyordu. |
| Yazma | Komut çubuğunda bir tuşun ana iş parçacığı süresi 10,9 → 4,7 ms. |
| Görünüm | 70 ekran görüntüsü karşılaştırıldı. Fark yalnız harf kenarlarında ve ışığın ince geçişinde. Bir ekranda en çok 44 piksel, 255 seviyenin 24'ünden fazla değişti. |
| Durum | Uygulandı |

| Ekran (milyon işlemci komutu/sn) | Sayfa süreci | GPU süreci | Toplam |
| --- | --- | --- | --- |
| Komut çubuğu | 97 → 25 | 165 → 162 | -%29 |
| Komut çubuğu, ChatGPT modu | 85 → 20 | 273 → 109 | -%64 |
| Yeni sekme, metin varken | 95 → 19 | 161 → 107 | -%50 |
| Yeni sekme, ChatGPT modu | 85 → 19 | 281 → 103 | -%67 |

#### OPT-45: Derleme önbelleği uygulama çalışırken yazılmaz

| Alan | Değer |
| --- | --- |
| Kanıt | OPT-02 önbelleği açılıştan 10 sn sonra diske yazıyordu. Her güncellemeden sonraki ilk açılışta bu yazma ana süreci 57-85 ms durduruyordu ve o anda süren hareket takılıyordu. Sonraki açılışlarda 0,2 ms sürüyordu. |
| Değişiklik | Zamanlı yazma kalktı. Node önbelleği uygulama kapanırken kendisi yazar. Gerçek uygulama normal kapatıldığında 502 dosya diskteydi ve sonraki açılış onları kullandı: `app-ready` 159 → 149 ms (3 çift, ortanca). |
| Bedel | Uygulama güncellemeden sonra hiç normal kapanmazsa sonraki açılış kodu yeniden derler (OPT-02 bu kazancı ~28 ms ölçmüştü). |
| Durum | Uygulandı |

#### OPT-46: Sekme geçişinin animasyonu artık atlanmaz

| Alan | Değer |
| --- | --- |
| Kanıt | Sekme değişince sayfaya iki ayrı haber gider: "görünür oldun" ve "geçişi oynat". İkincisi önce ulaşırsa sayfa animasyonu atlıyordu. Arka planda yüklenen bir sekmenin ilk gösterilişinde bu her zaman oluyordu; sayfa geçişten 13 ms sonra görünür oluyordu. |
| CI | `tabs/tab-transition.mjs` son 40 koşuda Linux arm64'te 36 işin 5'inde, x64'te 34 işin 1'inde ilk denemede `Tab animation did not start` iletisiyle düştü. Test artık art arda 20 geçişin hepsinde animasyon ister. |
| Değişiklik | `preload/tab-transition.ts`: haber erken gelirse sayfa bekler ve 140 ms içinde görünür olunca animasyonu oynatır. |
| Ölçüm | 60 geçişte animasyon 59 → 60. |
| Durum | Uygulandı |

#### OPT-47: Renk örneği arka plandaki sayfayı uyandırmaz

| Alan | Değer |
| --- | --- |
| Kanıt | Araç çubuğunun rengi için sayfanın üst kenarı, sekme geçişinden 300 ve 1.500 ms sonra `capturePage` ile okunur. Sekme bu sırada arka plana geçtiyse Chromium sayfaya "görünür oldun" der. macOS'ta bu yaklaşık 20 ms sürdü. |
| CI | OPT-46 düzeltmesinden sonra `tabs/tab-transition.mjs` Linux'ta `Tab view visibility never settled` iletisiyle düştü: arka plandaki sayfa 5 saniye görünür kaldı. Nedenin bu çağrı olduğu zamanlamadan çıkarıldı, Linux'ta ayrıca ölçülmedi. |
| Değişiklik | `main/tabs/page-color-sampler.ts`: `capturePage` çağrısı `stayHidden: true` ile yapılır. Görüntü yine gelir. |
| Test | `tab-transition.mjs` arka plandaki bir sayfadan renk örneği alır ve sayfanın görünürlüğünün değişmediğini denetler. Eski kodla macOS'ta da düşer. |
| Durum | Uygulandı |

#### Denenip bırakılanlar

- **Hareketin saatini ilk kareyle başlatmak.** Eş kareler %34-%55 arasında kaldı. Sorun saatte değil, konumun karenin başında gönderilmesindeydi.
- **Kapalı komut çubuğunu pencereyle birlikte boyutlandırmamak.** Uygulamanın gerçek ayarlarıyla bu iş 0,5 ms sürer ve hiç kare çizmez.
- **"Yeni sekme 1 saniyede çiziliyor."** Ölçüm yanılgısıydı: başka bir pencerenin örttüğü pencereyi Chromium saniyede bir çizer. Görünen pencerede sayfanın ilk karesi 76-87 ms, arayüzün ilk karesi 55-60 ms sürer.
- **Teknoloji değişikliği.** Electron 45, Svelte 5, Vite 8, ESLint 10 ve TypeScript 6 günceldir. TypeScript 7 için `typescript-eslint` desteği hâlâ beklenir (bölüm 14).

#### Yeniden ölçmek için

`--remote-debugging-port=0` ile açılan uygulamada CDP `Tracing` kullanın; `contentTracing` bu Electron sürümünde JSON yazmaz. `PipelineReporter` olayları her karenin ekrana çıktığı anı verir. İzlemede çok sayıda `ThrottleUndrawnFrames` varsa pencere örtülüdür ve o koşu geçersizdir. İşlemci süresi yerine `proc_pid_rusage` komut sayısını karşılaştırın; süre, çekirdeğin hızına göre iki kat oynar.

## 16. Ağır işler worker'da (2026-12-27)

Soru: Electron'un ağır kalan parçaları Rust gibi bir dille yazılmalı mı? Taban: `origin/main` @ `efe6b612` (v0.5.34).

Sonuç: hayır. Kalan duruşların nedeni dil değil, işin ana iş parçacığında yapılmasıdır. PNG sıkıştırma, zip açma ve karma hesabı zaten C/C++ kodudur ve yine de pencereleri durdurur. Üç iş worker'a taşındı.

Ortak yol `main/app/worker-job.ts` dosyasıdır. Worker açılamazsa iş eskisi gibi ana süreçte yapılır. `adblock-engine.ts` ve `threat-lists.ts` içindeki iki elle yazılmış kopya da bu yola geçti. Beş worker'ın `app.asar` içinden açıldığı denendi.

| İş | Ana sürecin en uzun duruşu | Toplam süre |
| --- | --- | --- |
| Sayfa görüntüsü, 2560×1410 | 111 → 2,9 ms | 114 → 125 ms |
| Sayfa görüntüsü, Retina 2940×1680 | 154 → 2,7 ms | 159 → 167 ms |
| Eklenti paketi, 300 dosya, 11 MB | 43 → 1,8 ms | 43 → 60 ms |
| Eklenti paketi, 1.500 dosya, 86 MB | 272 → 3,1 ms | 271 → 294 ms |
| 1 GB indirmenin denetimi | İşlemci süresi 2.058 → 25 ms | 2,10 → 2,03 sn |

Apple M4 üzerinde, görünmeyen pencerede ölçüldü. Görüntüler 7, paketler 3 koşunun ortancasıdır; indirme 2 kez ölçüldü. Eklenti paketleri deneme için üretildi.

#### OPT-48: Ekran görüntüsü worker'da PNG olur

| Alan | Değer |
| --- | --- |
| Kanıt | `toPNG` ve `toDataURL` bütün pencereleri durdurur. 2363×1356 boyutunda bir fotoğrafta bu 370 ms sürdü. |
| Değişiklik | `main/devtools/png-encoder.ts`: ana süreç yalnız pikselleri kopyalar, worker PNG dosyasını yazar. Ekran görüntüsünü kaydetme, alan kopyalama, sorun bildirme, ajanın `take_screenshot` aracı ve eklentilerin `captureVisibleTab` çağrısı bu yolu kullanır. |
| Dosya boyutu | Chromium'un dosyasının %91-%102'si. |
| Renk | sRGB ve Display P3 ekranda çözülen pikseller Chromium'un dosyasıyla birebir aynıdır ve P3 profili dosyada kalır. |
| Sınır | Başka bir renk profili kullanan ekranda dosyayı eskisi gibi Chromium yazar, bu yüzden orada kazanç yoktur. macOS'ta denenen iki ekranı Chromium sRGB ve P3 saydı; biri kendi profili olan bir LG'dir. |
| Test | `test/runtime/devtools/png-encoder.mjs`, sıkıştırmayı ana süreçte kapatır ve sonucu `toPNG` ile karşılaştırır. Chromium P3 profilinin adını değiştirirse bu test düşer. |
| Durum | Uygulandı |

#### OPT-49: Eklenti paketi worker'da açılır

| Alan | Değer |
| --- | --- |
| Kanıt | Paket kurulumda ve arka plandaki güncellemede açılır. Güncellemedeki duruş kullanıcının o anki işine denk gelebilir. |
| Değişiklik | `main/extensions/zip-worker.ts`. Uygulamanın dili worker'a gönderilir, çünkü hata iletilerini kullanıcı görür. |
| Durum | Uygulandı |

#### OPT-50: Büyük indirmeler worker'da denetlenir

| Alan | Değer |
| --- | --- |
| Kanıt | Biten her indirmenin MD5, SHA-1 ve SHA-256 değeri ana süreçte hesaplanıyordu. Pencere donmaz, ama ana süreç 1 GB için 2 sn meşgul kalır. |
| Değişiklik | `main/privacy/file-hashes.ts`: 8 MB ve üzeri dosyalar worker'da okunur. |
| Neden sınır var | Aynı anda biten 100 KB'lik 200 indirme ana süreçte 43 ms sürer. Her birine worker açmak 705 ms sürdü. |
| Durum | Uygulandı |

#### Denenip bırakılanlar

- **Rust.** Altı gerçek sitede bizim JavaScript kodumuz işlemci süresinin %1'idir. Kod, uygulamanın 262 MB'sinin 11 MB'si ve belleğinin yaklaşık %10'udur. Rust ile yazılan PNG kodlayıcı ana süreci 1,2 ms durdurdu; worker ile arasındaki fark hissedilmez. Rust ayrıca dört sürüm hedefine ikinci bir derleme zinciri ekler.
- **Satır süzgeci olmayan PNG.** Yazılı sayfada dosya %7 küçülür, fotoğrafta %40 büyür.
- **P3 ekranda sRGB pikseller.** `toBitmap` ayar verilmezse sRGB'ye çevirir. Bu, ana süreci 31 ms durdurur ve geniş renkleri kırpar.
- **Başka profilli ekranda P3 pikseller.** Çeviri sRGB'de en çok 8/255 fark bıraktı ve P3 dışındaki renkleri kırpar.

#### Ele alınmayanlar

- **Tam sayfa görüntüsü.** Bu PNG'yi Chromium kendi ana iş parçacığında yazar: 2363×2405 için 247 ms. `optimizeForSpeed` bunu 60 ms'ye indirir, dosya 1,6 kat büyür.
- **Windows ve Linux** ölçülmedi.

#### Yeniden ölçmek için

macOS görünmeyen bir test penceresini her zaman çizmez. O zaman `capturePage` "Current display surface not available for capture" hatası verir ve `window/capture-window-area.mjs` değişmemiş kodla da düşer. Ölçümden önce bir görüntü gelene kadar bekleyin; gelmezse koşu geçersizdir. Başka renk profilleri `--force-color-profile=generic-rgb` ile denenir.
