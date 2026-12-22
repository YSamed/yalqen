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
| İzinler, parola doldurma veya engelleme kuralları | [main/privacy/](../apps/browser/src/main/privacy) | `preload/password-fields.ts`, `renderer/autofill-picker/`, `renderer/prompt/` |
| Eklenti desteği | [main/extensions/](../apps/browser/src/main/extensions) | `preload/extension-apis.ts` ve `test/runtime/extensions/` |
| Yapay zekâ paneli ve terminal | [main/agent-bridge/](../apps/browser/src/main/agent-bridge) | `renderer/agent/`, `shared/agent.ts` ve `main/window/agent-panel-ipc.ts` |
| Ortak görünüm ve çeviriler | [tokens.css](../apps/browser/src/renderer/public/tokens.css) ve [i18n.ts](../apps/browser/src/shared/i18n.ts) | `renderer/app.css`, `renderer/ui/` ve `shared/locales/` |

## Uygulama ve sayfa modülleri

| İşlem | İlgili modüller |
| --- | --- |
| Başlangıç ve bağlantılar | [main.ts](../apps/browser/src/main/main.ts) servisleri başlatır. [startup-windows.ts](../apps/browser/src/main/app/startup-windows.ts) kayıtlı pencereleri geri yükler, başlangıç sayfalarını açar ve dışarıdan gelen bağlantıları ilgili çalışma alanına yönlendirir. |
| Pencere araçları | [window-overlays.ts](../apps/browser/src/main/app/window-overlays.ts) komut ve arama çubuklarını, onay penceresini, otomatik doldurma seçicisini, içe aktarma ekranını ve yenilikler kartını kurar. [extension-host.ts](../apps/browser/src/main/app/extension-host.ts) eklenti pencerelerini ve sekme işlemlerini eklenti köprüsüne bağlar. |
| Telefon ve klasör eşitleme | [browser-sync.ts](../apps/browser/src/main/app/browser-sync.ts) paylaşılacak pencereleri ve sekmeleri seçer. Telefon için etkin sekmeyi belirlerken odak sırasını, sabitlenmiş sekmeler için ilk normal pencereyi kullanır. |
| Eklentiler | [extension-bridge.ts](../apps/browser/src/main/extensions/extension-bridge.ts) istekleri yönlendirir ve izinleri denetler. [extension-tab-groups.ts](../apps/browser/src/main/extensions/extension-tab-groups.ts) grup kimliklerini ve olaylarını, [extension-omnibox.ts](../apps/browser/src/main/extensions/extension-omnibox.ts) adres çubuğundaki anahtar kelimeleri ve önerileri, [extension-notifications.ts](../apps/browser/src/main/extensions/extension-notifications.ts) bildirimleri yönetir. |
| Eklenti oturumları | [user-script-api.ts](../apps/browser/src/main/extensions/user-script-api.ts) kullanıcı betiklerini kaydeder, geri yükler ve her eklentinin işlemlerini sırayla yürütür. [debugger-api.ts](../apps/browser/src/main/extensions/debugger-api.ts) hata ayıklama oturumlarını açar, komutları iletir ve bağlantıları temizler. |
| Eklenti ön yüklemesi | [extension-apis.ts](../apps/browser/src/preload/extension-apis.ts) Electron ile iletişimi yürütür. [install.ts](../apps/browser/src/preload/extension-apis/install.ts) API modüllerini sırayla kurar. [context.ts](../apps/browser/src/preload/extension-apis/context.ts) ortak olay ve geri çağırma işlevlerini içerir. |
| Tarayıcıdan içe aktarma | [browser-import.ts](../apps/browser/src/main/library/browser-import.ts) profilleri bulur ve aktarımı başlatır. [bookmark-import.ts](../apps/browser/src/main/library/bookmark-import.ts) yer imlerini ve Arc çalışma alanlarını, [history-import.ts](../apps/browser/src/main/library/history-import.ts) ziyaret geçmişini işler. [browser-import-storage.ts](../apps/browser/src/main/library/browser-import-storage.ts) geçici SQLite kopyalarını okur ve tarihleri dönüştürür. |
| Yapay zekâ bağlantıları | [agent-setup.ts](../apps/browser/src/main/app/agent-setup.ts) proje erişimini, bağlantı durumunu ve ayarlar sayfasındaki komutları bağlar. [agent-connections.ts](../apps/browser/src/main/agent-bridge/agent-connections.ts) istemciye özgü bağlantı ayarlarını yönetir. |
| Sohbet ve araçlar | [agent-chat.ts](../apps/browser/src/main/agent-bridge/agent-chat.ts) sohbetin durumunu tutar. [chat-input.ts](../apps/browser/src/main/agent-bridge/chat-input.ts) görselleri ve sayfa eklerini doğrular, gönderilecek metni oluşturur. [tool-definitions.ts](../apps/browser/src/main/agent-bridge/tool-definitions.ts) araç adlarını ve girdi şemalarını tanımlar. [tools.ts](../apps/browser/src/main/agent-bridge/tools.ts) çağrıları işler. |
| Sohbet akışı | [message-stream.ts](../apps/browser/src/main/agent-bridge/message-stream.ts) istemciye giden ve istemciden gelen mesajları sıraya alır. [chat-transcript.ts](../apps/browser/src/main/agent-bridge/chat-transcript.ts) mesaj parçalarını ve araç sonuçlarını birleştirir. [chat-permissions.ts](../apps/browser/src/main/agent-bridge/chat-permissions.ts) izin isteklerini, yanıtları ve iptalleri işler. |
| Sayfa ön yükleme | [page-preload.ts](../apps/browser/src/preload/page-preload.ts) sayfa türüne göre ilgili işlevleri çağırır. [internal-page-apis.ts](../apps/browser/src/preload/internal-page-apis.ts) dahili sayfalara ve ayarlara özgü arayüzleri sunar. [page-gestures.ts](../apps/browser/src/preload/page-gestures.ts) yatay kaydırmaları ve tıklamaları bildirir. [password-fields.ts](../apps/browser/src/preload/password-fields.ts) giriş alanlarını ve parola seçiciyi yönetir. |
| Sekme paneli ve araç çubuğu | [tab-panel-rows.ts](../apps/browser/src/renderer/window/tab-panel-rows.ts) bölünmüş sekme satırlarını, klasör derinliğini ve geçerli sürükleme hedeflerini hesaplar. [TabModeSwitch.svelte](../apps/browser/src/renderer/window/TabModeSwitch.svelte) sekme modu düğmelerini ve klavye odağını yönetir. |
| Kenar çubuğu maskotu | [pet.ts](../apps/browser/src/renderer/pet/pet.ts) Bay Morfi'nin hareket ve bakım kurallarını, [draw-pet.ts](../apps/browser/src/renderer/pet/draw-pet.ts) çizimini, [SidebarPet.svelte](../apps/browser/src/renderer/pet/SidebarPet.svelte) yerleşimini ve kullanıcı etkileşimini yönetir. |
| Sekme satırları | [TabPanel.svelte](../apps/browser/src/renderer/window/TabPanel.svelte) listeyi ve ortak seçim durumunu yönetir. [TabFolder.svelte](../apps/browser/src/renderer/window/TabFolder.svelte) klasör başlığını ve ad düzenlemeyi, [SplitTabRow.svelte](../apps/browser/src/renderer/window/SplitTabRow.svelte) aynı satırdaki sekme düğmelerini, [reveal-tab-rows.svelte.ts](../apps/browser/src/renderer/window/reveal-tab-rows.svelte.ts) uzun listelerin aşamalı gösterimini üstlenir. |

Electron, `executeInMainWorld` ile aktarılan işlevin dışındaki değişkenleri taşımaz. Bu yüzden [build-preload.mjs](../apps/browser/scripts/build-preload.mjs) eklenti API modüllerini derlerken tek bir bağımsız işlevde toplar. Yeni bir API eklerken [extension-apis/](../apps/browser/src/preload/extension-apis) altında ilgili modülü düzenleyin. [Ön yükleme testi](../apps/browser/test/preload/extension-apis.test.mjs) derlenen işlevi ayrı bir JavaScript ortamında çalıştırır.

## Sekme ve pencere kodu

[TabManager](../apps/browser/src/main/tabs/tabs.ts) sekme listesini ve etkin sekmeyi tutar. Sekme işlemlerini ilgili modüllere yönlendirir. [YalqenWindow](../apps/browser/src/main/window/window.ts) pencereyi oluşturur, görünümleri yerleştirir ve sekme değişikliklerini arayüze iletir.

| İşlem | İlgili modüller |
| --- | --- |
| Pencere ile sekmeler arasındaki bağlantı | [window-context.ts](../apps/browser/src/main/window/window-context.ts) uygulama servislerini, [tab-manager-options.ts](../apps/browser/src/main/tabs/tab-manager-options.ts) sekme yöneticisinin beklediği seçenekleri tanımlar. [window-tabs.ts](../apps/browser/src/main/window/window-tabs.ts) bu seçenekleri oluşturur. |
| Bölünmüş görünüm | [tab-splits.ts](../apps/browser/src/main/tabs/tab-splits.ts) hangi sekmelerin birlikte görüneceğini, bölme sırasını ve genişliklerini yönetir. [page-placement.ts](../apps/browser/src/main/tabs/page-placement.ts) sayfaları bu düzene göre yerleştirir. |
| Sekme sırası ve kısayollar | [tab-order.ts](../apps/browser/src/main/tabs/tab-order.ts) çoklu taşıma, favorilerin listedeki konumu ve klavyeyle sekme geçişlerini yönetir. [tab-shortcuts.ts](../apps/browser/src/main/tabs/tab-shortcuts.ts) liste sırasını ve son kullanılan sekmeler arasındaki geçişi hesaplar. |
| Sabitlenmiş sekmeler ve favoriler | [tab-pins.ts](../apps/browser/src/main/tabs/tab-pins.ts) sabitleme, başlangıç adresine dönüş ve favorilerin açılmasını yönetir. [tab-mirroring.ts](../apps/browser/src/main/tabs/tab-mirroring.ts) değişiklikleri diğer pencerelerdeki sekmelere uygular. |
| Arka plan sekmeleri | [tab-inactivity.ts](../apps/browser/src/main/tabs/tab-inactivity.ts) hangi sekmelerin bellekte tutulacağını, bellekten çıkarılacağını veya arşivleneceğini belirler. [tab-freezer.ts](../apps/browser/src/main/tabs/tab-freezer.ts) arka plan sekmelerini dondurur ve yeniden çalıştırır. |
| Sekme kapatma ve geri açma | [tab-closing.ts](../apps/browser/src/main/tabs/tab-closing.ts) tekli ve toplu kapatma onaylarını, kapatma sonrası etkin sekmeyi ve son kapatılanları yönetir. [before-unload.ts](../apps/browser/src/main/tabs/before-unload.ts) sayfanın kapanmaya izin verip vermediğini kontrol eder. |
| Oturum ve çalışma alanı | [tab-sessions.ts](../apps/browser/src/main/tabs/tab-sessions.ts) pencere durumunu kayda hazırlar, sekmeleri geri yükler ve her sekme için Electron oturumunu seçer. [persistence.ts](../apps/browser/src/main/tabs/persistence.ts) kayıt biçimini ve disk işlemlerini yönetir. |
| Yapay zekâ projeleri ve sohbetler | [window-agent-projects.ts](../apps/browser/src/main/window/window-agent-projects.ts) pencerenin projelerini, sekme eşleşmelerini ve arka plan sohbetlerini yönetir. [window-agent-messages.ts](../apps/browser/src/main/window/window-agent-messages.ts) seçilen öğeleri proje bazında saklar ve mesajı göndermeden önce sayfa ile projenin hâlâ geçerli olduğunu kontrol eder. |
| Yapay zekâ ve sayfa izleme | [window-agent-actions.ts](../apps/browser/src/main/window/window-agent-actions.ts) oturum açma, kapatma ve düzeltme işlemlerini başlatır. [tab-observation.ts](../apps/browser/src/main/tabs/tab-observation.ts) izlenen sekmeleri, istek kurallarını ve sayfada seçim vurgulamayı yönetir. |
| Sayfa olayları ve gezinme | [tab-listeners.ts](../apps/browser/src/main/tabs/tab-listeners.ts) Electron olaylarını dinler. [tab-navigation.ts](../apps/browser/src/main/tabs/tab-navigation.ts) dahili sayfa komutlarını işler. [tab-snapshot.ts](../apps/browser/src/main/tabs/tab-snapshot.ts) arayüze gönderilen sekme durumunu hazırlar. |
| Adres çubuğu ve kenar çubuğu | [window-command-bar.ts](../apps/browser/src/main/window/window-command-bar.ts) adres önerilerini, menü içeriğini ve komutları yönetir. [bookmarks-panel.ts](../apps/browser/src/main/window/bookmarks-panel.ts) yer imlerini ve site simgelerini hazırlar. Önbelleği yalnızca aynı yer imi deposu ve sürümü için kullanır. |
| Sekme önizlemeleri | [window-previews.ts](../apps/browser/src/main/window/window-previews.ts) önizleme kartını ve karttaki işlemleri yönetir. [tab-page-reads.ts](../apps/browser/src/main/tabs/tab-page-reads.ts) önizleme için sayfa okuma, metin çıkarma, depolama ölçümü ve ekran görüntüsü alma işlemlerini yürütür. |
| Sayfa araçları ve menüler | [window-page-menus.ts](../apps/browser/src/main/window/window-page-menus.ts) sekme ve sağ tık menülerini oluşturur. [window-page-tools.ts](../apps/browser/src/main/window/window-page-tools.ts) ekran yakalama alanını ve sayfa öğesi seçimini yönetir, adresi panoya kopyalar. [menu-bar-watch.ts](../apps/browser/src/main/window/menu-bar-watch.ts) macOS menü çubuğunun kapladığı alanı izler. |
| Klasörler ve çalışma alanları | [tab-folders.ts](../apps/browser/src/main/tabs/tab-folders.ts) klasör hiyerarşisini, sıralamayı, otomatik düzenlemeyi ve geri almayı yönetir. [space-menus.ts](../apps/browser/src/main/window/space-menus.ts) çalışma alanı ve klasör menülerini oluşturur. |
| Medya ve sayfa rengi | [tab-media.ts](../apps/browser/src/main/tabs/tab-media.ts) oynatıcıyı ve resim içinde resim modunu yönetir. [page-color-sampler.ts](../apps/browser/src/main/tabs/page-color-sampler.ts) araç çubuğu için sayfanın üst kenarından renk okur. |
| Geliştirici araçları | [window-dev-commands.ts](../apps/browser/src/main/window/window-dev-commands.ts) komutları yönlendirir. [tab-devtools.ts](../apps/browser/src/main/tabs/tab-devtools.ts) DevTools görünümünü, [page-picker.ts](../apps/browser/src/main/tabs/page-picker.ts) öğe seçimini yönetir. [window-checks.ts](../apps/browser/src/main/window/window-checks.ts) görsel karşılaştırma ve farklı ekran boyutlarındaki kontrolleri başlatır. |
| Cihaz ve sayfa ayarları | [tab-emulation.ts](../apps/browser/src/main/tabs/tab-emulation.ts) cihaz boyutlarını ve sayfaya özel ayarları uygular. |
| Eklentiler | [tab-extension-control.ts](../apps/browser/src/main/tabs/tab-extension-control.ts) eklentilerin sekmelere ve sekme gruplarına erişimini sağlar. [extension-actions.ts](../apps/browser/src/main/window/extension-actions.ts) menü ve açılır pencere işlemlerini yürütür. [extension-reload.ts](../apps/browser/src/main/tabs/extension-reload.ts) yeniden yükleme onayının hâlâ aynı sayfa için geçerli olduğunu kontrol eder. |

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
| [docs](./) | [Mimari](architecture.md), [tasarım sistemi](design-system.md) ve [önceki performans ölçümleri](optimization-analysis.md) |
| [.github](../.github/) | Katkı kuralları, iş akışları, hata ve pull request şablonları |
| [.husky](../.husky/) ve [scripts](../scripts/) | Git kancaları ve commit mesajı denetimi |

Kurulum ve komutlar için [teknik ayrıntılara](README.tr.md), imza ve dağıtım için [sürüm rehberine](../apps/browser/RELEASING.md) bakın.
