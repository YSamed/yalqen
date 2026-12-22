import type { NativeImage, WebContents } from 'electron';
import type { AgentChatImage } from '../../shared/agent.js';
import {
  MAX_VISUAL_COMPARISON_EDGE,
  MAX_VISUAL_COMPARISON_IMAGE_BYTES,
  type VisualComparisonViewport,
} from '../../shared/visual-comparison.js';
import { VisualComparisonError } from './visual-comparison.js';

const THUMBNAIL_EDGE = 160;

/** The picture as a chat attachment, or null when it stays too large at every quality. */
export function chatImage(original: NativeImage): AgentChatImage | null {
  const { width, height } = original.getSize();
  const fitted = (edge: number) => {
    const scale = Math.min(1, edge / Math.max(width, height));
    return original.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    });
  };
  const resized = fitted(MAX_VISUAL_COMPARISON_EDGE);
  for (const quality of [85, 70, 55, 40]) {
    const jpeg = resized.toJPEG(quality);
    if (jpeg.length > MAX_VISUAL_COMPARISON_IMAGE_BYTES) continue;
    return {
      mediaType: 'image/jpeg',
      data: jpeg.toString('base64'),
      thumbnail: `data:image/jpeg;base64,${fitted(THUMBNAIL_EDGE).toJPEG(70).toString('base64')}`,
    };
  }
  return null;
}

export async function captureVisualPage(contents: WebContents): Promise<{
  viewport: VisualComparisonViewport;
  image: AgentChatImage;
  capturedAt: number;
}> {
  const measure = async (): Promise<VisualComparisonViewport> => {
    const metrics = (await contents.debugger.sendCommand('Page.getLayoutMetrics')) as {
      cssLayoutViewport: { clientWidth: number; clientHeight: number };
      layoutViewport: { clientWidth: number };
    };
    const { clientWidth: width, clientHeight: height } = metrics.cssLayoutViewport;
    if (width <= 0 || height <= 0) throw new VisualComparisonError('capture');
    return { width, height, deviceScaleFactor: metrics.layoutViewport.clientWidth / width };
  };
  const viewport = await measure();
  const capturedAt = Date.now();
  const original = await contents.capturePage();
  const current = await measure();
  if (
    viewport.width !== current.width ||
    viewport.height !== current.height ||
    viewport.deviceScaleFactor !== current.deviceScaleFactor
  )
    throw new VisualComparisonError('viewport');
  if (original.isEmpty()) throw new VisualComparisonError('capture');
  const image = chatImage(original);
  if (!image) throw new VisualComparisonError('too-large');
  return { viewport, capturedAt, image };
}
