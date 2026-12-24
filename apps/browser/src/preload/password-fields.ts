import { ipcRenderer } from 'electron';
import { PageChannel, type SavedLoginsView, type SubmittedCredential } from '../shared/types.js';
import { selectLogin } from '../shared/login-selection.js';
import { setValue } from './autofill-fields.js';
import { anchorOf, pickerIsOpen, withPicker } from './field-picker.js';
import { createPickerButton, placePickerButton, stylePickerButton } from './picker-button.js';

const USERNAME_TYPES = new Set(['text', 'email', 'tel']);
const SUBMISSION_WATCH_MS = 10_000;
const SUBMISSION_POLL_MS = 100;
const FILL_WATCH_MS = 10_000;
const FILL_THROTTLE_MS = 100;

function hasToken(input: HTMLInputElement, token: string): boolean {
  return input.autocomplete.split(/\s+/).includes(token);
}

function isShown(input: HTMLInputElement): boolean {
  return input.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
}

function isFillable(input: HTMLInputElement): boolean {
  return input.isConnected && !input.disabled && !input.readOnly && isShown(input);
}

function passwordInputs(scope: ParentNode): HTMLInputElement[] {
  return [...scope.querySelectorAll<HTMLInputElement>('input[type="password"]')];
}

function usernameFor(scope: ParentNode, password: HTMLInputElement): string {
  const inputs = [...scope.querySelectorAll<HTMLInputElement>('input')].filter((input) => input.value.trim());
  const tagged = inputs.find((input) => hasToken(input, 'username'));
  if (tagged) return tagged.value;
  const before = inputs.slice(0, inputs.indexOf(password) + 1).filter((input) => USERNAME_TYPES.has(input.type));
  return before.at(-1)?.value ?? '';
}

function submittedPassword(scope: ParentNode): HTMLInputElement | null {
  const passwords = passwordInputs(scope).filter((input) => input.value);
  return passwords.find((input) => hasToken(input, 'new-password')) ?? passwords[0] ?? null;
}

let submissionWatch = 0;

function watchForSuccess(password: HTMLInputElement): void {
  clearInterval(submissionWatch);
  const startedAt = performance.now();
  submissionWatch = window.setInterval(() => {
    if (performance.now() - startedAt > SUBMISSION_WATCH_MS) {
      clearInterval(submissionWatch);
      return;
    }
    const formGone = !(password.isConnected && isShown(password)) && !passwordInputs(document).some(isShown);
    if (!formGone) return;
    clearInterval(submissionWatch);
    ipcRenderer.send(PageChannel.credentialAccepted);
  }, SUBMISSION_POLL_MS);
}

function reportCredential(scope: ParentNode): void {
  const password = submittedPassword(scope);
  if (!password) return;
  const credential: SubmittedCredential = { username: usernameFor(scope, password), password: password.value };
  ipcRenderer.send(PageChannel.credentialSubmitted, credential);
  watchForSuccess(password);
}

interface LoginFields {
  username: HTMLInputElement | null;
  password: HTMLInputElement;
}

function loginFields(target?: HTMLInputElement): LoginFields | null {
  const scope = target?.form ?? document;
  const password =
    target?.type === 'password'
      ? target
      : passwordInputs(scope).find((input) => isFillable(input) && !hasToken(input, 'new-password'));
  if (!password || !isFillable(password) || hasToken(password, 'new-password')) return null;
  const form = password.form ?? document;
  if (passwordInputs(form).filter(isShown).length !== 1) return null;
  const inputs = [...form.querySelectorAll<HTMLInputElement>('input')].filter(
    (input) => input.isConnected && !input.disabled && isShown(input),
  );
  const username =
    inputs.find((input) => hasToken(input, 'username')) ??
    inputs
      .slice(0, inputs.indexOf(password))
      .filter((input) => USERNAME_TYPES.has(input.type))
      .at(-1) ??
    null;
  return { username, password };
}

let savedLogins: Promise<SavedLoginsView> | null = null;
const filledPasswords = new WeakSet<HTMLInputElement>();
let pickerHost: HTMLElement | null = null;
let pickerButton: HTMLButtonElement | null = null;
let pickerFields: LoginFields | null = null;
let pickerMode: 'login' | 'generate' = 'login';
let picking = false;
let pickerObserver: ResizeObserver | null = null;

function currentLogins(): Promise<SavedLoginsView> {
  return (savedLogins ??= (ipcRenderer.invoke(PageChannel.savedLogins) as Promise<SavedLoginsView>).catch(() => ({
    choices: [],
    chooseLabel: '',
  })));
}

function positionPicker(): void {
  if (!pickerHost || !pickerFields) return;
  placePickerButton(pickerHost, isFillable(pickerFields.password) ? pickerFields.password : null);
}

function showPicker(fields: LoginFields, label: string, mode: 'login' | 'generate' = 'login'): void {
  pickerMode = mode;
  if (pickerFields?.password !== fields.password) {
    pickerObserver?.disconnect();
    pickerObserver = new ResizeObserver(positionPicker);
    pickerObserver.observe(fields.password);
  }
  pickerFields = fields;
  if (!pickerHost)
    ({ host: pickerHost, button: pickerButton } = createPickerButton(() => void pickFromButton(), positionPicker));
  pickerHost.toggleAttribute('data-yalqen-login-picker', mode === 'login');
  pickerHost.toggleAttribute('data-yalqen-password-generator', mode === 'generate');
  stylePickerButton(pickerButton!, mode === 'generate' ? 'sparkle' : 'key');
  pickerButton!.ariaLabel = label;
  pickerButton!.title = label;
  positionPicker();
}

function hidePicker(): void {
  pickerObserver?.disconnect();
  pickerFields = null;
  if (pickerHost) placePickerButton(pickerHost, null);
}

async function pickFromButton(): Promise<void> {
  if (picking || !pickerFields) return;
  picking = true;
  pickerButton!.disabled = true;
  try {
    if (pickerMode === 'generate') await fillGenerated(pickerFields.password);
    else await chooseLogin(pickerFields, pickerButton!);
  } catch {
  } finally {
    picking = false;
    pickerButton!.disabled = false;
  }
}

async function fillGenerated(password: HTMLInputElement): Promise<void> {
  const before = generationFields(password);
  if (!before) return;
  const values = before.inputs.map((input) => input.value);
  const generated = (await ipcRenderer.invoke(PageChannel.generatePassword, before.length)) as string | null;
  const current = generationFields(password);
  if (
    !generated ||
    !current ||
    current.password !== password ||
    current.length !== before.length ||
    current.inputs.length !== before.inputs.length ||
    current.inputs.some((input, index) => input !== before.inputs[index] || input.value !== values[index])
  )
    return;
  for (const input of current.inputs) setValue(input, generated);
}

async function openLoginChoice(fields: LoginFields, anchor: Element): Promise<void> {
  if (picking || pickerIsOpen()) return;
  picking = true;
  try {
    await chooseLogin(fields, anchor);
  } catch {
  } finally {
    picking = false;
  }
}

async function chooseLogin(fields: LoginFields, anchor: Element): Promise<void> {
  const password = fields.password.value;
  const filterField = fields.username && !fields.username.readOnly ? fields.username : null;
  const login = (await withPicker(
    () =>
      ipcRenderer.invoke(
        PageChannel.chooseSavedLogin,
        anchorOf(anchor, anchor === pickerButton),
        filterField?.value ?? '',
      ),
    [fields.username, fields.password, pickerHost].filter((field) => field !== null),
    filterField,
  )) as SubmittedCredential | null;
  if (
    !login ||
    !isFillable(fields.password) ||
    fields.password.value !== password ||
    (fields.username &&
      (!fields.username.isConnected ||
        fields.username.disabled ||
        !isShown(fields.username) ||
        (fields.username.readOnly && fields.username.value.trim() !== login.username)))
  )
    return;
  if (fields.username && !fields.username.readOnly) setValue(fields.username, login.username);
  setValue(fields.password, login.password);
  filledPasswords.add(fields.password);
}

function generationFields(
  target?: HTMLInputElement,
): { password: HTMLInputElement; inputs: HTMLInputElement[]; length: number } | null {
  const scope = target?.form ?? document;
  const password =
    target?.type === 'password' && hasToken(target, 'new-password')
      ? target
      : passwordInputs(scope).find((input) => hasToken(input, 'new-password') && isFillable(input));
  if (!password || !isFillable(password)) return null;
  const inputs = passwordInputs(password.form ?? document).filter(
    (input) => hasToken(input, 'new-password') && isFillable(input),
  );
  const minimum = Math.max(12, ...inputs.map((input) => input.minLength));
  const maximum = Math.min(128, ...inputs.map((input) => (input.maxLength < 0 ? 128 : input.maxLength)));
  if (minimum > maximum || maximum < 12) return null;
  return { password, inputs, length: Math.max(minimum, Math.min(20, maximum)) };
}

// Page scripts can read a filled password, so it waits for a real click or Tab on a login field. Focus is not enough
// because a script can move it. Keyup is not safe either: its target follows focus moved during keydown.
function fillFromGesture(event: Event): void {
  if (!event.isTrusted || !(event.target instanceof Element)) return;
  const field = event.target instanceof HTMLInputElement ? event.target : event.target.closest('label')?.control;
  if (!(field instanceof HTMLInputElement)) return;
  savedLogins = null;
  void fillLogin(field, true, event.type === 'pointerdown');
}

async function fillLogin(target?: HTMLInputElement, byUser = false, openChoice = false): Promise<void> {
  target ??= document.activeElement instanceof HTMLInputElement ? document.activeElement : undefined;
  const generation = generationFields(target);
  if (generation) {
    const { generateLabel } = await currentLogins();
    const current = generationFields(generation.password);
    if (generateLabel && current?.password === generation.password)
      showPicker({ username: null, password: generation.password }, generateLabel, 'generate');
    else if (!generateLabel) hidePicker();
    return;
  }
  const before = loginFields(target);
  if (!before) return hidePicker();
  const { choices, chooseLabel } = await currentLogins();
  const fields = loginFields(before.password);
  if (!fields || fields.password !== before.password) return;
  if (choices.length === 0) {
    if (pickerMode === 'login') hidePicker();
    return;
  }
  showPicker(fields, chooseLabel);
  if (!byUser || fields.password.value || filledPasswords.has(fields.password)) return;
  if (target !== fields.password && target !== fields.username) return;
  const typed = fields.username?.value;
  const choice = selectLogin(choices, typed ?? '');
  if (!choice) {
    if (openChoice) await openLoginChoice(fields, target);
    return;
  }
  const login = (await ipcRenderer
    .invoke(PageChannel.fillSavedLogin, choice.id)
    .catch(() => null)) as SubmittedCredential | null;
  if (
    !login ||
    !isFillable(fields.password) ||
    fields.password.value ||
    filledPasswords.has(fields.password) ||
    fields.username?.value !== typed
  )
    return;
  if (fields.username && !fields.username.value.trim()) setValue(fields.username, login.username);
  setValue(fields.password, login.password);
  filledPasswords.add(fields.password);
}

export function setupPasswordFields(): void {
  let fillTimer = 0;
  let hasPasswordFields = false;
  const scheduleFill = () => {
    if (fillTimer) return;
    fillTimer = window.setTimeout(() => {
      fillTimer = 0;
      hasPasswordFields = document.querySelector('input[type="password"]') !== null;
      void fillLogin();
    }, FILL_THROTTLE_MS);
  };
  window.addEventListener(
    'DOMContentLoaded',
    () => {
      hasPasswordFields = document.querySelector('input[type="password"]') !== null;
      void fillLogin();
      const observer = new MutationObserver((records) => {
        if (
          hasPasswordFields ||
          records.some((record) =>
            record.type === 'attributes'
              ? record.target instanceof HTMLInputElement && record.target.type === 'password'
              : Array.from(record.addedNodes).some(
                  (node) =>
                    node instanceof Element &&
                    (node.matches('input[type="password"]') || node.querySelector('input[type="password"]') !== null),
                ),
          )
        )
          scheduleFill();
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['type', 'autocomplete'],
      });
      window.setTimeout(() => observer.disconnect(), FILL_WATCH_MS);
    },
    { once: true },
  );
  document.addEventListener(
    'focusin',
    (event) => {
      if (!(event.target instanceof HTMLInputElement)) return;
      if (event.isTrusted) savedLogins = null;
      void fillLogin(event.target);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'ArrowDown' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const fields = pickerFields;
      const field = event.target;
      if (!event.isTrusted || pickerMode !== 'login' || !fields || pickerHost?.hidden) return;
      if ((field !== fields.password && field !== fields.username) || fields.password.value) return;
      event.preventDefault();
      void openLoginChoice(fields, field === fields.password ? fields.password : fields.username!);
    },
    { capture: true },
  );
  document.addEventListener('pointerdown', fillFromGesture, { capture: true, passive: true });
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) fillFromGesture(event);
    },
    { capture: true },
  );
  document.addEventListener(
    'submit',
    (event) => {
      if (event.isTrusted && event.target instanceof HTMLFormElement) reportCredential(event.target);
    },
    { capture: true },
  );
  document.addEventListener(
    'click',
    (event) => {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const button = event.target.closest('button, input[type="submit"], [role="button"]');
      if (button) reportCredential(button.closest('form') ?? document);
    },
    { capture: true },
  );
  document.addEventListener(
    'keydown',
    (event) => {
      if (!event.isTrusted || event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
      if (event.target.type === 'password' || USERNAME_TYPES.has(event.target.type)) {
        reportCredential(event.target.form ?? document);
      }
    },
    { capture: true },
  );
}
