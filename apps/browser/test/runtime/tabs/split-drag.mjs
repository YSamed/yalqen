import assert from 'node:assert/strict';
import { finish, openTabs, settle } from '../../helpers/interface-harness.mjs';

finish(
  (async () => {
    const { actions, eventually, center, mouse, drag, run, manager, show } = await openTabs('split-drag', {
      records: ['a', 'b', 'c', 'd'].map((id) => ({ id })),
    });
    await eventually("document.querySelectorAll('aside button.select').length === 4");
    const splits = () => actions.filter(({ type }) => ['preview-split', 'split-tab', 'unsplit-tab'].includes(type));
    const row = await center('aside button.select[title="https://c.example/"]');
    const page = await center('section.page');
    // Near the sidebar the row is still being reordered; only well inside the page does it split.
    const edge = { x: Math.round(page.left) + 30, y: page.y };
    const left = { x: Math.round(page.left) + 140, y: page.y };
    const right = { x: Math.round(page.right) - 140, y: page.y };
    const dragToRight = (from, ...through) =>
      drag(from, [{ x: from.x + 10, y: page.y }, { x: from.x + 40, y: page.y }, ...through, right], { release: false });

    await dragToRight(row, edge);
    await eventually("document.querySelector('.split-drop') && !document.querySelector('.split-drop.left')");
    await mouse('mouseMove', left);
    await eventually("!!document.querySelector('.split-drop.left')");
    await mouse('mouseUp', left);
    await eventually("!document.querySelector('.split-drop')");
    await settle();
    // The edge would have been a drop on the left half first.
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

    manager.splits.push(['a', 'b']);
    show();
    await eventually("!!document.querySelector('aside .split-separate') && !!document.querySelector('.pane-separate')");
    await dragToRight(await center('aside .split-row'));
    await mouse('mouseUp', right);
    await settle();
    assert.deepEqual(splits(), []);
    assert.equal(await run("!!document.querySelector('.split-drop')"), false);
    console.log('PASS: a tab already on screen does not offer to split with itself');

    for (const selector of ['.pane-separate', 'aside .split-separate']) {
      actions.length = 0;
      // The sidebar button takes the pointer only while its row is hovered, which a hidden window never reports.
      await run(`document.querySelector('${selector}').click()`);
      await settle();
      assert.deepEqual(
        splits().map(({ type }) => type),
        ['unsplit-tab'],
        selector,
      );
    }
    console.log('PASS: the toolbar and the sidebar row each have a button that separates split tabs');
  })(),
);
