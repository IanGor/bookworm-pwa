import { expect, test } from './browser-fixture.js';
import { insets, simulateInsets } from './reader-helpers.js';

async function seedLibrary(page, count) {
  await page.goto('/');
  await page.evaluate(async count => {
    const { addBook } = await import('/db.js');
    await Promise.all(Array.from({ length: count }, (_, i) => addBook({
      id: i.toString(16).padStart(2, '0'),
      title: i === 1 ? 'Утро у реки' : 'Книга ' + i,
      author: i === 2 ? 'Тестовый Автор' : 'Степан',
      finished: i % 2 === 0,
      percent: i === 1 ? 32 : 0,
      lastOpened: -i,
    }, new Blob())));
  }, count);
  await page.reload();
  await expect(page.locator('#books li')).toHaveCount(count);
}

test('library title collapses, and search respects the persisted reading filter', async ({ page }) => {
  await page.setViewportSize({ width: 834, height: 1210 });
  await seedLibrary(page, 40);
  const safe = insets(false);
  await simulateInsets(page, safe);
  const settings = page.locator('#library-settings');
  const full = await settings.boundingBox();
  await page.evaluate(() => {
    document.documentElement.dataset.standaloneTest = '';
    document.documentElement.dataset.windowControls = '';
  });
  await expect.poll(async () => (await settings.boundingBox()).x - full.x).toBe(76);
  const header = page.locator('.library-header');
  await page.evaluate(() => window.scrollTo(0, 620));
  await expect(header).toHaveAttribute('data-collapsed', '');
  await expect(page.locator('.library-compact-title')).toHaveCSS('opacity', '1');
  expect((await header.boundingBox()).y).toBe(0);
  expect((await settings.boundingBox()).y).toBeGreaterThanOrEqual(safe.top);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.locator('.library-compact-title')).toHaveCSS('opacity', '0');
  await expect(page.locator('#resume')).toContainText('32%');

  const search = page.locator('#book-search');
  await search.fill('авТОР');
  await expect(page.locator('#books .book')).toHaveText(/Книга 2/);
  const filter = page.locator('#filter');
  await filter.selectOption('true');
  await expect(page.locator('#empty')).toContainText('Книги не найдены');
  await search.fill('Степан реки');
  await expect(page.locator('#books .book')).toHaveText(/Утро у реки/);
  await page.reload();
  await expect(filter).toHaveValue('true');
  await expect(page.locator('#books li')).toHaveCount(20);
});

test('book context menu handles held input, keyboard, editing, and destructive confirmation', async ({ browserName, context, page }) => {
  await page.setViewportSize({ width: 1210, height: 834 });
  await seedLibrary(page, 3);
  await page.locator('#book-search').fill('Утро');
  const book = page.locator('#books .book');
  const box = await book.boundingBox();
  const point = { x: box.x + 12, y: box.y + 100 };
  const menu = page.locator('#book-actions-sheet');
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
  await page.mouse.move(point.x - 24, point.y);
  await page.waitForTimeout(540);
  await expect(menu).toBeHidden();
  await page.mouse.up();

  const touch = browserName === 'chromium' ? await context.newCDPSession(page) : null;
  if (touch) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  } else {
    await page.mouse.move(point.x, point.y);
    await page.mouse.down();
  }
  await expect(menu).toBeVisible();
  if (touch) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else {
    await page.mouse.up();
  }
  await expect(menu).toBeVisible();
  await expect(page.locator('#reader')).toBeHidden();
  for (const action of await menu.getByRole('button').all()) {
    const { width, height } = await action.boundingBox();
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThanOrEqual(44);
  }
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(book).toBeFocused();
  await page.keyboard.press('Shift+F10');
  await expect(menu).toBeVisible();
  await page.locator('#action-info').tap();
  const info = page.locator('#book-info');
  await expect(info).toBeVisible();
  const cancel = info.getByRole('button', { name: 'Отмена' });
  const done = info.getByRole('button', { name: 'Готово' });
  expect((await cancel.boundingBox()).x).toBeLessThan((await done.boundingBox()).x);
  await page.locator('#info-title').fill('Утро на реке');
  await done.tap();
  await expect(book).toHaveText(/Утро на реке/);
  await expect(book).toBeFocused();

  await page.locator('.book-actions').tap();
  await page.locator('#action-delete').tap();
  const confirmation = page.locator('#book-delete-sheet');
  await expect(confirmation).toContainText('Утро на реке');
  for (const action of await confirmation.getByRole('button').all()) {
    const { width, height } = await action.boundingBox();
    expect(width).toBeGreaterThanOrEqual(44);
    expect(height).toBeGreaterThanOrEqual(44);
  }
  await confirmation.getByRole('button', { name: 'Отмена' }).tap();
  await expect(book).toBeVisible();
  await expect(page.locator('.book-actions')).toBeFocused();
  await page.locator('.book-actions').tap();
  await page.locator('#action-delete').tap();
  await page.locator('#confirm-delete').tap();
  await expect(page.locator('#empty')).toContainText('Книги не найдены');
  await expect(page.locator('#book-search')).toBeFocused();
  await page.reload();
  await expect(page.locator('#books li')).toHaveCount(2);
});
