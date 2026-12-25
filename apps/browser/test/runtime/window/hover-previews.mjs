import assert from 'node:assert/strict';
import { browserState, finish, openInterface, settle, tab } from '../../helpers/interface-harness.mjs';
import { codeLiteral } from '../../helpers/code-literal.mjs';
import overlay from '../../../dist/main/window/hover-preview.js';

const { HoverPreview } = overlay;
const state = browserState([
  tab('a'),
  tab('p', { isPrivate: true }),
  tab('m', { title: 'Inbox (2) - someone@gmail.com - Gmail', url: 'https://mail.google.com/mail/u/0/#inbox' }),
]);

finish(
  (async () => {
    const { window, actions, run, eventually, push } = await openInterface('hover-previews', {
      state,
      width: 1000,
      height: 700,
    });
    const rowOf = (title) =>
      `[...document.querySelectorAll('aside li.row')].find((row) => row.textContent.includes(${codeLiteral(title)}))`;
    await eventually("document.querySelectorAll('aside li.row').length === 3");

    assert.equal(await run(`${rowOf('Inbox (2)')}.hasAttribute('data-hover-preview')`), true);
    assert.equal(await run(`${rowOf('Tab a')}.hasAttribute('data-hover-preview')`), true);
    assert.equal(await run(`${rowOf('Tab p')}.hasAttribute('data-hover-preview')`), false);

    const count = actions.length;
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await settle(150);
    assert.equal(
      actions.slice(count).some((action) => action.type === 'show-preview'),
      false,
    );
    const start = Date.now();
    while (!actions.slice(count).some((action) => action.type === 'show-preview')) {
      if (Date.now() - start > 3000) throw new Error('No preview was requested');
      await settle(20);
    }
    const shown = actions.findLast((action) => action.type === 'show-preview').preview;
    assert.equal(shown.tabId, 'm');
    assert.equal(shown.url, 'https://mail.google.com/mail/u/0/#inbox');
    assert.ok(shown.anchor.width > 0 && shown.anchor.height > 0);
    assert.equal(typeof shown.theme.dark, 'boolean');

    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    assert.equal(actions.at(-1).type, 'leave-preview');
    const back = actions.length;
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    assert.equal(actions.slice(back).at(0)?.type, 'show-preview');
    await run(`${rowOf('Inbox (2)')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    const crossing = actions.length;
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await settle(50);
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    await settle(300);
    assert.equal(
      actions.slice(crossing).some((action) => action.type === 'show-preview'),
      false,
    );
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    const shownTab = () => actions.findLast((action) => action.type === 'show-preview').preview.tabId;
    const waitStart = Date.now();
    while (shownTab() !== 'a' && Date.now() - waitStart < 3000) await settle(20);
    assert.equal(shownTab(), 'a');
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerleave'))`);
    await run(`document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    assert.equal(actions.at(-1).type, 'hide-preview');
    const before = actions.length;
    await run(`${rowOf('Tab p')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await settle(700);
    assert.equal(
      actions.slice(before).some((action) => action.type === 'show-preview'),
      false,
    );

    const shownCount = actions.filter((action) => action.type === 'show-preview').length;
    await run(`${rowOf('Tab a')}.dispatchEvent(new PointerEvent('pointerenter'))`);
    await settle(700);
    assert.equal(actions.filter((action) => action.type === 'show-preview').length, shownCount + 1);
    assert.equal(actions.findLast((action) => action.type === 'show-preview').preview.tabId, 'a');
    push({ ...state, sidebarVisible: false });
    await eventually("!document.querySelector('aside.panel')");
    assert.equal(actions.at(-1).type, 'hide-preview');

    const chosen = [];
    const preview = new HoverPreview(window, (choice) => chosen.push(choice));
    const mail = {
      heading: '5 unread',
      items: [
        { primary: 'WeQuel', secondary: 'Ett nytt jobb', meta: '3m', live: false },
        { primary: 'Bob', secondary: 'Lunch', meta: '3h', live: false },
      ],
      message: null,
      footer: '+3 more unread',
    };
    const anchor = { x: 10, y: 120, width: 200, height: 34 };
    const placed = async () => {
      const begun = Date.now();
      while (!preview.isShowing('mail') || !view() || view().getBounds().x < 0) {
        if (Date.now() - begun > 5000) throw new Error('The preview was never placed');
        await settle(20);
      }
      await settle(100);
    };
    const view = () => window.contentView.children.at(-1);
    const card = (script) => view().webContents.executeJavaScript(script);
    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    const bounds = view().getBounds();
    assert.ok(bounds.x + 14 >= 10 + 200, JSON.stringify(bounds));
    assert.ok(bounds.x + bounds.width <= 1000, JSON.stringify(bounds));
    assert.deepEqual(
      await card(
        "[...document.querySelectorAll('.primary')].map((node) => node.textContent).concat(document.getElementById('footer').textContent)",
      ),
      ['WeQuel', 'Bob', '+3 more unread'],
    );

    await card("document.getElementById('card').dispatchEvent(new MouseEvent('mouseenter'))");
    await settle(100);
    preview.release();
    await settle(500);
    assert.equal(preview.isShowing('mail'), true);
    await card("document.getElementById('card').dispatchEvent(new MouseEvent('mouseleave'))");
    await settle(500);
    assert.equal(preview.isShowing('mail'), false);

    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    preview.release();
    assert.equal(preview.isShowing('mail'), true);
    await settle(500);
    assert.equal(preview.isShowing('mail'), false);

    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    await card("document.querySelectorAll('.item')[1].click()");
    await settle(200);
    assert.deepEqual(chosen, [1]);
    assert.equal(preview.isShowing('mail'), false);
    preview.show(preview.begin(), 'mail', mail, anchor, shown.theme);
    await placed();
    await card("document.getElementById('footer').click()");
    await settle(200);
    assert.deepEqual(chosen, [1, 'tab']);

    const late = preview.begin();
    preview.hide();
    const children = window.contentView.children.length;
    preview.show(late, 'mail', { heading: null, items: [], message: 'late', footer: null }, anchor, shown.theme);
    await settle(300);
    assert.equal(window.contentView.children.length, children);
    preview.destroy();
    console.log('PASS: resting on a tab asks for its preview, and the card stays, follows clicks and hides in time');
  })(),
);
