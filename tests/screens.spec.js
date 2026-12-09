import { mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { expect, test } from './browser-fixture.js';
import { books, configure, insets, longPressText, observeReader, simulateInsets } from './reader-helpers.js';

const phase = process.env.BOOKWORM_SCREENS;
for (const landscape of [false, true]) {
  const orientation = landscape ? 'landscape' : 'portrait';
  test('UX screenshots ' + orientation, async ({ page, browserName }, info) => {
    test.setTimeout(120_000);
    const viewport = landscape ? { width: 1210, height: 834 } : { width: 834, height: 1210 };
    await page.setViewportSize(viewport);
    await observeReader(page);
    await page.goto(phase === 'ipados-after' ? '/?standalone=test' : '/');
    const safe = insets(landscape);
    if (phase === 'after' || phase.startsWith('ipados-')) {
      await simulateInsets(page, safe);
    } else {
      // Substitute native env() in the original stylesheet to simulate the same iPad.
      const css = await (await page.request.get('/style.css')).text();
      await page.addStyleTag({ content: css.replace(/env\(safe-area-inset-(top|right|bottom|left)\)/g,
        (_, edge) => safe[edge] + 'px') });
    }
    const directory = 'docs/screens';
    mkdirSync(directory, { recursive: true });
    const shots = [];
    const snap = async name => {
      if (phase.startsWith('ipados-') && !['empty', 'library', 'controls', 'navigation', 'settings', 'layout', 'selection'].includes(name)) return;
      const prefix = phase + '-' + orientation + '-' + name;
      const png = info.outputPath(prefix + '.png');
      await page.screenshot({ path: png, animations: 'disabled' });
      execFileSync('magick', [png, '-resize', '65%', '-quality', '82', directory + '/' + prefix + '.webp']);
      shots.push(name);
    };
    const settings = page.locator('#settings');
    const closeSettings = async () => {
      await settings.locator('header button').tap();
      await expect(settings).toBeHidden();
    };
    const openSettings = async () => {
      await page.locator('#reader-settings').tap();
      await expect(settings).toBeVisible();
    };
    const toggle = () => page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    const label = () => page.locator('#page-labels span').first();

    await snap('empty');
    await page.locator('#files').setInputFiles(books);
    await expect(page.locator('#books .book')).toHaveCount(6, { timeout: 35_000 });
    await snap('library');
    await page.locator('#books .book').filter({ hasText: 'Утро у реки' }).tap();
    await expect(page.locator('#page')).toBeVisible();
    await expect(label()).toHaveText('Утро у реки');
    await snap('single-book-normal');
    await longPressText(page, browserName);

    const measure = () => page.evaluate(() => {
      const { cells, text } = window.readerSelection;
      const frame = window.readerFrames.at(-1);
      const measured = [];
      for (let column = 0; column < frame.columns; column++) {
        const lines = Map.groupBy(cells.filter(cell => Math.floor(cell[2] / frame.width) === column),
          cell => Math.round(cell[3] / 2));
        const lengths = [...lines.values()].map(row => {
          const start = Math.min(...row.map(cell => cell[0]));
          const end = Math.max(...row.map(cell => cell[1]));
          return text.slice(start, end).trim().length;
        }).filter(length => length >= 25).sort((a, b) => a - b);
        measured.push({ median: lengths[Math.floor(lengths.length / 2)], max: lengths.at(-1), count: lengths.length });
      }
      return { ...frame, measured };
    });
    const single = await measure();
    await snap('selection');
    await page.locator('#clear').tap();
    await toggle();
    await expect(page.locator('#back')).toBeVisible();
    await snap('controls');
    await page.locator('#toc-button').tap();
    await expect(page.locator('#reader-dialog')).toBeVisible();
    await snap('navigation');
    await page.locator('#reader-dialog header button').tap();
    await openSettings();
    await snap('settings');
    await settings.locator('summary').tap();
    await snap('layout');
    const change = async (values, name, columns = 1) => {
      await configure(page, values);
      await closeSettings();
      await expect(page.locator('#page-labels > div')).toHaveCount(columns);
      await toggle();
      await expect(page.locator('#back')).toBeHidden();
      await snap(name);
    };
    await change({ margins: 'compact', lineSpacing: 'tight', columns: '1' }, 'single-compact-tight');
    await toggle();
    await openSettings();
    await settings.locator('summary').tap();
    await change({ margins: 'wide', lineSpacing: 'loose', columns: '1' }, 'single-wide-loose');
    await toggle();
    await openSettings();
    await settings.locator('summary').tap();
    await change({ margins: 'book', lineSpacing: 'normal', columns: '2' }, 'spread-book-normal', 2);
    await longPressText(page, browserName);
    const spread = await measure();
    if (phase === 'after') {
      expect(single.measured[0].median).toBeGreaterThanOrEqual(55);
      expect(single.measured[0].median).toBeLessThanOrEqual(75);
      if (landscape) {
        for (const column of spread.measured) {
          expect(column.median).toBeGreaterThanOrEqual(45);
          expect(column.median).toBeLessThanOrEqual(60);
        }
      }
    }
    await page.locator('#clear').tap();
    await toggle();
    await openSettings();
    await settings.locator('summary').tap();
    await change({ margins: 'compact', lineSpacing: 'tight' }, 'spread-compact-tight', 2);
    await toggle();
    await openSettings();
    await settings.locator('summary').tap();
    await change({ margins: 'wide', lineSpacing: 'loose' }, 'spread-wide-loose', 2);
    console.log(phase, orientation, JSON.stringify({ single, spread, shots }));
  });
}
