<script lang="ts">
  import { untrack } from 'svelte';
  import type { SettingsValues, SettingsView } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import Button from '../ui/Button.svelte';
  import Select from '../ui/Select.svelte';
  import Switch from '../ui/Switch.svelte';
  import TextField from '../ui/TextField.svelte';
  import PhoneLink from './PhoneLink.svelte';
  import SettingRow from './SettingRow.svelte';
  import { IS_MAC } from '../platform';
  import { webPageUrl } from '../../shared/startup-pages';

  let {
    view,
    update,
    makeDefault,
    chooseDownloadDirectory,
    chooseSyncFolder,
    section,
  }: {
    section: 'general' | 'windows';
    view: SettingsView;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
    makeDefault: () => Promise<void>;
    chooseDownloadDirectory: () => Promise<void>;
    chooseSyncFolder: () => Promise<void>;
  } = $props();

  const api = window.yalqenSettings;
  const startupOptions = [
    { value: 'restore', label: t('settings.startupRestore') },
    { value: 'new-tab', label: t('settings.startupNewTab') },
    { value: 'pages', label: t('settings.startupPages') },
  ] as const;

  const interfaceLanguageOptions = $derived([
    { value: 'system' as const, label: t('settings.interfaceLanguageSystem') },
    { value: 'tr' as const, label: 'Türkçe' },
    { value: 'en' as const, label: 'English' },
    { value: 'zh' as const, label: '简体中文' },
    { value: 'pt' as const, label: 'Português (Brasil)' },
  ]);
  const startupInterfaceLanguage = untrack(() => view.values.interfaceLanguage);

  let templateDraft = $state('');
  let editingTemplate = $state(false);
  let choosingDirectory = $state(false);
  let pagesDraft = $state('');
  let editingPages = $state(false);
  const pageLines = $derived(
    pagesDraft
      .split('\n')
      .map((url) => url.trim())
      .filter(Boolean),
  );
  const pagesInvalid = $derived(pageLines.length > 20 || pageLines.some((url) => !webPageUrl(url)));

  const values = $derived(view.values);
  const languageChanged = $derived(values.interfaceLanguage !== startupInterfaceLanguage);
  const isCustom = $derived(values.searchEngine === 'custom');
  const engineOptions = $derived([
    ...view.engines.map((engine) => ({ value: engine.id, label: engine.label })),
    { value: 'custom' as const, label: t('settings.custom') },
  ]);
  const templateInvalid = $derived(isCustom && !!values.customSearchTemplate && !view.customTemplateValid);

  $effect(() => {
    if (!editingTemplate) templateDraft = values.customSearchTemplate ?? '';
  });
  $effect(() => {
    if (!editingPages) pagesDraft = values.startupUrls.join('\n');
  });

  function savePages(): void {
    if (pagesInvalid) return;
    editingPages = false;
    void update({ startupUrls: pageLines });
  }

  function commitTemplate(): void {
    editingTemplate = false;
    void update({ customSearchTemplate: templateDraft.trim() || null });
  }

  let transferring = $state(false);
  let transferMessage = $state('');

  async function transferSettings(mode: 'import' | 'export'): Promise<void> {
    transferring = true;
    try {
      const result = await api.transferSettings(mode);
      if (result === 'failed') transferMessage = t('settings.settingsFileFailed');
      else if (result === 'done')
        transferMessage = mode === 'import' ? t('settings.settingsImported') : t('settings.settingsExported');
    } finally {
      transferring = false;
    }
  }

  async function chooseDirectory(): Promise<void> {
    choosingDirectory = true;
    try {
      await chooseDownloadDirectory();
    } finally {
      choosingDirectory = false;
    }
  }
</script>

{#if section === 'general'}
  {#if !view.defaultBrowser}
    <div class="banner" role="note">
      <span class="label">
        <span>{t('settings.defaultBrowserNo')}</span>
        <span class="hint">{t('settings.defaultBrowserHint')}</span>
      </span>
      <Button variant="primary" onclick={makeDefault}>{t('settings.makeDefault')}</Button>
    </div>
  {/if}

  <h2>{t('settings.search')}</h2>
  <SettingRow title={t('settings.searchEngine')} hint={t('settings.searchEngineHint')} labelFor="engine">
    <Select
      id="engine"
      controlled
      options={engineOptions}
      value={values.searchEngine}
      onchange={(value) => update({ searchEngine: value })}
    />
  </SettingRow>
  {#if isCustom}
    <SettingRow title={t('settings.searchUrl')} hint={t('settings.searchUrlHint')} labelFor="engine-url" stacked>
      <TextField
        id="engine-url"
        type="url"
        spellcheck="false"
        autocomplete="off"
        placeholder={t('settings.searchUrlPlaceholder')}
        invalid={templateInvalid}
        bind:value={templateDraft}
        onfocus={() => (editingTemplate = true)}
        onchange={commitTemplate}
        onblur={() => (editingTemplate = false)}
      />
      {#if templateInvalid}
        <span class="error" role="alert">{t('settings.searchUrlError')}</span>
      {/if}
    </SettingRow>
  {/if}

  <h2>{t('settings.startup')}</h2>
  <SettingRow title={t('settings.whenBrowserOpens')} hint={t('settings.startupHint')}>
    <Select
      aria-label={t('settings.whenBrowserOpens')}
      controlled
      options={startupOptions}
      value={values.startupBehavior}
      onchange={(value) => update({ startupBehavior: value })}
    />
  </SettingRow>

  {#if values.startupBehavior === 'pages'}
    <SettingRow title={t('settings.startupUrls')} hint={t('settings.startupUrlsHint')} labelFor="startup-urls" stacked>
      <textarea
        id="startup-urls"
        class="field md"
        rows="4"
        maxlength="164000"
        bind:value={pagesDraft}
        aria-invalid={pagesInvalid}
        class:invalid={pagesInvalid}
        onfocus={() => (editingPages = true)}
        onchange={savePages}
        spellcheck="false"
        autocomplete="off"></textarea>
      {#if pagesInvalid}<span class="error" role="alert">{t('settings.pageUrlError')}</span>{/if}
    </SettingRow>
  {/if}

  {#if IS_MAC}
    <SettingRow title={t('settings.confirmQuit')} hint={t('settings.confirmQuitHint')}>
      <Switch
        label={t('settings.confirmQuit')}
        checked={values.confirmQuit}
        onchange={(checked) => update({ confirmQuit: checked })}
      />
    </SettingRow>
  {/if}

  <h2>{t('settings.downloads')}</h2>
  <SettingRow title={t('settings.downloadDirectory')} detail={view.downloadDirectory}>
    <Button variant="tonal" disabled={choosingDirectory} onclick={chooseDirectory}>
      {t('settings.changeDownloadDirectory')}
    </Button>
    {#if values.downloadDirectory}
      <Button variant="ghost" onclick={() => update({ downloadDirectory: null })}>
        {t('settings.resetDownloadDirectory')}
      </Button>
    {/if}
  </SettingRow>
  <SettingRow title={t('settings.askBeforeDownload')} hint={t('settings.askBeforeDownloadHint')}>
    <Switch
      label={t('settings.askBeforeDownload')}
      checked={values.askBeforeDownload}
      onchange={(checked) => update({ askBeforeDownload: checked })}
    />
  </SettingRow>
  {#if IS_MAC}
    <SettingRow title={t('settings.screenshotsInDownloads')} hint={t('settings.screenshotsInDownloadsHint')}>
      <Switch
        label={t('settings.screenshotsInDownloads')}
        checked={values.screenshotsInDownloads}
        onchange={(checked) => update({ screenshotsInDownloads: checked })}
      />
    </SettingRow>
  {/if}

  <h2>{t('settings.sync')}</h2>
  <SettingRow
    title={t('settings.syncFolder')}
    detail={values.syncFolder ?? undefined}
    hint={t('settings.syncFolderHint')}
  >
    <div class="actions">
      <Button variant="tonal" onclick={chooseSyncFolder}>
        {values.syncFolder ? t('settings.changeSyncFolder') : t('settings.chooseSyncFolder')}
      </Button>
      {#if values.syncFolder}
        <Button variant="ghost" onclick={() => update({ syncFolder: null })}>{t('settings.turnOffSync')}</Button>
      {/if}
    </div>
  </SettingRow>

  <PhoneLink />

  <h2>{t('settings.importData')}</h2>
  {#if IS_MAC}
    <SettingRow title={t('settings.importBrowser')} hint={t('settings.importBrowserHint')}>
      <Button variant="primary" onclick={() => api.showImportScreen()}>{t('settings.importEllipsis')}</Button>
    </SettingRow>
  {/if}
  <SettingRow title={t('settings.importBookmarks')} hint={t('settings.importBookmarksHint')}>
    <Button variant="tonal" onclick={() => api.showImportMenu('bookmarks')}>{t('settings.importEllipsis')}</Button>
  </SettingRow>
  <SettingRow title={t('settings.importHistory')} hint={t('settings.importHistoryHint')}>
    <Button variant="tonal" onclick={() => api.showImportMenu('history')}>{t('settings.importEllipsis')}</Button>
  </SettingRow>
  <SettingRow title={t('settings.settingsFile')} hint={transferMessage || t('settings.settingsFileHint')}>
    <div class="actions">
      <Button variant="tonal" disabled={transferring} onclick={() => transferSettings('import')}>
        {t('settings.importEllipsis')}
      </Button>
      <Button variant="tonal" disabled={transferring} onclick={() => transferSettings('export')}>
        {t('settings.exportEllipsis')}
      </Button>
    </div>
  </SettingRow>

  <h2>{t('settings.language')}</h2>
  <SettingRow
    title={t('settings.interfaceLanguage')}
    hint={t('settings.interfaceLanguageHint')}
    labelFor="interface-language"
  >
    <Select
      id="interface-language"
      controlled
      options={interfaceLanguageOptions}
      value={values.interfaceLanguage}
      onchange={(value) => update({ interfaceLanguage: value })}
    />
    {#if languageChanged}
      <Button variant="primary" onclick={() => api.relaunch()}>{t('settings.restartNow')}</Button>
    {/if}
  </SettingRow>
  <SettingRow title={t('settings.pageTranslation')} hint={t('settings.pageTranslationHint')}>
    <Switch
      label={t('settings.pageTranslation')}
      checked={values.pageTranslation}
      onchange={(checked) => update({ pageTranslation: checked })}
    />
  </SettingRow>
{:else}
  <h2>{t('settings.miniSection')}</h2>
  <SettingRow title={t('settings.miniWindow')} hint={t('settings.miniWindowHint')}>
    <Switch
      label={t('settings.miniWindow')}
      checked={values.miniWindow}
      onchange={(checked) => update({ miniWindow: checked })}
    />
  </SettingRow>
  <SettingRow title={t('settings.pictureInPicture')} hint={t('settings.pictureInPictureHint')}>
    <Switch
      label={t('settings.pictureInPicture')}
      checked={values.pictureInPicture}
      onchange={(checked) => update({ pictureInPicture: checked })}
    />
  </SettingRow>
{/if}

<style>
  .banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
    margin: 6px 0 4px;
    padding: 14px 16px;
    border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent);
    border-radius: var(--radius-xl);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }

  .actions {
    display: flex;
    gap: 8px;
  }

  #startup-urls {
    width: 100%;
    min-height: 88px;
    max-height: 280px;
    padding: 8px 10px;
    resize: vertical;
    box-sizing: border-box;
  }
</style>
