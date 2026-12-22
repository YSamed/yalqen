import assert from 'node:assert/strict';
import { finish, openTabs, settle } from '../../helpers/interface-harness.mjs';

finish(
  (async () => {
    const { actions, eventually, center, mouse, drag } = await openTabs('split-drag', {
      records: ['a', 'b', 'c', 'd'].map((id) => ({ id })),
    });
    await eventually("document.querySelectorAll('aside button.select').length === 4");
    const splits = () => actions.filter(({ type }) => type === 'preview-split' || type === 'split-tab');
    const row = await center('aside button.select[title="https://c.example/"]');
    const page = await center('section.page');
    const left = { x: Math.round(page.left) + 40, y: page.y };
    const right = { x: Math.round(page.right) - 40, y: page.y };
    const dragToRight = (from) =>
      drag(from, [{ x: from.x + 10, y: page.y }, { x: from.x + 40, y: page.y }, right], { release: false });

    await dragToRight(row);
    await eventually("document.querySelector('.split-drop') && !document.querySelector('.split-drop.left')");
    await mouse('mouseMove', left);
    await eventually("!!document.querySelector('.split-drop.left')");
    await mouse('mouseUp', left);
    await eventually("!document.querySelector('.split-drop')");
    await settle();
    assert.deepEqual(splits(), [
      { type: 'preview-split', id: 'c', side: 'right' },
      { type: 'preview-split', id: 'c', side: 'left' },
      { type: 'split-tab', id: 'c', side: 'left' },
    ]);

    actions.length = 0;
    await dragToRight(row);
    await eventually("!!document.querySelector('.split-drop')");
    await mouse('mouseMove', row);
    await eventually("!document.querySelector('.split-drop')");
    await mouse('mouseUp', row);
    await settle();
    assert.deepEqual(splits(), [
      { type: 'preview-split', id: 'c', side: 'right' },
      { type: 'preview-split', id: null, side: 'right' },
    ]);

    actions.length = 0;
    await dragToRight(await center('aside button.select[title="https://a.example/"]'));
    await mouse('mouseUp', right);
    await settle();
    assert.deepEqual(splits(), []);
    console.log(
      'PASS: production Svelte sidebar previews and drops a dragged tab into a split on the hovered page half',
    );
  })(),
);
