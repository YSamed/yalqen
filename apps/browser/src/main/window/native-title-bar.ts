import { nativeTheme, type BaseWindow } from 'electron';

export const windowBackground = () => (nativeTheme.shouldUseDarkColors ? '#1e1f21' : '#f5f5f7');

// Electron paints the system accent color on a native title bar, but the title text only follows the app theme.
// With a dark accent and the light theme both are dark, so the bar takes the theme's own color.
export function themeNativeTitleBar(window: BaseWindow): void {
  if (process.platform !== 'win32') return;
  const apply = () => window.setAccentColor(windowBackground());
  apply();
  nativeTheme.on('updated', apply);
  window.once('closed', () => nativeTheme.off('updated', apply));
}
