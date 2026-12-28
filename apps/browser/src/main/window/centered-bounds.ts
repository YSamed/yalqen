import type { Rectangle } from 'electron';

// Places a window of this size centered on `around` (a browser window, or the screen), moved back inside the screen.
export function centeredBounds(width: number, height: number, around: Rectangle, workArea: Rectangle): Rectangle {
  const fitWidth = Math.min(width, workArea.width);
  const fitHeight = Math.min(height, workArea.height);
  const x = around.x + around.width / 2 - fitWidth / 2;
  const y = around.y + around.height / 2 - fitHeight / 2;
  return {
    x: Math.round(Math.min(Math.max(x, workArea.x), workArea.x + workArea.width - fitWidth)),
    y: Math.round(Math.min(Math.max(y, workArea.y), workArea.y + workArea.height - fitHeight)),
    width: fitWidth,
    height: fitHeight,
  };
}
