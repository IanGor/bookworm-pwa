import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';

const source = readFileSync(new URL('./fixtures/river.fb2', import.meta.url), 'utf8');
const titles = ['Утро у реки', 'Тихий берег', 'Старая пристань', 'Мокрый сад', 'Каменная лестница', 'Перед закатом'];
export const books = titles.map(title => ({
  name: title + '.fb2',
  mimeType: 'application/xml',
  buffer: Buffer.from(source.replace('<book-title>Утро у реки</book-title>', '<book-title>' + title + '</book-title>')),
}));

export async function observeReader(page) {
  await page.addInitScript(() => {
    window.readerFrames = [];
    const Worker = window.Worker;
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', ({ data }) => {
          const value = data.value;
          const frame = value?.image ?? value;
          if (value?.cells) {
            window.readerSelection = { cells: value.cells, text: value.text ?? window.readerSelection?.text };
          }
          if (frame?.parts) {
            const { parts, width, height, horizontalMargin, verticalMargin, location } = frame;
            window.readerFrames.push({ columns: parts.length, width, height, horizontalMargin, verticalMargin, location });
          }
        });
      }
    };
  });
}

export async function configure(page, values) {
  const count = await page.evaluate(() => window.readerFrames.length);
  for (const [key, value] of Object.entries(values)) {
    const control = page.locator('#' + (key === 'lineSpacing' ? 'line-spacing' : key));
    if (await control.evaluate(element => element.matches('select'))) await control.selectOption(value);
    else await control.locator('input[value="' + value + '"]').check();
  }
  await expect.poll(() => page.evaluate(keys => {
    const saved = JSON.parse(localStorage.getItem('bookworm-settings') ?? '{}');
    return Object.fromEntries(keys.map(key => [key, String(saved[key])]));
  }, Object.keys(values))).toEqual(values);
  await expect.poll(() => page.evaluate(() => window.readerFrames.length)).toBeGreaterThan(count);
}

export async function longPressText(page, browserName) {
  const { x, y } = await page.locator('#page').evaluate(canvas => {
    const rect = canvas.getBoundingClientRect();
    const { width, height } = canvas;
    const rgba = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    // Find a glyph in body text, below the chapter title.
    for (let row = Math.floor(height * .22); row < height * .74; row++) {
      for (let col = Math.floor(width * .18); col < width * .38; col++) {
        const offset = (row * width + col) * 4;
        if (Math.abs(rgba[offset] - rgba[0]) > 75) {
          return { x: rect.x + col / width * rect.width, y: rect.y + row / height * rect.height };
        }
      }
    }
    throw new Error('No reading text on the canvas');
  });
  const tools = page.locator('#selection-tools');
  if (browserName === 'chromium') {
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    await expect(tools).toBeVisible();
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await client.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await expect(tools).toBeVisible();
    await page.mouse.up();
  }
}

export const insets = landscape => ({ top: 24, right: landscape ? 24 : 0, bottom: 20, left: landscape ? 24 : 0 });
export function simulateInsets(page, edges) {
  return page.evaluate(edges => {
    for (const [edge, inset] of Object.entries(edges)) {
      document.documentElement.style.setProperty('--safe-' + edge, inset + 'px');
    }
  }, edges);
}
