import type { WebContents } from 'electron';
import { buildSearchUrl, resolveSearchEngine } from './search.js';

const CHATGPT_WORLD_ID = 1070;
const CHATGPT_ORIGIN = 'https://chatgpt.com';

const pending = new WeakMap<WebContents, string>();

export function chatgptPrompt(input: string, url: string): string | null {
  const prompt = input.trim();
  return prompt !== '' && url === buildSearchUrl(resolveSearchEngine('chatgpt', null), prompt) ? prompt : null;
}

// Signed-in ChatGPT only fills the composer from ?q=, signed-out ChatGPT also sends it. The composer must
// hold the prompt unchanged for a moment, so a prompt that ChatGPT or the user sends is not sent twice.
export const sendPromptScript = (prompt: string) => `new Promise((resolve) => {
  const clean = (text) => text.replace(/[\\s\\u200b\\ufeff]+/g, ' ').trim();
  const prompt = clean(${JSON.stringify(prompt)});
  const started = Date.now();
  let filledAt = 0;
  const finish = (sent) => {
    clearInterval(timer);
    resolve(sent);
  };
  const timer = setInterval(() => {
    if (location.pathname !== '/' || Date.now() - started > 15000) return finish(false);
    const composer = document.querySelector('#prompt-textarea, form .ProseMirror[contenteditable="true"]');
    if (!composer || clean(composer.value ?? composer.innerText) !== prompt) {
      if (filledAt) finish(false);
      return;
    }
    filledAt ||= Date.now();
    if (Date.now() - filledAt < 600) return;
    const button = document.querySelector('#composer-submit-button, button[data-testid="send-button"]');
    if (button && !button.disabled && button.ariaDisabled !== 'true') button.click();
    else if (Date.now() - filledAt < 3000) return;
    else composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    finish(true);
  }, 100);
})`;

export function sendChatgptPrompt(contents: WebContents, prompt: string): void {
  const waiting = pending.has(contents);
  pending.set(contents, prompt);
  if (waiting) return;
  contents.once('did-navigate', (_event, url) => {
    const query = pending.get(contents);
    pending.delete(contents);
    if (query === undefined || new URL(url).origin !== CHATGPT_ORIGIN) return;
    const send = () =>
      contents.executeJavaScriptInIsolatedWorld(CHATGPT_WORLD_ID, [{ code: sendPromptScript(query) }], true);
    // The first visit can reload the page, which removes the running script.
    send()
      .catch(() => {
        if (!contents.isDestroyed() && contents.getURL().startsWith(`${CHATGPT_ORIGIN}/`)) return send();
      })
      .catch(() => {});
  });
}
