import { nativeImage } from 'electron';
import type { AgentChatImage } from '../../shared/agent.js';
import type { ResponsiveScanViewport } from '../../shared/responsive-scan.js';
import { chatImage } from './visual-capture.js';

interface CaptureContents {
  debugger: { sendCommand(method: string, params?: Record<string, unknown>): Promise<unknown> };
}

export async function captureResponsiveScreenshot(
  contents: CaptureContents,
  viewport: ResponsiveScanViewport,
): Promise<AgentChatImage> {
  const result = (await contents.debugger.sendCommand('Page.captureScreenshot', {
    format: 'jpeg',
    quality: 85,
    fromSurface: true,
    captureBeyondViewport: true,
    clip: { x: 0, y: 0, width: viewport.width, height: viewport.height, scale: 1 },
  })) as { data?: unknown };
  if (typeof result.data !== 'string' || result.data.length > 16 * 1024 * 1024)
    throw new Error('responsive-scan:capture');
  const original = nativeImage.createFromBuffer(Buffer.from(result.data, 'base64'));
  if (original.isEmpty()) throw new Error('responsive-scan:capture');
  const size = original.getSize();
  if (size.width !== viewport.width || size.height !== viewport.height) throw new Error('responsive-scan:viewport');
  const image = chatImage(original);
  if (!image) throw new Error('responsive-scan:capture');
  return image;
}
