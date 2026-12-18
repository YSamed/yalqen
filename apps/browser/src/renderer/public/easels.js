const api = window.yalqenEasels;
const $ = (selector) => document.querySelector(selector);
const titleButton = $('[data-title]'),
  boardList = $('[data-boards]'),
  boardMenu = $('#boards'),
  nameField = $('[data-name]'),
  color = $('[data-color]'),
  options = $('[data-options]'),
  shapesButton = $('[data-shapes]'),
  error = $('[role=alert]'),
  readonly = $('[data-readonly]'),
  imageFile = $('[data-image-file]'),
  empty = $('[data-empty]'),
  chrome = $('[data-chrome]'),
  stage = $('.stage'),
  board = $('.board'),
  ink = $('.ink'),
  toolButtons = [...document.querySelectorAll('button[data-tool]')],
  swatches = [...document.querySelectorAll('[data-swatch]')],
  widthButtons = [...document.querySelectorAll('[data-width]')];
const SVG = 'http://www.w3.org/2000/svg';
const MAX_STROKE_NUMBERS = 3990;
const MAX_IMAGE_CHARS = 400_000;
const SHAPES = ['rect', 'ellipse', 'arrow'];
const EXPORT_MARGIN = 24;
const MAX_EXPORT_SIDE = 8192;
let easel = null,
  writable = false,
  tool = 'move',
  shape = 'rect',
  penWidth = 3,
  selected = new Set(),
  zoom = 1;
const drawn = new Map();

function press(buttons, isPressed) {
  for (const button of buttons) button.setAttribute('aria-pressed', String(isPressed(button)));
}

function setTool(name) {
  tool = name;
  if (name !== 'move') select([]);
  board.dataset.tool = name;
  press(toolButtons, (button) => button.dataset.tool === name);
  const isShape = SHAPES.includes(name);
  if (isShape) shape = name;
  shapesButton.setAttribute('aria-pressed', String(isShape));
  options.hidden = !isShape && name !== 'pen' && name !== 'text';
  $('[data-shape-set]').hidden = !isShape;
  $('[data-width-set]').hidden = name === 'text';
}

function setColor(value) {
  color.value = value;
  chrome.style.setProperty('--pen', value);
  press(swatches, (button) => button.dataset.swatch === value);
  color.toggleAttribute('data-picked', !swatches.some((button) => button.dataset.swatch === value));
}

function setWidth(value) {
  penWidth = value;
  press(widthButtons, (button) => Number(button.dataset.width) === value);
}

function boardPoint(event) {
  const box = board.getBoundingClientRect();
  return [Math.round((event.clientX - box.left) / zoom), Math.round((event.clientY - box.top) / zoom)];
}

// The board point under (clientX, clientY) stays in place; without one, the middle of the view does.
function setZoom(next, clientX, clientY) {
  const view = stage.getBoundingClientRect(),
    anchorX = clientX ?? view.left + view.width / 2,
    anchorY = clientY ?? view.top + view.height / 2,
    before = board.getBoundingClientRect(),
    x = (anchorX - before.left) / zoom,
    y = (anchorY - before.top) / zoom;
  zoom = clamp(next, 0.25, 4);
  board.style.zoom = zoom;
  const after = board.getBoundingClientRect();
  stage.scrollLeft += after.left + x * zoom - anchorX;
  stage.scrollTop += after.top + y * zoom - anchorY;
  $('[data-zoom]').textContent = `${Math.round(zoom * 100)}%`;
}

async function save(action) {
  try {
    if (!(await action())) throw Error('save');
    return true;
  } catch {
    await open(easel?.id);
    error.hidden = false;
    return false;
  }
}

// Strokes and shapes share one path, used by both the board and the exported picture.
function inkPath({ kind, points, shape, x, y, w, h, width }) {
  // Canvas draws nothing for a zero-length line, so a single dot needs a tiny first segment.
  if (kind === 'stroke') return `M${points[0] - 0.01} ${points[1]}L${points.join(' ')}`;
  if (shape === 'rect') return `M${x} ${y}h${w}v${h}h${-w}z`;
  if (shape === 'ellipse') {
    const radii = `${Math.abs(w) / 2} ${Math.abs(h) / 2}`;
    return `M${x} ${y + h / 2}a${radii} 0 1 0 ${w} 0a${radii} 0 1 0 ${-w} 0z`;
  }
  const size = Math.max(10, width * 3),
    angle = Math.atan2(h, w),
    barb = (turn) => `${x + w - size * Math.cos(angle + turn)} ${y + h - size * Math.sin(angle + turn)}`;
  return `M${x} ${y}l${w} ${h}M${barb(0.5)}L${x + w} ${y + h}L${barb(-0.5)}`;
}

function place(element, item) {
  if (item.kind === 'stroke' || item.kind === 'shape') {
    for (const path of element.children) path.setAttribute('d', inkPath(item));
    return;
  }
  Object.assign(element.style, { left: `${item.x}px`, top: `${item.y}px`, width: `${item.w}px` });
  if (item.kind === 'note' || item.kind === 'text') element.style.height = `${item.h}px`;
}

function follow(target, event, move, end) {
  target.setPointerCapture(event.pointerId);
  const stop = () => {
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', stop);
    target.removeEventListener('pointercancel', stop);
    end();
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', stop);
  target.addEventListener('pointercancel', stop);
}

function select(ids) {
  selected = new Set(ids);
  for (const [id, { element }] of drawn) element.classList.toggle('selected', selected.has(id));
}

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function topLeft({ kind, points, x, y, w, h }) {
  if (kind === 'stroke') return [0, 1].map((axis) => Math.min(...points.filter((_point, index) => index % 2 === axis)));
  return [Math.min(x, x + w), Math.min(y, y + h)];
}

function makeMovable(handle, item) {
  handle.addEventListener('pointerdown', (event) => {
    if (tool !== 'move' || !writable) return;
    event.preventDefault();
    // Otherwise Delete would edit the note typed in last instead of removing the selection.
    document.activeElement?.blur();
    if (event.shiftKey) {
      const ids = new Set(selected);
      if (!ids.delete(item.id)) ids.add(item.id);
      select(ids);
      return;
    }
    if (!selected.has(item.id)) select([item.id]);
    const group = [...selected].map((id) => drawn.get(id)),
      corners = group.map((view) => topLeft(view.item)),
      [minX, minY] = [0, 1].map((axis) => Math.min(0, -Math.min(...corners.map((corner) => corner[axis]))));
    let dx = 0,
      dy = 0;
    const move = (next) => {
      dx = Math.max(minX, Math.round((next.clientX - event.clientX) / zoom));
      dy = Math.max(minY, Math.round((next.clientY - event.clientY) / zoom));
      for (const { element } of group) element.style.translate = `${dx}px ${dy}px`;
    };
    follow(handle, event, move, () => {
      for (const view of group) {
        view.element.style.translate = '';
        if (view.item.kind === 'stroke')
          view.item.points = view.item.points.map((point, index) => point + (index % 2 ? dy : dx));
        else Object.assign(view.item, { x: view.item.x + dx, y: view.item.y + dy });
        place(view.element, view.item);
      }
      const ids = group.map((view) => view.item.id);
      if (dx || dy) void save(() => api.moveItems(easel.id, ids, dx, dy));
    });
  });
}

// The limits match what the store accepts for each kind.
const resizedNote = (start, dx, dy) => ({
  w: clamp(Math.round(start.w + dx), 60, 1000),
  h: clamp(Math.round(start.h + dy), 40, 1000),
});

function resizedPicture(start, dx) {
  const scale = clamp(
    (start.w + dx) / start.w,
    Math.min(1, Math.max(60 / start.w, 20 / start.h)),
    Math.min(4000 / start.w, 4000 / start.h),
  );
  return { w: clamp(start.w * scale, 20, 4000), h: clamp(start.h * scale, 20, 4000) };
}

function addResizer(element, item, change) {
  if (!writable) return;
  const handle = document.createElement('div');
  handle.className = 'resizer';
  handle.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const start = { ...item };
    let patch = {};
    const move = (next) => {
      patch = change(start, (next.clientX - event.clientX) / zoom, (next.clientY - event.clientY) / zoom);
      Object.assign(item, patch);
      place(element, item);
    };
    follow(handle, event, move, () => {
      if (Object.keys(patch).some((key) => patch[key] !== start[key]))
        void save(() => api.patch(easel.id, item.id, patch));
    });
  });
  element.append(handle);
}

function removeItems(ids) {
  void save(() => api.removeItems(easel.id, ids)).then((saved) => saved && open(easel.id));
}

function erasable(element, item) {
  element.addEventListener(
    'click',
    (event) => {
      if (tool !== 'erase' || !writable) return;
      event.preventDefault();
      event.stopPropagation();
      removeItems([item.id]);
    },
    true,
  );
}

function drawInk(item) {
  const group = document.createElementNS(SVG, 'g'),
    grab = document.createElementNS(SVG, 'path'),
    line = document.createElementNS(SVG, 'path');
  group.setAttribute('stroke', item.color);
  group.setAttribute('stroke-width', String(item.width));
  grab.setAttribute('class', 'grab');
  grab.setAttribute('stroke-width', String(Math.max(12, item.width + 8)));
  group.append(grab, line);
  place(group, item);
  makeMovable(group, item);
  erasable(group, item);
  ink.append(group);
  return group;
}

// Cards lie slightly crooked, each always the same way.
function tilt(element, id) {
  element.style.setProperty('--tilt', `${((id.charCodeAt(0) + id.charCodeAt(id.length - 1)) % 5) * 0.7 - 1.4}deg`);
}

function drawNote(item) {
  const note = document.createElement('div'),
    grip = document.createElement('div'),
    text = document.createElement('textarea');
  note.className = `item ${item.kind}`;
  if (item.kind === 'text') text.style.color = item.color;
  else tilt(note, item.id);
  grip.className = 'grip';
  text.value = item.text;
  text.maxLength = 2000;
  text.placeholder = item.kind === 'text' ? board.dataset.textPlaceholder : board.dataset.placeholder;
  text.disabled = !writable;
  text.addEventListener('change', () => {
    item.text = text.value;
    void save(() => api.patch(easel.id, item.id, { text: item.text }));
  });
  note.append(grip, text);
  place(note, item);
  makeMovable(grip, item);
  addResizer(note, item, resizedNote);
  erasable(note, item);
  board.append(note);
  return note;
}

function drawPicture(item) {
  const picture = document.createElement('div'),
    image = document.createElement('img');
  picture.className = 'item picture';
  tilt(picture, item.id);
  image.src = item.src;
  image.alt = item.title;
  picture.append(image);
  if (item.kind === 'clip') {
    const source = document.createElement('a');
    source.href = item.url;
    source.rel = 'noreferrer';
    source.textContent = item.title || board.dataset.source;
    picture.append(source);
  }
  place(picture, item);
  makeMovable(image, item);
  addResizer(picture, item, resizedPicture);
  erasable(picture, item);
  board.append(picture);
  return picture;
}

function render() {
  board.querySelectorAll('.item').forEach((node) => node.remove());
  ink.replaceChildren();
  drawn.clear();
  for (const item of easel.items) {
    const draw =
      item.kind === 'stroke' || item.kind === 'shape'
        ? drawInk
        : item.kind === 'note' || item.kind === 'text'
          ? drawNote
          : drawPicture;
    drawn.set(item.id, { element: draw(item), item });
  }
  select([...selected].filter((id) => drawn.has(id)));
}

function boardRow({ id, name }) {
  const row = document.createElement('button'),
    label = document.createElement('span');
  row.className = 'menu-item';
  label.textContent = name;
  row.append(label);
  if (id === easel.id) row.setAttribute('aria-current', 'true');
  row.addEventListener('click', () => {
    boardMenu.hidePopover();
    void open(id);
  });
  return row;
}

async function open(id) {
  error.hidden = true;
  try {
    const view = await api.list();
    if (!view) throw Error('unavailable');
    writable = view.writable;
    readonly.hidden = writable;
    empty.hidden = view.easels.length !== 0;
    stage.hidden = chrome.hidden = view.easels.length === 0;
    document.body.toggleAttribute('data-locked', !writable);
    easel = null;
    if (!view.easels.length) return;
    const chosen = view.easels.some((entry) => entry.id === id) ? id : view.easels[0].id;
    easel = await api.open(chosen);
    if (!easel) throw Error('missing');
    titleButton.firstElementChild.textContent = easel.name;
    boardList.replaceChildren(...view.easels.map(boardRow));
    render();
  } catch {
    error.hidden = false;
  }
}

async function add(item) {
  const added = await api.add(easel.id, item);
  if (!added) throw Error('save');
  easel.items.push(added);
  render();
  return added;
}

// Boards keep pictures as JPEG, so transparent parts become white.
function jpegOf(bitmap) {
  for (const longest of [1000, 700, 450]) {
    const scale = Math.min(1, longest / Math.max(bitmap.width, bitmap.height)),
      canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const src = canvas.toDataURL('image/jpeg', 0.85);
    if (src.length <= MAX_IMAGE_CHARS) return { src, width: canvas.width, height: canvas.height };
  }
  throw Error('image too large');
}

async function addImages(files) {
  if (!easel || !writable || !files.length) return;
  setTool('move');
  await save(async () => {
    for (const file of files) {
      const { src, width, height } = jpegOf(await createImageBitmap(file)),
        scale = Math.min(1, 600 / Math.max(width, height)),
        offset = 40 + (easel.items.length % 10) * 30;
      await add({
        kind: 'image',
        x: Math.round(stage.scrollLeft / zoom) + offset,
        y: Math.round(stage.scrollTop / zoom) + offset,
        w: Math.max(20, Math.round(width * scale)),
        h: Math.max(20, Math.round(height * scale)),
        src,
        title: file.name,
      });
    }
    return true;
  });
}

board.addEventListener('pointerdown', (event) => {
  if (!easel || !writable) return;
  if (event.target !== board) return;
  const [x, y] = boardPoint(event);
  if (tool === 'note') {
    void save(() => add({ kind: 'note', x, y, w: 200, h: 120, text: '' }));
  } else if (tool === 'text') {
    setTool('move');
    void save(() => add({ kind: 'text', x, y, w: 240, h: 60, text: '', color: color.value })).then((saved) => {
      if (saved) board.lastElementChild.querySelector('textarea').focus();
    });
  }
});

ink.addEventListener('pointerdown', (event) => {
  if (tool !== 'pen' || !easel || !writable) return;
  event.preventDefault();
  const [x, y] = boardPoint(event),
    points = [x, y, x, y],
    item = { kind: 'stroke', color: color.value, width: penWidth, points },
    group = drawInk(item);
  const move = (next) => {
    const [toX, toY] = boardPoint(next);
    if (points.length < MAX_STROKE_NUMBERS && Math.hypot(toX - points.at(-2), toY - points.at(-1)) >= 2) {
      points.push(toX, toY);
      place(group, item);
    }
  };
  follow(ink, event, move, () => void save(() => add(item)));
});

board.addEventListener('pointerdown', (event) => {
  if (event.target !== board || tool !== 'move' || !easel || !writable) return;
  const [x, y] = boardPoint(event),
    before = event.shiftKey ? [...selected] : [],
    frame = document.createElement('div');
  frame.className = 'marquee';
  select(before);
  board.append(frame);
  const move = (next) => {
    const [toX, toY] = boardPoint(next);
    Object.assign(frame.style, {
      left: `${Math.min(x, toX)}px`,
      top: `${Math.min(y, toY)}px`,
      width: `${Math.abs(toX - x)}px`,
      height: `${Math.abs(toY - y)}px`,
    });
    const area = frame.getBoundingClientRect(),
      inside = [...drawn].filter(([, { element }]) => {
        const box = element.getBoundingClientRect();
        return box.left < area.right && box.right > area.left && box.top < area.bottom && box.bottom > area.top;
      });
    select([...before, ...inside.map(([id]) => id)]);
  };
  follow(board, event, move, () => frame.remove());
});

function step(direction) {
  if (easel && writable) void save(() => api[direction](easel.id)).then((saved) => saved && open(easel?.id));
}

function wrapText(context, text, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (line && context.measureText(line + word.trimEnd()).width > width) {
        lines.push(line);
        line = '';
      }
      for (const character of word) {
        if (line && character.trim() && context.measureText(line + character).width > width) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
  }
  return lines;
}

function paintText(context, element, left, top, lines) {
  const style = getComputedStyle(element),
    height = parseFloat(style.lineHeight);
  context.fillStyle = style.color;
  lines.forEach((line, index) =>
    context.fillText(
      line,
      left + parseFloat(style.paddingLeft),
      top + parseFloat(style.paddingTop) + height * (index + 0.5),
    ),
  );
}

function paintItem(context, node) {
  const style = getComputedStyle(node),
    left = node.offsetLeft + node.clientLeft,
    top = node.offsetTop + node.clientTop;
  context.save();
  const outline = new Path2D();
  outline.roundRect(
    node.offsetLeft,
    node.offsetTop,
    node.offsetWidth,
    node.offsetHeight,
    parseFloat(style.borderRadius),
  );
  context.clip(outline);
  context.fillStyle = style.backgroundColor;
  context.fill(outline);
  for (const child of node.children) {
    const x = left + child.offsetLeft,
      y = top + child.offsetTop,
      childStyle = getComputedStyle(child);
    context.font = childStyle.font;
    if (child.matches('img')) context.drawImage(child, x, y, child.offsetWidth, child.offsetHeight);
    else if (child.matches('.grip')) {
      context.fillStyle = childStyle.backgroundColor;
      context.fillRect(x, y, child.offsetWidth, child.offsetHeight);
    } else if (child.matches('textarea'))
      paintText(
        context,
        child,
        x,
        y,
        wrapText(context, child.value, child.clientWidth - 2 * parseFloat(childStyle.paddingLeft)),
      );
    else if (child.matches('a')) paintText(context, child, x, y, [child.textContent]);
  }
  // Half of the line falls outside the clip, so twice the border width shows the border itself.
  context.strokeStyle = style.borderTopColor;
  context.lineWidth = 2 * node.clientTop;
  if (node.clientTop) context.stroke(outline);
  context.restore();
}

function paintInk(context, node) {
  context.strokeStyle = node.getAttribute('stroke');
  context.lineWidth = Number(node.getAttribute('stroke-width'));
  context.stroke(new Path2D(node.lastChild.getAttribute('d')));
}

async function exportBoard() {
  const nodes = [...board.querySelectorAll('.item')],
    strokes = [...ink.children];
  if (!easel || !(nodes.length + strokes.length)) return;
  error.hidden = true;
  try {
    await Promise.all([...board.querySelectorAll('img')].map((image) => image.decode()));
    const boxes = [
      ...nodes.map((node) => [node.offsetLeft, node.offsetTop, node.offsetWidth, node.offsetHeight]),
      ...strokes.map((line) => {
        const { x, y, width, height } = line.getBBox(),
          pen = Number(line.getAttribute('stroke-width'));
        return [x - pen / 2, y - pen / 2, width + pen, height + pen];
      }),
    ];
    const left = Math.min(...boxes.map(([x]) => x)) - EXPORT_MARGIN,
      top = Math.min(...boxes.map(([, y]) => y)) - EXPORT_MARGIN,
      width = Math.max(...boxes.map(([x, , w]) => x + w)) + EXPORT_MARGIN - left,
      height = Math.max(...boxes.map(([, y, , h]) => y + h)) + EXPORT_MARGIN - top,
      scale = Math.min(2, MAX_EXPORT_SIDE / Math.max(width, height)),
      canvas = document.createElement('canvas'),
      context = canvas.getContext('2d');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    context.fillStyle = getComputedStyle(document.body).backgroundColor;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.scale(scale, scale);
    context.translate(-left, -top);
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.textBaseline = 'middle';
    for (const line of strokes) paintInk(context, line);
    for (const node of nodes) paintItem(context, node);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error('export');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `${easel.name}.png`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  } catch {
    error.hidden = false;
  }
}

$('[data-zoom-out]').addEventListener('click', () => setZoom(zoom / 1.25));
$('[data-zoom-in]').addEventListener('click', () => setZoom(zoom * 1.25));
$('[data-zoom]').addEventListener('click', () => setZoom(1));
// A touchpad pinch arrives as a wheel event with Ctrl held.
stage.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) return;
    event.preventDefault();
    setZoom(zoom * Math.exp(-clamp(event.deltaY, -25, 25) / 100), event.clientX, event.clientY);
  },
  { passive: false },
);
// Runs before the tools: Space or the middle button pans, and the right button only opens the menu.
stage.addEventListener(
  'pointerdown',
  (event) => {
    const pans = event.button === 1 || (event.button === 0 && 'pan' in stage.dataset);
    if (pans || event.button) event.stopPropagation();
    if (!pans) return;
    event.preventDefault();
    const { scrollLeft, scrollTop } = stage;
    const move = (next) =>
      stage.scrollTo(scrollLeft + event.clientX - next.clientX, scrollTop + event.clientY - next.clientY);
    follow(stage, event, move, () => {});
  },
  true,
);
document.addEventListener('keydown', (event) => {
  // Space still presses a button reached with the keyboard.
  if (event.key !== ' ' || event.target.matches('textarea, input, select, :focus-visible')) return;
  event.preventDefault();
  stage.dataset.pan = '';
});
document.addEventListener('keyup', (event) => {
  if (event.key === ' ') delete stage.dataset.pan;
});
window.addEventListener('blur', () => delete stage.dataset.pan);
$('[data-export]').addEventListener('click', () => void exportBoard());
$('[data-image]').addEventListener('click', () => imageFile.click());
imageFile.addEventListener('change', () => {
  void addImages([...imageFile.files]);
  imageFile.value = '';
});
document.addEventListener('paste', (event) => {
  if (event.target.matches('textarea, [data-name]')) return;
  void addImages([...event.clipboardData.files].filter((file) => file.type.startsWith('image/')));
});
$('[data-undo]').addEventListener('click', () => step('undo'));
$('[data-redo]').addEventListener('click', () => step('redo'));
document.addEventListener('keydown', (event) => {
  if (event.target.matches('textarea, [data-name]')) return;
  if ((event.key === 'Delete' || event.key === 'Backspace') && selected.size && writable) {
    event.preventDefault();
    removeItems([...selected]);
    return;
  }
  if (event.key === 'Escape') select([]);
  if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
  const key = event.key.toLowerCase();
  if (key !== 'z' && !(key === 'y' && event.ctrlKey)) return;
  event.preventDefault();
  step(key === 'y' || event.shiftKey ? 'redo' : 'undo');
});

ink.addEventListener('pointerdown', (event) => {
  if (!SHAPES.includes(tool) || !easel || !writable) return;
  event.preventDefault();
  const [x, y] = boardPoint(event),
    item = { kind: 'shape', shape: tool, x, y, w: 0, h: 0, color: color.value, width: penWidth },
    group = drawInk(item);
  const move = (next) => {
    const [toX, toY] = boardPoint(next);
    Object.assign(item, { w: toX - x, h: toY - y });
    if (item.shape !== 'arrow')
      Object.assign(item, { x: Math.min(x, toX), y: Math.min(y, toY), w: Math.abs(item.w), h: Math.abs(item.h) });
    place(group, item);
  };
  follow(ink, event, move, () => {
    if (Math.hypot(item.w, item.h) < 4) group.remove();
    else void save(() => add(item));
  });
});

function startRename() {
  boardMenu.hidePopover();
  if (!easel) return;
  nameField.value = easel.name;
  titleButton.hidden = true;
  nameField.hidden = false;
  nameField.select();
}

function finishRename() {
  if (nameField.hidden) return;
  nameField.hidden = true;
  titleButton.hidden = false;
  const name = nameField.value.trim();
  if (easel && name && name !== easel.name)
    void save(() => api.rename(easel.id, name)).then((saved) => saved && open(easel?.id));
}

for (const button of toolButtons) button.addEventListener('click', () => setTool(button.dataset.tool));
shapesButton.addEventListener('click', () => setTool(shape));
for (const button of swatches) button.addEventListener('click', () => setColor(button.dataset.swatch));
color.addEventListener('input', () => setColor(color.value));
for (const button of widthButtons) button.addEventListener('click', () => setWidth(Number(button.dataset.width)));
for (const button of document.querySelectorAll('[data-create]'))
  button.addEventListener('click', async () => {
    boardMenu.hidePopover();
    const id = await api.create(button.textContent.trim());
    if (!id) {
      error.hidden = false;
      return;
    }
    await open(id);
    startRename();
  });
$('[data-rename]').addEventListener('click', startRename);
nameField.addEventListener('blur', finishRename);
nameField.addEventListener('keydown', (event) => {
  if (event.isComposing) return;
  if (event.key === 'Escape') nameField.value = '';
  if (event.key === 'Enter' || event.key === 'Escape') nameField.blur();
});
$('[data-delete]').addEventListener('click', (event) => {
  boardMenu.hidePopover();
  if (easel && window.confirm(event.currentTarget.dataset.confirm)) void save(() => api.remove(easel.id));
});
api.onChange(() => void open(easel?.id));
setTool('move');
setColor(color.value);
setWidth(penWidth);
void open();
