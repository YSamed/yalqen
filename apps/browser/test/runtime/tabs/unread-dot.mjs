import assert from 'node:assert/strict';
import { browserState, finish, openInterface, tab } from '../../helpers/interface-harness.mjs';

const inbox = {
  title: 'Inbox (3) - someone@gmail.com - Gmail',
  url: 'https://mail.google.com/mail/u/0/#inbox',
};
const state = (unread) => browserState([tab('a'), tab('b', { ...inbox, unread })], { accent: '#e8590c' });

finish(
  (async () => {
    const { run, eventually, push } = await openInterface('unread-dot', { state: state(true) });

    await eventually("document.querySelectorAll('aside .row').length === 2");
    assert.equal(await run("document.querySelectorAll('aside .unread-dot').length"), 1);
    assert.match(await run("document.querySelector('aside .unread-dot').closest('.row').textContent"), /Inbox \(3\)/);
    assert.match(
      await run(
        "document.querySelector('aside .unread-dot').closest('.row').querySelector('.select').getAttribute('aria-label')",
      ),
      /unread messages/,
    );
    // The wide card sidebar shows the dot after the title instead of on the icon.
    assert.equal(await run("document.querySelector('aside .unread-dot').classList.contains('trailing')"), true);

    push(state(false));
    await eventually("document.querySelectorAll('.unread-dot').length === 0");
    console.log('PASS: an unread mail tab shows one dot after its title, says so to screen readers and loses it');
  })(),
);
