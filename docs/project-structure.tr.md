# Yalqen proje haritası

Tarayıcının kaynakları [apps/browser/src](../apps/browser/src), testleri [apps/browser/test](../apps/browser/test) altında. Uygulamayı derlemek, çalıştırmak veya test etmek için `apps/browser` dizinine geçin. Kökteki npm paketi Git kancalarını yönetir.

## Değişikliğe nereden başlamalı?

Tablodaki `main/`, `renderer/`, `shared/` ve `preload/` yolları `apps/browser/src/` altında, `test/` yolları `apps/browser/` altındadır.

| Yapılacak iş | Başlangıç noktası | İlgili dosyalar |
| --- | --- | --- |
| Uygulamanın açılışını veya oturumları değiştirmek | [main.ts](../apps/browser/src/main/main.ts) | `main/app/` altında profiller, oturumlar ve güncelleme |
| Sekme davranışını değiştirmek | [tabs.ts](../apps/browser/src/main/tabs/tabs.ts) | `main/tabs/` altında olaylar, kalıcılık, bellek ve medya. Sekme satırları için `renderer/window/` |
| Pencere veya kenar çubuğunu düzenlemek | [window.ts](../apps/browser/src/main/window/window.ts) ve [App.svelte](../apps/browser/src/renderer/window/App.svelte) | `renderer/window/TabPanel.svelte`, `Toolbar.svelte` ve `main/window/` |
| Ayar eklemek | [settings-types.ts](../apps/browser/src/shared/settings-types.ts) ve [settings.ts](../apps/browser/src/main/app/settings.ts) | `main/app/settings-ipc.ts`, `renderer/settings/`, `shared/locales/` ve `test/main/app/` |
| Adres çubuğu veya aramayı değiştirmek | [main/address-bar/](../apps/browser/src/main/address-bar) | `renderer/command-bar/` ve `preload/command-preload.ts` |
| Geçmişi, yer imlerini veya indirmeleri değiştirmek | [main/library/](../apps/browser/src/main/library) | `main/pages/` ve `renderer/public/` altında dahili sayfalar, `main/storage/` altında ortak JSON yazıcısı |
| İzinler, parola doldurma veya engelleme kuralları | [main/privacy/](../apps/browser/src/main/privacy) | `preload/page-preload.ts`, `renderer/autofill-picker/`, `renderer/prompt/` |
| Eklenti desteği | [main/extensions/](../apps/browser/src/main/extensions) | `preload/extension-apis.ts` ve `test/runtime/extensions/` |
| Yapay zekâ paneli ve terminal | [main/agent-bridge/](../apps/browser/src/main/agent-bridge) | `renderer/agent/`, `shared/agent.ts` ve `main/window/agent-panel-ipc.ts` |
| Ortak görünüm ve çeviriler | [tokens.css](../apps/browser/src/renderer/public/tokens.css) ve [i18n.ts](../apps/browser/src/shared/i18n.ts) | `renderer/app.css`, `renderer/ui/` ve `shared/locales/` |

## Sekme ve pencere kodu

[TabManager](../apps/browser/src/main/tabs/tabs.ts) sekme listesini ve etkin sekmeyi tutar. Sekme işlemlerini ilgili modüllere yönlendirir. [YalqenWindow](../apps/browser/src/main/window/window.ts) pencereyi oluşturur, görünümleri yerleştirir ve sekme değişikliklerini arayüze iletir.

| İşlem | İlgili modüller |
| --- | --- |
| Pencere ile sekmeler arasındaki bağlantı | [window-context.ts](../apps/browser/src/main/window/window-context.ts) uygulama servislerini, [tab-manager-options.ts](../apps/browser/src/main/tabs/tab-manager-options.ts) sekme yöneticisinin beklediği seçenekleri tanımlar. [window-tabs.ts](../apps/browser/src/main/window/window-tabs.ts) bu seçenekleri oluşturur. |
| Bölünmüş görünüm | [tab-splits.ts](../apps/browser/src/main/tabs/tab-splits.ts) hangi sekmelerin birlikte görüneceğini, bölme sırasını ve genişliklerini yönetir. [page-placement.ts](../apps/browser/src/main/tabs/page-placement.ts) sayfaları bu düzene göre yerleştirir. |
| Sekme kapatma ve geri açma | [tab-closing.ts](../apps/browser/src/main/tabs/tab-closing.ts) tekli ve toplu kapatma onaylarını, kapatma sonrası etkin sekmeyi ve son kapatılanları yönetir. [before-unload.ts](../apps/browser/src/main/tabs/before-unload.ts) sayfanın kapanmaya izin verip vermediğini kontrol eder. |
| Oturum ve çalışma alanı | [tab-sessions.ts](../apps/browser/src/main/tabs/tab-sessions.ts) pencere durumunu kayda hazırlar, sekmeleri geri yükler ve her sekme için Electron oturumunu seçer. [persistence.ts](../apps/browser/src/main/tabs/persistence.ts) kayıt biçimini ve disk işlemlerini yönetir. |
| Yapay zekâ projeleri ve sohbetler | [window-agent-projects.ts](../apps/browser/src/main/window/window-agent-projects.ts) pencerenin projelerini, sekme eşleşmelerini ve arka plan sohbetlerini yönetir. [window-agent-messages.ts](../apps/browser/src/main/window/window-agent-messages.ts) seçilen öğeleri proje bazında saklar ve mesajı göndermeden önce sayfa ile projenin hâlâ geçerli olduğunu kontrol eder. |
| Sayfa olayları ve gezinme | [tab-listeners.ts](../apps/browser/src/main/tabs/tab-listeners.ts) Electron olaylarını dinler. [tab-navigation.ts](../apps/browser/src/main/tabs/tab-navigation.ts) dahili sayfa komutlarını işler. [tab-snapshot.ts](../apps/browser/src/main/tabs/tab-snapshot.ts) arayüze gönderilen sekme durumunu hazırlar. |
| Klasörler ve çalışma alanları | [tab-folders.ts](../apps/browser/src/main/tabs/tab-folders.ts) klasör hiyerarşisini, sıralamayı, otomatik düzenlemeyi ve geri almayı yönetir. [space-menus.ts](../apps/browser/src/main/window/space-menus.ts) çalışma alanı ve klasör menülerini oluşturur. |
| Medya ve sayfa rengi | [tab-media.ts](../apps/browser/src/main/tabs/tab-media.ts) oynatıcıyı ve resim içinde resim modunu yönetir. [page-color-sampler.ts](../apps/browser/src/main/tabs/page-color-sampler.ts) araç çubuğu için sayfanın üst kenarından renk okur. |
| Geliştirici araçları | [window-dev-commands.ts](../apps/browser/src/main/window/window-dev-commands.ts) komutları yönlendirir. [tab-devtools.ts](../apps/browser/src/main/tabs/tab-devtools.ts) DevTools görünümünü, [page-picker.ts](../apps/browser/src/main/tabs/page-picker.ts) öğe seçimini yönetir. [window-checks.ts](../apps/browser/src/main/window/window-checks.ts) görsel karşılaştırma ve farklı ekran boyutlarındaki kontrolleri başlatır. |
| Eklentiler | [extension-actions.ts](../apps/browser/src/main/window/extension-actions.ts) menü ve açılır pencere işlemlerini yürütür. [extension-reload.ts](../apps/browser/src/main/tabs/extension-reload.ts) yeniden yükleme onayının hâlâ aynı sayfa için geçerli olduğunu kontrol eder. |

## Yeni dosya yerleşimi

- **Ana süreç** · İş mantığını `src/main/<alan>/` içine ekleyin. `main.ts` servisleri başlatır ve birbirine bağlar. Birden çok süreçte kullanılan tipler ve ortak işlevler `src/shared/` altında yer alır.
- **Arayüz** · Vite'ın HTML girişleri `src/renderer/` kökünde kalır. Her HTML dosyası kendi bileşen klasöründeki `main.ts` dosyasını yükler. Örneğin `command.html` için `command-bar/main.ts`, `index.html` için `window/main.ts` kullanılır. Yeni HTML girişini `vite.config.mts` içine kaydedin.
- **Sayfa kodu** · Electron köprülerini `src/preload/`, sayfada çalışan betikleri `src/page-scripts/` altına koyun. Yeni girişleri `scripts/build-preload.mjs` ve `src/main/app/paths.ts` ile eşleştirin. Dahili sayfaların düz HTML, CSS ve JS dosyalarını `src/renderer/public/` altında tutun.
- **Testler** · Birim testi kaynak yolunu izler. Örneğin `src/main/library/history.ts` için `test/main/library/history.test.mjs` kullanın. Electron senaryoları `test/runtime/<alan>/` altındadır. Ortak `openInterface` düzenini kullanan arayüz senaryoları doğrudan `test/runtime/` içindedir. Çalıştırıcı `fixtures/` klasörlerini atlar. Ortak yardımcılar `test/helpers/` altındadır.
- **Dosya adları** · Svelte bileşenleri için `TabPanel.svelte`, TypeScript modülleri için `tab-listeners.ts` biçimini izleyin.

## Depo dizinleri

| Konum | İçerik |
| --- | --- |
| [apps/browser](../apps/browser/) | Electron uygulaması, bağımlılık kilidi ve derleme ayarları |
| [apps/browser/scripts](../apps/browser/scripts/) | Geliştirme, derleme, imza, test ve ölçüm komutları. Ölçüm girdileri `bench/` altında |
| [apps/browser/native](../apps/browser/native/) | macOS için Objective-C++ modülleri |
| [apps/browser/build](../apps/browser/build/) ve [resources](../apps/browser/resources/) | Paketleme girdileri ve uygulama simgesi. Üretilen paketler `build/release/`, derlenen kod `dist/` altında |
| [apps/browser/vendor](../apps/browser/vendor/) | `node-gyp` için yerel `tar` uyumluluk katmanı |
| [packaging](../packaging/) | AUR ve Flatpak dağıtım dosyaları |
| [assets](../assets/) | Marka, README, ekran görüntüleri ve sosyal medya kartları |
| [docs](./) | [Mimari](architecture.md), [tasarım sistemi](design-system.md), [önceki performans ölçümleri](optimization-analysis.md), [planlar](plans/) ve [araştırmalar](research/tab-organization/README.tr.md) |
| [.github](../.github/) | Katkı kuralları, iş akışları, hata ve pull request şablonları |
| [.husky](../.husky/) ve [scripts](../scripts/) | Git kancaları ve commit mesajı denetimi |

Kurulum ve komutlar için [teknik ayrıntılara](README.tr.md), imza ve dağıtım için [sürüm rehberine](../apps/browser/RELEASING.md) bakın.
