import { ipcRenderer } from 'electron';
import { PageChannel, type SavedLoginsView, type SubmittedCredential } from '../shared/types.js';
import { selectLogin } from '../shared/login-selection.js';
import { anchorOf, pickerIsOpen, stylePickerButton, withPicker } from './autofill.js';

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

function setValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

let savedLogins: Promise<SavedLoginsView> | null = null;
const filledPasswords = new WeakSet<HTMLInputElement>();
let pickerHost: HTMLElement | null = null;
let pickerButton: HTMLButtonElement | null = null;
let pickerFields: LoginFields | null = null;
let pickerMode: 'login' | 'generate' = 'login';
let picking = false;
let pickerObserver: ResizeObserver | null = null;

function positionPicker(): void {
  if (!pickerHost || !pickerFields) return;
  const input = pickerFields.password;
  const rect = input.getBoundingClientRect();
  pickerHost.hidden =
    !isFillable(input) || rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
  pickerHost.style.setProperty('display', pickerHost.hidden ? 'none' : 'block', 'important');
  pickerHost.style.setProperty('left', `${Math.max(0, Math.min(rect.right + 6, innerWidth - 32))}px`, 'important');
  pickerHost.style.setProperty(
    'top',
    `${Math.max(0, Math.min(rect.top + (rect.height - 28) / 2, innerHeight - 28))}px`,
    'important',
  );
}

function showPicker(fields: LoginFields, label: string, mode: 'login' | 'generate' = 'login'): void {
  pickerMode = mode;
  if (pickerFields?.password !== fields.password) {
    pickerObserver?.disconnect();
    pickerObserver = new ResizeObserver(positionPicker);
    pickerObserver.observe(fields.password);
  }
  pickerFields = fields;
  if (!pickerHost) {
    pickerHost = document.createElement('div');
    pickerHost.dataset.yalqenLoginPicker = '';
    pickerHost.style.cssText =
      'all: initial !important; position: fixed !important; z-index: 2147483647 !important; width: 28px !important; height: 28px !important;';
    const shadow = pickerHost.attachShadow({ mode: 'closed' });
    pickerButton = document.createElement('button');
    pickerButton.type = 'button';
    pickerButton.addEventListener('click', async (event) => {
      if (!event.isTrusted || picking || !pickerFields) return;
      const fields = pickerFields;
      const mode = pickerMode;
      const generation = mode === 'generate' ? generationFields(fields.password) : null;
      const values = generation?.inputs.map((input) => input.value);
      picking = true;
      pickerButton!.disabled = true;
      try {
        if (mode === 'generate') {
          if (!generation) return;
          const generated = (await ipcRenderer.invoke(PageChannel.generatePassword, generation.length)) as
            string | null;
          const current = generationFields(fields.password);
          if (
            !generated ||
            !current ||
            current.password !== fields.password ||
            current.length !== generation.length ||
            current.inputs.length !== generation.inputs.length ||
            current.inputs.some((input, index) => input !== generation.inputs[index] || input.value !== values?.[index])
          )
            return;
          for (const input of current.inputs) setValue(input, generated);
          return;
        }
        await chooseLogin(fields, pickerButton!);
      } catch {
      } finally {
        picking = false;
        if (pickerButton) pickerButton.disabled = false;
      }
    });
    shadow.append(pickerButton);
    document.documentElement.append(pickerHost);
    document.addEventListener('scroll', positionPicker, { capture: true, passive: true });
    window.addEventListener('resize', positionPicker, { passive: true });
  }
  delete pickerHost!.dataset.yalqenLoginPicker;
  delete pickerHost!.dataset.yalqenPasswordGenerator;
  if (mode === 'login') pickerHost!.dataset.yalqenLoginPicker = '';
  else pickerHost!.dataset.yalqenPasswordGenerator = '';
  stylePickerButton(pickerButton!, mode === 'generate' ? 'sparkle' : 'key');
  pickerButton!.ariaLabel = label;
  pickerButton!.title = label;
  positionPicker();
}

function hidePicker(): void {
  pickerObserver?.disconnect();
  pickerFields = null;
  if (!pickerHost) return;
  pickerHost.hidden = true;
  pickerHost.style.setProperty('display', 'none', 'important');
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
    savedLogins ??= (ipcRenderer.invoke(PageChannel.savedLogins) as Promise<SavedLoginsView>).catch(() => ({
      choices: [],
      chooseLabel: '',
    }));
    const { generateLabel } = await savedLogins;
    const current = generationFields(generation.password);
    if (generateLabel && current?.password === generation.password)
      showPicker({ username: null, password: generation.password }, generateLabel, 'generate');
    else if (!generateLabel) hidePicker();
    return;
  }
  const before = loginFields(target);
  if (!before) {
    if (pickerHost) {
      pickerHost.hidden = true;
      pickerHost.style.setProperty('display', 'none', 'important');
    }
    return;
  }
  savedLogins ??= (ipcRenderer.invoke(PageChannel.savedLogins) as Promise<SavedLoginsView>).catch(() => ({
    choices: [],
    chooseLabel: '',
  }));
  const { choices, chooseLabel } = await savedLogins;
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
