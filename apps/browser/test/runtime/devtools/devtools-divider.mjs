import assert from 'node:assert/strict';
import { finish, openTabs, settle } from '../../helpers/interface-harness.mjs';

let divider = { x: 600, y: 60, width: 6, height: 400, value: 40, side: 'right' };

finish(
  (async () => {
    const { actions, run, eventually, drag, key, show } = await openTabs('devtools-divider', {
      records: [{ id: 'a' }],
      extra: () => ({ devToolsDivider: divider }),
    });
    const positions = () => actions.filter(({ type }) => type === 'resize-devtools').map(({ position }) => position);
    const handle = '[role="separator"][aria-orientation="vertical"]';

    await eventually(`!!document.querySelector('${handle}')`);
    assert.deepEqual(
      await run(
        `(() => { const r = document.querySelector('${handle}').getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; })()`,
      ),
      [600, 60, 6, 400],
    );
    assert.equal(await run(`document.querySelector('${handle}').getAttribute('aria-valuenow')`), '40');

    const at = (x) => ({ x, y: 260 });
    await drag(at(603), [at(540), at(480)]);
    await settle(200);
    assert.equal(positions().at(-1), 480);
    actions.length = 0;
    await run(`document.querySelector('${handle}').focus()`);
    await key('Left');
    await key('Right', ['shift']);
    await settle(200);
    assert.deepEqual(positions(), [587, 667]);

    divider = { x: 0, y: 600, width: 900, height: 6, value: 40, side: 'bottom' };
    show();
    const rowHandle = '[role="separator"][aria-orientation="horizontal"]';
    await eventually(`!!document.querySelector('${rowHandle}')`);
    actions.length = 0;
    await run(`document.querySelector('${rowHandle}').focus()`);
    await key('Up');
    await key('Down', ['shift']);
    await settle(200);
    assert.deepEqual(positions(), [587, 667]);

    divider = null;
    show();
    await eventually(`!document.querySelector('${handle}')`);
    console.log(
      'PASS: the DevTools divider resizes by drag and by arrow keys, reports its share and goes away with DevTools',
    );
  })(),
);
