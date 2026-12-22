import assert from 'node:assert/strict';
import { app } from 'electron';
import { browserState, finish, openInterface, settle, tab } from '../../helpers/interface-harness.mjs';
import overlay from '../../../dist/main/window/tooltip-overlay.js';

const { TooltipOverlay } = overlay;

finish(
  (async () => {
    const { window, actions, run, eventually } = await openInterface('tooltips', {
      state: browserState([tab('a'), tab('b', { title: 'Midnight City', audible: true })]),
      width: 900,
      height: 700,
    });
    const hover = (selector) =>
      run(
        `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`,
      );
    const leave = (selector) =>
      run(
        `document.querySelector(${JSON.stringify(selector)}).dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body }))`,
      );
    const waitFor = async (type) => {
      const start = Date.now();
      while (actions.at(-1)?.type !== type) {
        if (Date.now() - start > 5000) throw new Error(`Timed out waiting for ${type}`);
        await settle(20);
      }
      return actions.at(-1);
    };
    const close = '.row .actions button';
    await eventually(`!!document.querySelector('${close}')`);

    assert.deepEqual(await run(`[...document.querySelectorAll('${close}')].map((button) => button.title)`), [
      'Close tab (⌘W)',
      'Close tab (⌘W)',
    ]);

    const toggle = 'header .panel-toggle';
    const title = await run(`document.querySelector('${toggle}').title`);
    assert.equal(title, 'Collapse sidebar (⇧⌘P)');
    await hover(toggle);
    assert.equal(await run(`document.querySelector('${toggle}').hasAttribute('title')`), false);
    const shown = await waitFor('show-tooltip');
    assert.equal(shown.tooltip.text, 'Collapse sidebar');
    const keys = process.platform === 'darwin' ? ['⇧', '⌘', 'P'] : ['Ctrl', 'Shift', 'P'];
    assert.deepEqual(shown.tooltip.keys, keys);
    assert.ok(shown.tooltip.anchor.width > 0 && shown.tooltip.anchor.height > 0);
    assert.match(shown.tooltip.theme.accent, /\S/);
    await leave(toggle);
    await waitFor('hide-tooltip');
    assert.equal(await run(`document.querySelector('${toggle}').title`), title);

    const count = actions.length;
    await settle(400);
    await hover(toggle);
    await run(`document.querySelector('${toggle}').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    await settle(700);
    assert.equal(
      actions.slice(count).some((action) => action.type === 'show-tooltip'),
      false,
    );
    assert.equal(await run(`document.querySelector('${toggle}').title`), title);

    const childrenBefore = window.contentView.children.length;
    const tooltip = new TooltipOverlay(window);
    tooltip.show({ ...shown.tooltip, anchor: { x: 200, y: 20, width: 34, height: 34 } });
    const view = () => window.contentView.children.at(-1);
    const start = Date.now();
    while (view() === undefined || view().getBounds().height === 64) {
      if (Date.now() - start > 5000) throw new Error('The tooltip was never measured');
      await settle(20);
    }
    const bounds = view().getBounds();
    assert.ok(bounds.height < 64 && bounds.width < 380, JSON.stringify(bounds));
    assert.ok(bounds.y + 10 >= 20 + 34, JSON.stringify(bounds));
    assert.equal(
      await view().webContents.executeJavaScript(
        "[...document.querySelectorAll('kbd')].map((key) => key.textContent).join(' ')",
      ),
      keys.join(' '),
    );
    assert.equal(
      await view().webContents.executeJavaScript("document.getElementById('text').textContent"),
      'Collapse sidebar',
    );
    const released = view().webContents;
    const releasedPid = released.getOSProcessId();
    tooltip.hide();
    assert.equal(window.contentView.children.length, childrenBefore);
    // The idle timer calls destroy(); the next show must load a fresh view.
    const closed = new Promise((resolve) => released.once('destroyed', resolve));
    tooltip.destroy();
    await closed;
    const exited = Date.now();
    while (app.getAppMetrics().some((metric) => metric.pid === releasedPid)) {
      if (Date.now() - exited > 5000) throw new Error('The released tooltip process did not exit');
      await settle(20);
    }
    tooltip.show({ ...shown.tooltip, anchor: { x: 200, y: 20, width: 34, height: 34 } });
    const reopened = Date.now();
    while (view().webContents === released || view().getBounds().height === 64) {
      if (Date.now() - reopened > 5000) throw new Error('The tooltip did not reopen after it was released');
      await settle(20);
    }
    assert.equal(
      await view().webContents.executeJavaScript("document.getElementById('text').textContent"),
      'Collapse sidebar',
    );
    tooltip.destroy();
    console.log(
      'PASS: a hint shows its text and keys in the overlay, leaves with the pointer and reopens after its release',
    );
  })(),
);
