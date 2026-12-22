import assert from 'node:assert/strict';
import { browserState, finish, openInterface, settle, tab } from '../../helpers/interface-harness.mjs';

let state = browserState([tab('a'), tab('b', { title: 'Midnight City', audible: true })]);

finish(
  (async () => {
    const ui = await openInterface('media-player', { state, width: 900, height: 900 });
    const { actions, run, eventually } = ui;
    const push = (patch) => ui.push((state = { ...state, ...patch }));
    const click = (selector) => run(`document.querySelector(${JSON.stringify(selector)}).click()`);

    const song = {
      tabId: 'b',
      title: 'Midnight City',
      site: 'b.example',
      faviconUrl: null,
      duration: 240,
      position: 60,
      playing: true,
      rate: 1,
      canPrevious: false,
      canNext: false,
      updatedAt: Date.now(),
    };
    const drag = (types, from, to = from) =>
      run(`(() => {
        document.getAnimations().forEach((animation) => animation.finish());
        const track = document.querySelector('.player .track');
        const rect = track.getBoundingClientRect();
        const at = (type, fraction) =>
          track.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, pointerId: 1, clientX: rect.left + rect.width * fraction, clientY: rect.top + 2 }));
        const [from, to] = ${JSON.stringify([from, to])};
        for (const type of ${JSON.stringify(types)}) at(type, type === 'pointerdown' ? from : to);
      })()`);
    await settle(200);
    assert.equal(await run("!!document.querySelector('.player')"), false);

    push({ media: song });
    await eventually("document.querySelector('.player .title')?.textContent === 'Midnight City'");
    assert.equal(await run("document.querySelector('.player .time').textContent.trim()"), '1:00');
    assert.equal(await run("!!document.querySelector('.player .skip')"), false);
    assert.equal(await run("document.querySelector('.player .site').textContent"), 'b.example');
    assert.equal(await run("document.querySelector('.player .track').getAttribute('aria-valuenow')"), '60');

    await click('.player .play');
    assert.deepEqual(actions.at(-1), { type: 'toggle-media', id: 'b' });
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Play'");
    push({ media: { ...song, updatedAt: Date.now() } });
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Pause'");

    const time = () => run("document.querySelector('.player .time').textContent.trim()");
    push({ media: { ...song, playing: false, updatedAt: Date.now() - 30_000 } });
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Play'");
    await click('.player .play');
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Pause'");
    assert.equal(await time(), '1:00', 'play does not add the paused time');
    push({ media: { ...song, updatedAt: Date.now() - 30_000 } });
    await eventually("document.querySelector('.player .time')?.textContent.trim() === '1:30'");
    await click('.player .play');
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Play'");
    assert.match(await time(), /^1:3[0-2]$/, 'pause does not go back to the last read');
    push({ media: { ...song, rate: 2, updatedAt: Date.now() - 30_000 } });
    await eventually("document.querySelector('.player .time')?.textContent.trim() === '2:00'");
    push({ media: { ...song, updatedAt: Date.now() } });
    await eventually("document.querySelector('.player .time')?.textContent.trim() === '1:00'");

    const seeksBefore = actions.filter((action) => action.type === 'seek-media').length;
    await click('.player .open');
    assert.deepEqual(actions.at(-1), { type: 'activate-tab', id: 'b' });

    await drag(['pointerdown', 'pointermove'], 0.25, 0.75);
    await eventually("document.querySelector('.player .time')?.textContent.trim() === '3:00'");
    assert.equal(actions.filter((action) => action.type === 'seek-media').length, seeksBefore);
    push({ media: { ...song, updatedAt: Date.now() } });
    await settle(50);
    await drag(['pointerup'], 0.75);
    const seek = actions.at(-1);
    assert.equal(seek.type, 'seek-media');
    assert.ok(Math.abs(seek.seconds - 120) <= 1, `seek by ${seek.seconds}`);
    await eventually("document.querySelector('.player .track').getAttribute('aria-valuenow') === '180'");

    push({ media: { ...song, playing: false, updatedAt: Date.now() } });
    await eventually("document.querySelector('.player .play')?.getAttribute('aria-label') === 'Play'");

    push({ media: { ...song, canNext: true, updatedAt: Date.now() } });
    await eventually("document.querySelectorAll('.player .skip').length === 1");
    await click('.player .skip');
    assert.deepEqual(actions.at(-1), { type: 'skip-media', id: 'b', direction: 'next' });

    push({ media: { ...song, duration: null, position: null, updatedAt: Date.now() } });
    await eventually("!document.querySelector('.player .fill') && !!document.querySelector('.player .play')");
    await click('.player .open');
    assert.deepEqual(actions.at(-1), { type: 'activate-tab', id: 'b' });

    push({ panelCollapsed: true, media: null });
    await eventually("!document.querySelector('.player')");
    push({ panelCollapsed: false });
    await settle(200);
    assert.equal(await run("!!document.querySelector('.player')"), false);
    console.log('PASS: the sidebar player follows the page, plays, seeks, skips and opens its tab');
  })(),
);
