export const ACTIVATION_MS = 5000;

export function isActivation(inputType: string): boolean {
  return ['mouseDown', 'mouseUp', 'rawKeyDown', 'keyDown', 'touchEnd', 'gestureTap'].includes(inputType);
}

export function mayOpenWindow(activatedAt: number, now: number, allowedForSite: boolean): boolean {
  return allowedForSite || (activatedAt > 0 && now - activatedAt <= ACTIVATION_MS);
}

export function opensInPlace(url: string): boolean {
  return /^(https?:|about:blank$)/i.test(url);
}

export function isPeekable(url: string): boolean {
  return /^https?:/i.test(url);
}

export function opensPeek(disposition: string, features: string, url: string): boolean {
  return disposition === 'new-window' && features === '' && isPeekable(url);
}

// A window with its own size is a script's popup, such as a sign-in page, and needs its opener to answer to.
export function opensPopup(disposition: string, features: string, url: string): boolean {
  return disposition === 'new-window' && features !== '' && opensInPlace(url);
}
