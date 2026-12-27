<script lang="ts">
  import type { SettingsValues, SettingsView } from '../../shared/types';
  import { t } from '../../shared/i18n';
  import { ACCENT_COLORS, accentHex, type AccentColorId } from '../../shared/accent';
  import {
    CHARCOAL,
    frameAccent,
    followingAccent,
    followsAccent,
    readableFrameAmount,
    withAccent,
    withWindowColors,
    type FrameTheme,
  } from '../../shared/frame-theme';
  import { DEFAULT_SPACE_ID, type SpaceView } from '../../shared/workspaces';
  import AccentPicker from '../ui/AccentPicker.svelte';
  import Button from '../ui/Button.svelte';
  import Icon, { type IconName } from '../ui/Icon.svelte';
  import IconButton from '../ui/IconButton.svelte';
  import Select from '../ui/Select.svelte';
  import TextField from '../ui/TextField.svelte';
  import SettingRow from './SettingRow.svelte';
  import SpaceRules from './SpaceRules.svelte';

  type DataPage = 'privacy' | 'passwords';
  type Page = DataPage | 'profiles' | `profile:${string}`;

  let {
    settings,
    update,
    profile = null,
    open,
    showData,
  }: {
    settings: SettingsView;
    update: (patch: Partial<SettingsValues>) => Promise<void>;
    profile?: string | null;
    open: (page: Page) => void;
    showData: (page: DataPage, space: string) => void;
  } = $props();

  const api = window.yalqenSettings;
  let busy = $state(false);
  let failed = $state(false);
  let refusedHex = $state(0);

  const edited = $derived(profile === null ? undefined : settings.spaces.find((space) => space.id === profile));
  const names = $derived(new Map(settings.spaces.map((space) => [space.id, space.name])));

  const colorOf = (space: SpaceView) =>
    space.id === DEFAULT_SPACE_ID
      ? accentHex(settings.values.accentColor)
      : frameAccent(space.theme, accentHex(settings.values.accentColor));
  // A profile from before window colors kept its accent in the first frame color, which may not be in the palette.
  const colorId = (space: SpaceView): AccentColorId =>
    ACCENT_COLORS.find(({ hex }) => hex === colorOf(space))?.id ?? settings.values.accentColor;

  // Spaces that share one data profile share cookies and sign-ins, like linked profiles.
  const shareOf = (id: string) => settings.spaceShares.find((share) => share.spaceIds.includes(id));
  const shareValue = (id: string) => {
    const share = shareOf(id);
    if (!share) return 'common';
    return share.spaceIds.length === 1 ? 'own' : share.id;
  };
  const shareOptions = (id: string) => [
    { value: 'own', label: t('profiles.dataOwn') },
    { value: 'common', label: t('profiles.dataCommon') },
    ...settings.spaceShares
      .filter((share) => share.spaceIds.some((spaceId) => spaceId !== id))
      .map((share) => ({
        value: share.id,
        label: t('profiles.dataSharedWith', {
          names: share.spaceIds
            .filter((spaceId) => spaceId !== id)
            .map((spaceId) => names.get(spaceId) ?? '')
            .join(', '),
        }),
      })),
  ];

  async function run(...args: Parameters<typeof api.spaceAction>): Promise<string | null> {
    busy = true;
    try {
      const result = await api.spaceAction(...args);
      failed = result === null && args[0] !== 'remove';
      return result;
    } finally {
      busy = false;
    }
  }

  const frameOf = (space: SpaceView) =>
    space.id === DEFAULT_SPACE_ID ? settings.values.frameTheme : (space.theme ?? settings.values.frameTheme);

  // Other profiles store their accent beside the frame, so a window color never changes it. The stored accent is
  // always a palette color: an older first frame color outside the palette would be dropped and leave the window
  // color as the accent.
  function saveTheme(space: SpaceView, theme: FrameTheme): void {
    if (space.id === DEFAULT_SPACE_ID) void update({ frameTheme: theme });
    else void api.setSpaceTheme(space.id, $state.snapshot({ ...theme, accent: accentHex(colorId(space)) }));
  }

  function setIntensity(space: SpaceView, intensity: number): void {
    saveTheme(space, { ...frameOf(space), intensity });
  }

  // Changes only the accent: a window color the user chose stays until they choose another.
  function setColor(space: SpaceView, id: AccentColorId): void {
    const theme = withAccent(frameOf(space), colorOf(space), accentHex(id));
    if (space.id === DEFAULT_SPACE_ID) void update({ accentColor: id, frameTheme: theme });
    else void api.setSpaceTheme(space.id, $state.snapshot({ ...theme, accent: accentHex(id) }));
  }

  const ownWindowColor = (space: SpaceView) => !followsAccent(frameOf(space), colorOf(space));

  function setWindowColors(space: SpaceView, colors: string[]): void {
    saveTheme(space, withWindowColors(frameOf(space), colors, colorOf(space)));
  }

  function setWindowColor(space: SpaceView, index: number, value: string): boolean {
    const hex = value.trim().toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(hex)) return false;
    setWindowColors(
      space,
      frameOf(space).colors.map((color, at) => (at === index ? hex : color)),
    );
    return true;
  }

  function addWindowColor(space: SpaceView): void {
    const { colors } = frameOf(space);
    if (colors.length < 3) setWindowColors(space, [...colors, colors.at(-1)!]);
  }

  function removeWindowColor(space: SpaceView, index: number): void {
    const { colors } = frameOf(space);
    if (colors.length > 1) setWindowColors(space, colors.toSpliced(index, 1));
  }

  // readableFrameAmount lowers the mix when the sidebar text would stop being readable; say where that happens.
  function softenedIn(space: SpaceView): string {
    const { colors, intensity } = frameOf(space);
    return (['light', 'dark'] as const)
      .filter((scheme) => readableFrameAmount(colors, intensity, scheme) < intensity)
      .map((scheme) => t(scheme === 'light' ? 'settings.themeLight' : 'settings.themeDark'))
      .join(', ');
  }

  const textureOptions = $derived([
    { value: 'none' as const, label: t('settings.windowTextureNone') },
    { value: 'grain' as const, label: t('settings.windowTextureGrain') },
    { value: 'dots' as const, label: t('settings.windowTextureDots') },
  ]);

  // A space's own data lives under its id, so switching back to "own" finds the same passwords again.
  function share(id: string, value: string): void {
    if (value === shareValue(id)) return;
    const own = id === DEFAULT_SPACE_ID ? 'new' : id;
    void run('share', id, value === 'common' ? null : value === 'own' ? own : value);
  }

  async function rename(space: SpaceView, input: HTMLInputElement): Promise<void> {
    if (input.value.trim() === space.name) return;
    if (!(await run('rename', space.id, input.value))) input.value = space.name;
  }

  async function create(): Promise<void> {
    const id = await run('create');
    if (id) open(`profile:${id}`);
  }

  async function remove(id: string): Promise<void> {
    if (await run('remove', id)) open('profiles');
  }
</script>

{#snippet dataRow(icon: IconName, tone: string, label: string, page: DataPage)}
  <button type="button" class="row link" onclick={() => edited && showData(page, edited.id)}>
    <span class="identity">
      <span class="tile" style:background={tone}><Icon name={icon} size={14} /></span>
      {label}
    </span>
    <span class="trail"><Icon name="external" size={14} /></span>
  </button>
{/snippet}

{#if failed}<p class="error" role="alert">{t('spaces.failed')}</p>{/if}

{#if edited}
  <div class="row">
    <label class="label" for="profile-name">{t('profiles.name')}</label>
    {#key edited.id}
      <TextField
        id="profile-name"
        value={edited.name}
        maxlength={80}
        autocomplete="off"
        disabled={busy || edited.id === DEFAULT_SPACE_ID}
        onchange={(event: Event) => rename(edited, event.currentTarget as HTMLInputElement)}
      />
    {/key}
  </div>
  <div class="row">
    <span class="label">{t('settings.themeColor')}</span>
    <AccentPicker label={t('settings.themeColor')} value={colorId(edited)} onchange={(id) => setColor(edited, id)} />
  </div>

  <h2>{t('settings.windowColor')}</h2>
  <div class="row">
    <span class="label">
      {t('settings.windowColorSource')}
      <span class="hint">
        {ownWindowColor(edited) ? t('settings.windowColorOwn') : t('settings.windowColorFollows')}
      </span>
    </span>
    <span class="controls">
      <Button variant="surface" onclick={() => setWindowColors(edited, [CHARCOAL])}>
        {t('settings.windowColorCharcoal')}
      </Button>
      {#if ownWindowColor(edited)}
        <Button variant="ghost" onclick={() => saveTheme(edited, followingAccent(frameOf(edited), colorOf(edited)))}>
          {t('settings.windowColorFollow')}
        </Button>
      {/if}
    </span>
  </div>
  {#each frameOf(edited).colors as color, index (`${edited.id}:${index}`)}
    <div class="row">
      <label class="label" for="window-color-{index}">{t('settings.windowColorStop', { number: index + 1 })}</label>
      <span class="controls">
        <input
          id="window-color-{index}"
          class="swatch"
          type="color"
          value={color}
          onchange={(event) => setWindowColor(edited, index, event.currentTarget.value)}
        />
        <!-- A refused code recreates the field, because its own bound value would keep the typed text. -->
        {#key `${color}:${refusedHex}`}
          <TextField
            class="hex"
            value={color}
            maxlength={7}
            spellcheck={false}
            autocomplete="off"
            aria-label={t('settings.windowColorHex', { number: index + 1 })}
            onchange={(event: Event) => {
              if (!setWindowColor(edited, index, (event.currentTarget as HTMLInputElement).value)) refusedHex++;
            }}
          />
        {/key}
        {#if frameOf(edited).colors.length > 1}
          <IconButton
            icon="close"
            size="sm"
            label={t('settings.windowColorRemove', { number: index + 1 })}
            onclick={() => removeWindowColor(edited, index)}
          />
        {/if}
      </span>
    </div>
  {/each}
  {#if frameOf(edited).colors.length < 3}
    <div class="row">
      <span class="label">
        {t('settings.windowColorGradient')}
        <span class="hint">{t('settings.windowColorGradientHint')}</span>
      </span>
      <Button variant="surface" icon="plus" onclick={() => addWindowColor(edited)}>
        {t('settings.windowColorAdd')}
      </Button>
    </div>
  {/if}
  <SettingRow title={t('settings.themeIntensity')} hint={t('settings.themeIntensityHint')} labelFor="theme-intensity">
    <input
      id="theme-intensity"
      type="range"
      min="0"
      max="100"
      value={frameOf(edited).intensity}
      onchange={(event) => setIntensity(edited, event.currentTarget.valueAsNumber)}
    />
  </SettingRow>
  {#if softenedIn(edited)}
    <p class="hint softened" role="status">{t('settings.windowColorSoftened', { themes: softenedIn(edited) })}</p>
  {/if}
  <div class="row">
    <span class="label">{t('settings.windowTexture')}</span>
    <Select
      variant="ghost"
      options={textureOptions}
      value={frameOf(edited).texture}
      aria-label={t('settings.windowTexture')}
      onchange={(texture) => saveTheme(edited, { ...frameOf(edited), texture })}
    />
  </div>
  {#if frameOf(edited).texture !== 'none'}
    <SettingRow title={t('settings.windowTextureStrength')} labelFor="texture-strength">
      <input
        id="texture-strength"
        type="range"
        min="0"
        max="100"
        value={frameOf(edited).textureStrength}
        onchange={(event) =>
          saveTheme(edited, { ...frameOf(edited), textureStrength: event.currentTarget.valueAsNumber })}
      />
    </SettingRow>
  {/if}

  <h2>{t('profiles.data')}</h2>
  <div class="row">
    <span class="label">
      {t('profiles.dataSharing')}
      <span class="hint">{t('profiles.dataSharingHint')}</span>
    </span>
    <Select
      variant="ghost"
      options={shareOptions(edited.id)}
      value={shareValue(edited.id)}
      aria-label={t('profiles.dataSharing')}
      onchange={(value) => share(edited.id, value)}
    />
  </div>
  {@render dataRow('lock', '#0a84ff', t('profiles.dataPrivacy'), 'privacy')}
  {@render dataRow('key', '#30b350', t('profiles.dataPasswords'), 'passwords')}
  {@render dataRow('card', '#e0a800', t('profiles.dataCards'), 'passwords')}
  {@render dataRow('bell', '#f2792b', t('profiles.dataNotifications'), 'privacy')}

  <div class="actions">
    <Button variant="surface" onclick={() => open('privacy')}>{t('profiles.clearData')}</Button>
    <Button
      variant="danger"
      disabled={busy || edited.id === DEFAULT_SPACE_ID}
      title={edited.id === DEFAULT_SPACE_ID ? t('profiles.originalHint') : undefined}
      onclick={() => remove(edited.id)}
    >
      {t('profiles.removeEllipsis')}
    </Button>
  </div>
{:else}
  <h2>{t('settings.paneProfiles')}</h2>
  <ul>
    {#each settings.spaces as space (space.id)}
      <li class="row">
        <button type="button" class="link" onclick={() => open(`profile:${space.id}`)}>
          <span class="identity">
            <span class="dot" style:background={colorOf(space)}></span>
            {#if space.icon}<span>{space.icon}</span>{/if}
            <strong>{space.name}</strong>
          </span>
          <span class="trail"><Icon name="forward" size={14} /></span>
        </button>
      </li>
    {/each}
  </ul>
  <div class="actions start">
    <Button variant="tonal" icon="plus" disabled={busy} onclick={create}>{t('profiles.createEllipsis')}</Button>
  </div>

  <SpaceRules view={settings} {update} />
{/if}

<style>
  ul {
    list-style: none;
    padding: 0;
    margin: 0;
  }
  li.row.row {
    padding: 0;
  }
  .link {
    display: flex;
    flex: 1;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 42px;
    padding: 7px 20px;
    border: 0;
    border-radius: inherit;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-align: start;
  }
  button.row.link {
    width: 100%;
  }
  .link:hover:not(:disabled) {
    background: color-mix(in srgb, var(--text) 4%, transparent);
  }
  .identity {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  strong {
    overflow: hidden;
    font-weight: var(--weight-regular);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .dot {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: var(--radius-round);
  }
  .tile {
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border-radius: var(--radius-sm);
    color: #fff;
  }
  .trail {
    display: inline-flex;
    color: var(--text-muted);
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 10px;
  }
  .actions.start {
    justify-content: flex-start;
  }
  .controls {
    display: flex;
    align-items: center;
    gap: var(--space-4);
  }
  .swatch {
    width: var(--control-md);
    height: var(--control-md);
    padding: 0;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: transparent;
  }
  .controls :global(.hex) {
    width: calc(var(--space-40) + var(--space-8));
    font-family: var(--font-mono);
  }
  .softened {
    margin: var(--space-3) var(--space-5) 0;
  }
</style>
