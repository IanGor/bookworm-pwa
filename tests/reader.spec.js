import { expect, test } from './browser-fixture.js';
import { books, configure, insets, longPressText, observeReader, simulateInsets } from './reader-helpers.js';

async function auditControls(page, scope, safe) {
  const size = page.viewportSize();
  const targets = scope.locator('button:visible, input:visible, select:visible, textarea:visible, a[href]:visible, summary:visible');
  expect(await targets.count()).toBeGreaterThan(0);
  let stripChecked = 0;
  for (const target of await targets.all()) {
    const info = await target.evaluate(element => ({
      name: element.id || element.localName + ' ' + element.textContent.trim(),
      inStrip: Boolean(element.closest('#page-strip')),
    }));
    if (info.inStrip && ++stripChecked > 3) continue;
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    expect(box.width, info.name).toBeGreaterThanOrEqual(44);
    expect(box.height, info.name).toBeGreaterThanOrEqual(44);
    if (!info.inStrip) {
      expect(box.x, info.name).toBeGreaterThanOrEqual(safe.left - .5);
      expect(box.x + box.width, info.name).toBeLessThanOrEqual(size.width - safe.right + .5);
    }
    expect(box.y, info.name).toBeGreaterThanOrEqual(safe.top - .5);
    expect(box.y + box.height, info.name).toBeLessThanOrEqual(size.height - safe.bottom + .5);
  }
  const sizes = await scope.evaluate(root => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const sizes = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const element = node.parentElement;
      const style = getComputedStyle(element);
      if (node.textContent.trim() && element.getClientRects().length && style.visibility === 'visible') {
        sizes.push({ text: node.textContent.trim(), size: parseFloat(style.fontSize) });
      }
    }
    return sizes;
  });
  for (const { text, size } of sizes) expect(size, text).toBeGreaterThanOrEqual(11);
}

async function auditLabels(page, safe) {
  const size = page.viewportSize();
  const paper = await page.locator('#page').boundingBox();
  const frame = await page.evaluate(() => window.readerFrames.at(-1));
  const vertical = paper.height * frame.verticalMargin / frame.height;
  const labels = page.locator('#page-labels :is(span, small):visible');
  expect(await labels.count()).toBeGreaterThan(0);
  for (const label of await labels.all()) {
    const box = await label.boundingBox();
    const isTop = await label.evaluate(element => element.matches('span'));
    expect(box.x).toBeGreaterThanOrEqual(safe.left);
    expect(box.y).toBeGreaterThanOrEqual(safe.top);
    expect(box.x + box.width).toBeLessThanOrEqual(size.width - safe.right);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height - safe.bottom);
    if (isTop) expect(box.y + box.height).toBeLessThan(paper.y + vertical);
    else expect(box.y).toBeGreaterThan(paper.y + paper.height - vertical);
  }
}

function contrast([first, second]) {
  const luminance = hex => [0, 2, 4].map((index, i) => {
    const channel = parseInt(hex.slice(index + 1, index + 3), 16) / 255;
    const linear = channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    return linear * [.2126, .7152, .0722][i];
  }).reduce((sum, channel) => sum + channel, 0);
  const a = luminance(first.length === 4 ? '#' + [...first.slice(1)].map(c => c.repeat(2)).join('') : first);
  const b = luminance(second);
  return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

const scenarios = [
  { width: 834, height: 1210 },
  { width: 1210, height: 834 },
  { width: 1024, height: 1366 },
  { width: 820, height: 1180 },
];

for (const viewport of scenarios) {
  test('reader and safe-area at ' + viewport.width, async ({ page, browserName }) => {
    const safe = insets(viewport.width > viewport.height);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.setViewportSize(viewport);
    await observeReader(page);
    await page.goto('/');
    await simulateInsets(page, safe);
    await expect(page.locator('#empty')).toBeVisible();
    await auditControls(page, page.locator('#library'), safe);
    await page.locator('#files').setInputFiles(books[0]);
    const canvas = page.locator('#page');
    await expect(canvas).toBeVisible({ timeout: 15_000 });
    await expect(canvas).toHaveAttribute('aria-label', /^Страница 1 из/);
    await auditLabels(page, safe);
    await page.touchscreen.tap(viewport.width / 2, viewport.height * .75);
    await expect(canvas).toHaveAttribute('aria-label', viewport.width > viewport.height ? /^Страница 3 из/ : /^Страница 2 из/);
    await expect.poll(() => page.evaluate(async () => {
      const { books } = await import('/db.js');
      return (await books())[0].position;
    })).not.toEqual([0, 0]);
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    await expect(page.locator('#toc-button')).toBeVisible();
    await auditControls(page, page.locator('#reader'), safe);

    const nav = page.locator('#reader-dialog');
    await page.locator('#toc-button').tap();
    await expect(nav.getByRole('button', { name: 'Главы' })).toBeVisible();
    expect((await nav.boundingBox()).width).toBeLessThanOrEqual(480);
    await auditControls(page, nav, safe);
    await nav.getByRole('button', { name: /Свет в окне/ }).tap();
    await expect(page.locator('#page-labels span').last()).toHaveText('Свет в окне');

    const settings = page.locator('#settings');
    await page.locator('#reader-settings').tap();
    await expect(settings).toBeVisible();
    expect((await settings.boundingBox()).width).toBeLessThanOrEqual(480);
    await auditControls(page, settings, safe);
    await settings.locator('summary').tap();
    await auditControls(page, settings, safe);
    await configure(page, { columns: '2', margins: 'compact', lineSpacing: 'tight' });
    await settings.locator('header button').tap();
    await expect(settings).toBeHidden();
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    await expect(page.locator('#toc-button')).toBeHidden();
    await expect(page.locator('#page-labels > div')).toHaveCount(2);
    await auditLabels(page, safe);

    await longPressText(page, browserName);
    const selection = page.locator('#selection-tools');
    expect((await selection.boundingBox()).width).toBeLessThanOrEqual(480);
    await auditControls(page, selection, safe);
    await selection.getByRole('button', { name: 'Сохранить цитату' }).tap();
    await expect(selection).toBeHidden();
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    await page.locator('#toc-button').tap();
    await nav.getByRole('button', { name: 'Цитаты' }).tap();
    await expect(nav.locator('.toc .remove-mark')).toHaveCount(1);

    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    expect(errors).toEqual([]);
  });
}

test('theme contrast and stored settings survive reload', async ({ page }) => {
  await page.setViewportSize(scenarios[0]);
  await page.addInitScript(() => {
    if (!localStorage.getItem('bookworm-settings')) {
      localStorage.setItem('bookworm-settings', JSON.stringify({
        font: 'Literata', size: 26, columns: 2, margins: 'wide', lineSpacing: 'loose', theme: 'amber',
      }));
    }
  });
  await page.goto('/');
  await page.locator('#library-settings').tap();
  const settings = page.locator('#settings');
  await expect(settings.locator('#size-readout')).toHaveText('26');
  await expect(settings.locator('[data-theme-value=amber]')).toHaveAttribute('aria-pressed', 'true');
  await settings.locator('summary').tap();
  for (const [id, value] of Object.entries({ font: 'Literata', columns: '2', margins: 'wide', 'line-spacing': 'loose' })) {
    const control = settings.locator('#' + id);
    if (id === 'font') await expect(control).toHaveValue(value);
    else await expect(control.locator('input[value="' + value + '"]')).toBeChecked();
  }

  const pairs = [
    ['ink', 'background'], ['muted', 'background'], ['ink', 'surface'], ['muted', 'surface'],
    ['page-ink', 'page'], ['page-muted', 'page'], ['page-muted', 'page-panel'],
    ['accent', 'background'], ['accent', 'surface'], ['on-accent', 'accent'], ['danger', 'background'],
  ];
  for (const theme of ['day', 'night', 'sepia', 'light-amber', 'amber', 'auto']) {
    await settings.locator('[data-theme-value="' + theme + '"]').tap();
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'auto' ? 'day' : theme);
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bookworm-settings')).theme)).toBe(theme);
    const colors = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return Object.fromEntries([...style].filter(key => key.startsWith('--')).map(key => [key.slice(2), style.getPropertyValue(key).trim()]));
    });
    for (const pair of pairs) expect(contrast(pair.map(key => colors[key])), theme + ' ' + pair.join('/')).toBeGreaterThanOrEqual(4.5);
    await expect(page.locator('meta[name=theme-color][media*="light"]')).toHaveAttribute('content', colors.background);
    if (theme !== 'auto') {
      await expect(page.locator('meta[name=theme-color][media*="dark"]')).toHaveAttribute('content', colors.background);
    }
    for (const surface of ['background', 'surface']) {
      expect(contrast([colors['control-edge'], colors[surface]]), theme + ' control/' + surface).toBeGreaterThanOrEqual(3);
    }
  }
  await page.reload();
  await page.locator('#library-settings').tap();
  await expect(settings.locator('[data-theme-value=auto]')).toHaveAttribute('aria-pressed', 'true');
  await expect(settings.locator('#size-readout')).toHaveText('26');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'night');
  await expect(page.locator('meta[name=theme-color][media*="dark"]')).toHaveAttribute('content', '#201f1b');
});

test('installed assets and library reopen offline after rotation', async ({ context, page }) => {
  await page.setViewportSize(scenarios[0]);
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await page.locator('#files').setInputFiles(books[0]);
  const canvas = page.locator('#page');
  await expect(canvas).toBeVisible({ timeout: 15_000 });
  await page.touchscreen.tap(417, 900);
  await expect(canvas).toHaveAttribute('aria-label', /^Страница 2 из/);
  await page.touchscreen.tap(417, 605);
  await page.locator('#back').tap();
  await expect(page.locator('.resume-book')).toBeVisible();
  const safe = insets(false);
  await simulateInsets(page, safe);
  await auditControls(page, page.locator('#library'), safe);
  await page.locator('.book-actions').tap();
  await page.locator('#action-info').tap();
  const info = page.locator('#book-info');
  await expect(info).toBeVisible();
  await auditControls(page, info, safe);
  await info.getByRole('button', { name: 'Отмена' }).tap();
  await context.setOffline(true);
  await page.reload();
  await page.locator('.resume-book').tap();
  await expect(canvas).toHaveAttribute('aria-label', /^Страница 2 из/);
  await page.setViewportSize(scenarios[1]);
  await simulateInsets(page, insets(true));
  await expect.poll(() => canvas.evaluate(element => element.height)).toBe((834 - 24 - 20) * 2);
  await expect(canvas).toBeVisible();
});

for (const viewport of scenarios.slice(0, 2)) {
  test('standalone chrome, window controls and panels at ' + viewport.width, async ({ page }) => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    await page.setViewportSize(viewport);
    await page.addInitScript(({ width, height }) => {
      Object.defineProperties(screen, {
        width: { get: () => width },
        height: { get: () => height },
      });
    }, viewport);
    await page.goto('/?standalone=test');
    const root = page.locator('html');
    const landscape = viewport.width > viewport.height;
    const safe = insets(landscape);
    await simulateInsets(page, safe);
    await expect(root).toHaveAttribute('data-standalone', '');
    await expect(root).not.toHaveAttribute('data-window-controls');
    await expect(page.locator('meta[name=viewport]')).toHaveAttribute('content', /^width=device-width, initial-scale=1$/);
    await expect(page.locator('meta[name=apple-mobile-web-app-capable]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name=mobile-web-app-capable]')).toHaveAttribute('content', 'yes');
    await expect(page.locator('meta[name=apple-mobile-web-app-status-bar-style]')).toHaveAttribute('content', 'default');
    expect(await (await page.request.get('/manifest.webmanifest')).json()).toMatchObject({
      display: 'standalone', display_override: ['standalone'], background_color: '#f7f3eb', theme_color: '#f7f3eb',
    });

    const opaque = async selector => {
      expect(await page.locator(selector).evaluate(element => {
        const { backgroundColor, backdropFilter, webkitBackdropFilter } = getComputedStyle(element);
        return [backgroundColor, backdropFilter ?? webkitBackdropFilter];
      })).toEqual(['rgb(247, 243, 235)', 'none']);
    };
    await opaque('.library-header');
    await page.locator('#files').setInputFiles(books[0]);
    const canvas = page.locator('#page');
    const status = page.locator('#status');
    await expect(canvas).toBeVisible();
    await expect(status).toBeHidden();
    await expect(canvas).toHaveAttribute('aria-label', /^Страница 1 из/);
    await page.touchscreen.tap(viewport.width / 2, viewport.height * .75);
    await expect(canvas).toHaveAttribute('aria-label', viewport.width > viewport.height ? /^Страница 3 из/ : /^Страница 2 из/);
    await expect.poll(() => page.evaluate(async () => {
      const { books } = await import('/db.js');
      return (await books())[0].position;
    })).not.toEqual([0, 0]);
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    const back = page.locator('#back');
    await expect(back).toBeVisible();
    await opaque('#reader-header');
    await expect(page.locator('#page-labels')).toHaveCSS('opacity', '0');
    const footerBox = await page.locator('#reader-footer').boundingBox();
    const positionBox = await page.locator('.reader-position').boundingBox();
    expect(positionBox.width / footerBox.width).toBeGreaterThanOrEqual(.85);
    const thumbs = page.locator('#page-strip .page-thumb');
    await expect(thumbs.first()).toBeVisible();
    const secondThumb = thumbs.nth(2);
    if (await secondThumb.count()) {
      await secondThumb.tap();
      await expect(page.locator('#return-origin')).toBeVisible();
      await page.locator('#return-origin').tap();
      await expect(page.locator('#return-origin')).toBeHidden();
      await expect(canvas).toHaveAttribute('aria-label', viewport.width > viewport.height ? /^Страница 3 из/ : /^Страница 2 из/);
    }
    await page.locator('#bookmark').tap();
    await expect(page.locator('#reader')).toHaveAttribute('data-bookmarked', '');
    await page.locator('#bookmark').tap();
    await expect(page.locator('#reader')).not.toHaveAttribute('data-bookmarked', '');
    await page.locator('#tts-button').tap();
    const ttsBar = page.locator('#tts-bar');
    await expect(ttsBar).toBeVisible();
    await expect(ttsBar.locator('#tts-voice option')).toHaveCount(6);
    await expect(ttsBar.locator('#tts-setup')).toBeVisible();
    await ttsBar.locator('#tts-api-key').fill('test-gemini-key');
    await ttsBar.locator('#tts-key-save').tap();
    await expect(ttsBar.locator('#tts-setup')).toBeHidden();
    await ttsBar.locator('#tts-close').tap();
    await expect(ttsBar).toBeHidden();
    await page.touchscreen.tap(viewport.width / 2, viewport.height / 2);
    await expect(back).toBeVisible();
    const initial = await back.boundingBox();
    expect(initial.y).toBeGreaterThanOrEqual(safe.top);
    const panels = [
      ['#reader-settings', '#settings'],
      ['#toc-button', '#reader-dialog'],
    ];
    for (const [trigger, id] of panels) {
      const button = page.locator(trigger);
      await button.tap();
      const panel = page.locator(id);
      const close = panel.getByRole('button', { name: 'Закрыть' });
      await expect(close).toBeVisible();
      const box = await panel.boundingBox();
      const anchor = await button.boundingBox();
      const control = await close.boundingBox();
      expect(box.width).toBeLessThanOrEqual(420);
      expect(control.x + control.width).toBeGreaterThan(box.x + box.width - 22);
      expect(control.y).toBeLessThan(box.y + 22);
      if (landscape) {
        expect(box.y).toBeCloseTo(anchor.y + anchor.height + 8, 0);
        expect(box.x + box.width).toBeCloseTo(anchor.x + anchor.width, 0);
        const arrow = await panel.evaluate(node => parseFloat(getComputedStyle(node, '::after').right));
        expect(box.x + box.width - arrow).toBeCloseTo(anchor.x + anchor.width / 2, 0);
      } else {
        expect(box.y + box.height).toBeCloseTo(viewport.height - safe.bottom - 16, 0);
        expect(await panel.evaluate(node => getComputedStyle(node, '::before').height)).toBe('5px');
      }
      if (id === '#settings') {
        await panel.locator('#layout-settings summary').tap();
        for (const [group, minShare] of [['#columns', .28], ['#margins', .28]]) {
          const track = await panel.locator(`${group} .segments`).boundingBox();
          const active = await panel.locator(`${group} .segments input:checked + span`).boundingBox();
          expect(active.width / track.width).toBeGreaterThanOrEqual(minShare);
        }
        await panel.locator('#layout-settings summary').tap();
      }
      await close.tap();
    }

    async function waitForLayout(height) {
      await expect(canvas).toHaveJSProperty('height', (height - safe.top - safe.bottom) * 2);
      await expect(status).toBeHidden();
    }
    const reduced = { width: 580, height: 760 };
    await page.setViewportSize(reduced);
    await expect(root).toHaveAttribute('data-window-controls', '');
    expect((await back.boundingBox()).x - initial.x).toBe(76);
    await waitForLayout(reduced.height);
    await page.locator('#reader-settings').tap();
    const sheet = page.locator('#settings');
    await expect(sheet).not.toHaveClass(/anchored-panel/);
    await expect(sheet.locator('#brightness')).toHaveCount(0);
    await sheet.getByRole('button', { name: 'Увеличить шрифт' }).tap();
    await expect(sheet.locator('#size-readout')).toHaveText('20.5');
    await sheet.getByRole('button', { name: 'Увеличить шрифт' }).tap();
    await expect(sheet.locator('#size-readout')).toHaveText('21');
    await sheet.getByRole('button', { name: 'Уменьшить шрифт' }).tap();
    await expect(sheet.locator('#size-readout')).toHaveText('20.5');
    await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bookworm-settings'))))
      .toMatchObject({ size: 20.5 });
    await sheet.getByRole('button', { name: 'Закрыть' }).tap();
    await page.setViewportSize(viewport);
    await expect(root).not.toHaveAttribute('data-window-controls');
    expect((await back.boundingBox()).x).toBe(initial.x);
    await waitForLayout(viewport.height);
    await back.tap();
    await expect(page.locator('#library')).toBeVisible();

    await page.setViewportSize(reduced);
    await page.goto('/');
    await expect(root).not.toHaveAttribute('data-standalone');
    await expect(root).not.toHaveAttribute('data-window-controls');
    expect(errors).toEqual([]);
  });
}
