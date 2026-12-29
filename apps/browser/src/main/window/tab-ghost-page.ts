import { GHOST_INSET } from '../../shared/tab-tear-off.js';

export const GHOST_LAND_MS = 420;
export const GHOST_LEAVE_MS = 200;
export const GHOST_SETTLE_MS = 260;
export const GHOST_OPEN_MS = 380;

// A spring (damping ratio 0.7) that passes its end by 4 %, sampled for CSS.
const SPRING =
  'linear(0, 0.107, 0.329, 0.563, 0.759, 0.899, 0.985, 1.029, 1.045, 1.044, 1.035, 1.024, 1.014, 1.007, 1.002, 0.999, 0.998, 0.998, 0.998, 0.999, 1)';
// Leaves fast and brakes for a long time.
const GLIDE = 'cubic-bezier(0.32, 0.72, 0, 1)';

// The page of the see-through windows that draw a dragged tab. The main process only reports where the cursor is; the
// page moves the tab on its own frames, so the motion keeps the display's rate.
export const GHOST_PAGE = `<!doctype html>
<html>
<head>
<meta charset="UTF-8">
<style>
  :root {
    --surface: #f7f7f8; --text: #1a1b1e; --accent: #0a84ff; --border: rgb(16 18 24 / 0.12);
    --drop: rgb(16 18 24 / 0.2); --near: rgb(16 18 24 / 0.1);
  }
  :root.dark { color-scheme: dark; --drop: rgb(0 0 0 / 0.5); --near: rgb(0 0 0 / 0.3); }
  html, body { margin: 0; height: 100%; background: transparent; overflow: hidden; }
  #lift, #tilt { position: absolute; top: 0; left: 0; }
  #lift { visibility: hidden; }
  #lift.on { visibility: visible; }
  #chip {
    position: relative; box-sizing: border-box; display: flex; align-items: center; gap: 10px; padding: 0 12px 0 10px;
    border-radius: 10px; background: color-mix(in srgb, var(--accent) 24%, var(--surface)); color: var(--text);
    box-shadow: 0 0 0 0.5px var(--border), 0 2px 6px var(--near), 0 10px 26px var(--drop);
    font: 500 13px/1.35 -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI Variable Text', 'Segoe UI', system-ui, 'Inter', 'Helvetica Neue', sans-serif;
    user-select: none;
  }
  #chip.icon { justify-content: center; padding: 0; }
  #chip.icon #title { display: none; }
  #icon { display: grid; flex: none; place-items: center; width: 16px; height: 16px; }
  #icon img { width: 100%; height: 100%; border-radius: 4px; }
  #icon svg { width: 100%; height: 100%; fill: none; stroke: currentColor; stroke-width: 1.3; opacity: 0.6; }
  #chip.icon #icon { width: 20px; height: 20px; }
  #title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  #picture {
    position: absolute; top: -${GHOST_INSET}px; left: -${GHOST_INSET}px; overflow: hidden; border-radius: 14px; background: var(--surface);
    box-shadow: 0 0 0 0.5px var(--border), 0 4px 12px var(--near), 0 22px 56px var(--drop);
    opacity: 0; transform: scale(0.4);
    transition: opacity 140ms ease-out, transform 220ms ${GLIDE};
  }
  #picture.open { opacity: 1; transform: none; transition: opacity 120ms ease-out, transform 420ms ${SPRING}; }
  /* Stands in for the page until its photograph is ready, or for good when the tab has no live page. */
  #face { position: absolute; top: 50%; left: 50%; width: 15%; aspect-ratio: 1; transform: translate(-50%, -50%); }
  #face img { width: 100%; height: 100%; border-radius: 22%; }
  #shot { position: absolute; inset: 0; background: center top / cover no-repeat; opacity: 0; transition: opacity 180ms ease-out; }
  #shot.on { opacity: 1; }
  #cover { position: absolute; display: none; background: color-mix(in srgb, var(--accent) 24%, var(--surface)); }
  .calm #picture, .calm #shot { transition: none; }
</style>
</head>
<body>
<div id="cover"></div>
<div id="lift"><div id="tilt"><div id="picture"><div id="face"></div><div id="shot"></div></div><div id="chip"><span id="icon"><svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2.2 1.7 3.2 3.7 3.2 6S10.2 12.3 8 14c-2.2-1.7-3.2-3.7-3.2-6S5.8 3.7 8 2z"/></svg></span><span id="title"></span></div></div></div>
<script>
const [cover, lift, tilt, picture, face, shot, chip, icon, title] = ['cover', 'lift', 'tilt', 'picture', 'face', 'shot', 'chip', 'icon', 'title']
  .map((id) => document.getElementById(id));
const GLIDE = '${GLIDE}';
const globe = icon.firstElementChild;
let grab = { x: 0, y: 0 }, target = null, at = { x: 0, y: 0 }, speed = { x: 0, y: 0 }, lean = 0, since = 0, last = 0;
let calm = false, moving = false;

// A critically damped spring, solved exactly so that it feels the same at 60 and at 360 Hz.
function pull(axis, pullTo, stiffness, seconds) {
  const gap = at[axis] - pullTo;
  const push = speed[axis] + stiffness * gap;
  const decay = Math.exp(-stiffness * seconds);
  at[axis] = pullTo + (gap + push * seconds) * decay;
  speed[axis] = (speed[axis] - stiffness * push * seconds) * decay;
}

function frame(now) {
  if (!moving) return;
  const seconds = Math.min(0.032, (now - last) / 1000 || 0);
  last = now;
  if (target) {
    if (calm) at = { ...target };
    else {
      // Soft while the tab leaves its row, then tight enough to stay under the cursor.
      const stiffness = 24 + 116 * Math.min(1, (now - since) / 220) ** 2;
      pull('x', target.x, stiffness, seconds);
      pull('y', target.y, stiffness, seconds);
      const wanted = Math.max(-5, Math.min(5, speed.x / 260));
      lean += (wanted - lean) * (1 - Math.exp(-10 * seconds));
    }
    place();
  }
  requestAnimationFrame(frame);
}

function place() {
  lift.style.transform = 'translate(' + at.x + 'px, ' + at.y + 'px)';
  tilt.style.transform = Math.abs(lean) < 0.02 ? '' : 'rotate(' + lean + 'deg)';
}

function drawIcon(url) {
  icon.replaceChildren(globe);
  face.replaceChildren();
  if (!url) return;
  const image = new Image();
  image.onload = () => {
    icon.replaceChildren(image);
    face.replaceChildren(image.cloneNode());
  };
  image.src = url;
}

window.ghost = {
  clear() {
    moving = false;
    lift.className = '';
    cover.style.display = 'none';
    for (const animation of document.getAnimations()) animation.cancel();
    tilt.prepend(picture);
    picture.removeAttribute('style');
    picture.className = '';
    shot.className = '';
    shot.style.backgroundImage = '';
  },
  carry(tab) {
    ghost.clear();
    calm = tab.calm;
    const root = document.documentElement;
    root.className = (tab.theme.dark ? 'dark' : '') + (calm ? ' calm' : '');
    for (const name of ['surface', 'text', 'accent', 'border']) root.style.setProperty('--' + name, tab.theme[name]);
    title.textContent = tab.title;
    drawIcon(tab.icon);
    chip.classList.toggle('icon', tab.width < 72);
    chip.style.width = tab.width + 'px';
    chip.style.height = tab.height + 'px';
    grab = tab.grab;
    tilt.style.transformOrigin = grab.x + 'px ' + grab.y + 'px';
    at = { ...tab.from };
    speed = { x: 0, y: 0 };
    lean = 0;
    target = null;
    since = last = performance.now();
    place();
    lift.className = 'on';
    if (!calm) chip.animate([{ transform: 'scale(0.96)', boxShadow: '0 0 0 0 transparent' }, {}], { duration: 260, easing: 'ease-out' });
    moving = true;
    requestAnimationFrame(frame);
  },
  follow(cursor) {
    target = { x: cursor.x - grab.x, y: cursor.y - grab.y };
  },
  shot(url) {
    shot.style.backgroundImage = 'url("' + url + '")';
    shot.className = 'on';
  },
  open(size) {
    picture.style.width = size.width + 'px';
    picture.style.height = size.height + 'px';
    picture.style.transformOrigin = ${GHOST_INSET} + grab.x + 'px ' + (${GHOST_INSET} + grab.y) + 'px';
    void picture.offsetWidth;
    picture.className = 'open';
  },
  fold() {
    picture.className = '';
  },
  // The picture takes the size of the window at once and only its scale is animated, so no frame has to lay it out.
  land(rect) {
    moving = false;
    const box = picture.getBoundingClientRect();
    const scale = Math.max(0.02, picture.offsetWidth ? box.width / rect.width : 0.02);
    const start = 'translate(' + (box.x - rect.x) + 'px, ' + (box.y - rect.y) + 'px) scale(' + scale + ')';
    document.body.append(picture);
    Object.assign(picture.style, {
      transition: 'none', transformOrigin: '0 0', opacity: 1, transform: 'none', borderRadius: '8px',
      left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px',
    });
    if (calm) return void (lift.className = '');
    picture.animate([{ transform: start, borderRadius: 14 / scale + 'px' }, { transform: 'none', borderRadius: '8px' }],
      { duration: ${GHOST_LAND_MS}, easing: GLIDE });
    chip.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' });
  },
  leave() {
    lift.className = '';
    picture.animate([{ opacity: 1 }, { opacity: 0 }], { duration: calm ? 0 : ${GHOST_LEAVE_MS}, easing: 'ease-out', fill: 'forwards' });
  },
  settle(rect) {
    moving = false;
    picture.className = '';
    if (calm) return void (lift.className = '');
    if (!rect) {
      lift.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 120, easing: 'ease-out', fill: 'forwards' });
      return;
    }
    const x = rect.x + (rect.width - chip.offsetWidth) / 2, y = rect.y + (rect.height - chip.offsetHeight) / 2;
    const options = { duration: ${GHOST_SETTLE_MS}, easing: GLIDE, fill: 'forwards' };
    if (rect.opens) {
      Object.assign(cover.style, {
        display: 'block', left: rect.x + 'px', top: rect.y + 'px', width: rect.width + 'px', height: rect.height + 'px',
      });
      cover.animate([{ opacity: 1 }, { opacity: 1, offset: 0.3, easing: 'ease-in-out' }, { opacity: 0 }],
        { duration: ${GHOST_OPEN_MS}, fill: 'forwards' });
    }
    lift.animate([{ transform: lift.style.transform }, { transform: 'translate(' + x + 'px, ' + y + 'px)' }], options);
    tilt.animate([{ transform: tilt.style.transform || 'none' }, { transform: 'none' }], options);
    lift.animate([{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { ...options, easing: 'linear' });
  },
};
</script>
</body>
</html>`;
