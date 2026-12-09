import { bookFile, customFonts, latestReport, saveBook, saveFonts, saveReport } from './db.js';
import { importBooks, listBooks, setupLibrary } from './library.js';
import { DEFAULT_SIZE, isReducedWindow, pageGeometry } from './geometry.js';
import { createTtsController } from './tts.js';

const byId = id => document.getElementById(id);
const library = byId('library');
const reader = byId('reader');
const paper = byId('paper');
const surface = byId('page-surface');
const canvas = byId('page');
const context = canvas.getContext('2d', { alpha: false });
const fileInput = byId('files');
const status = byId('status');
const root = document.documentElement;
const settingsDialog = byId('settings');
const settingsForm = settingsDialog.querySelector('form');
const segments = ['columns', 'margins', 'line-spacing'];
const readerDialog = byId('reader-dialog');
const mediaTheme = matchMedia('(prefers-color-scheme: dark)');
const standaloneMode = matchMedia('(display-mode: standalone)');
const widePanel = matchMedia('(min-width: 760px) and (orientation: landscape)');
const standaloneTest = new URLSearchParams(location.search).get('standalone') === 'test' &&
  ['localhost', '127.0.0.1'].includes(location.hostname);
const iPad = /iPad/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
root.toggleAttribute('data-standalone-test', standaloneTest);
root.toggleAttribute('data-apple-mobile', iPad || /iPhone|iPod/.test(navigator.userAgent));
const panelAnchors = new Map();
const storedTheme = localStorage.getItem('bookworm-dark');
const defaults = {
  font: 'PT Serif', size: Number(localStorage.getItem('bookworm-font-size')) || DEFAULT_SIZE,
  columns: 'auto', scroll: false, theme: storedTheme === null ? 'auto' : storedTheme === 'true' ? 'night' : 'day',
  bionic: false, margins: 'book', lineSpacing: 'normal',
};
const settings = { ...defaults, ...JSON.parse(localStorage.getItem('bookworm-settings') ?? '{}') };
const builtIn = ['PT Serif', 'PT Sans', 'Charis SIL', 'Literata'];
let ownFonts = [];
let lastReport;
let active;
let image;
const thumbCache = new Map();
let thumbGeneration = 0;
let thumbObserver = null;
let thumbQueue = [];
let thumbBusy = false;
let thumbTimer = 0;
let stripCenter = null;
let originLocation = null;
let worker;
let busy = false;
let sequence = 0;
let TOC = [];
let selection;
let wholeText;
let cells = [];
let pointer;
let scrollTarget;
let resizeTimer;
let draftSize;
let draftTheme;

let palette;

function showStatus(message = '') {
  status.textContent = message;
  status.hidden = !message;
}

async function run(action, message) {
  if (busy) return;
  busy = true;
  showStatus(message);
  try {
    await action();
    showStatus();
  } catch (error) {
    showStatus(error instanceof Error ? error.message : String(error));
  } finally {
    busy = false;
    if (scrollTarget !== undefined && active && image?.scroll) {
      const target = scrollTarget;
      scrollTarget = undefined;
      go(target);
    }
  }
}

function call(action, args, transfers = []) {
  worker ??= new Worker('./worker.js', { type: 'module' });
  const instance = worker;
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    const onMessage = event => {
      if (event.data.id !== id) return;
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.value);
    };
    const onError = () => {
      cleanup();
      instance.terminate();
      if (worker === instance) worker = undefined;
      reject(new Error('Не удалось запустить движок читалки.'));
    };
    const cleanup = () => {
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
    };
    instance.addEventListener('message', onMessage);
    instance.addEventListener('error', onError);
    instance.postMessage({ id, action, args }, transfers);
  });
}

function geometry() {
  const own = ownFonts.find(font => font.id === settings.font);
  const { surfaceWidth, ...layout } = pageGeometry({
    width: paper.clientWidth, height: paper.clientHeight,
    scale: Math.min(devicePixelRatio || 1, 2), size: settings.size,
    columns: settings.columns, margins: settings.margins,
    spacing: settings.lineSpacing, scroll: settings.scroll,
  });
  surface.style.setProperty('--surface-width', surfaceWidth + 'px');
  return {
    ...layout,
    family: own?.id ?? (builtIn.includes(settings.font) ? settings.font : defaults.font),
    custom: own?.faces.map(bytes => new Uint8Array(bytes)),
    bionic: settings.bionic,
  };
}

function updateWindowChrome() {
  const installed = standaloneTest || standaloneMode.matches || navigator.standalone === true;
  root.toggleAttribute('data-standalone', installed);
  const windowed = installed && (iPad || standaloneTest) &&
    isReducedWindow(innerWidth, innerHeight, screen.width, screen.height);
  root.toggleAttribute('data-window-controls', windowed);
}

function positionPanel(dialog, anchor) {
  const anchored = Boolean(anchor && widePanel.matches);
  dialog.classList.toggle('anchored-panel', anchored);
  if (!anchored) return;
  const target = anchor.getBoundingClientRect();
  dialog.style.setProperty('--anchor-top', target.bottom + 8 + 'px');
  dialog.style.setProperty('--anchor-end', innerWidth - target.right + 'px');
  if (dialog.open) {
    const panel = dialog.getBoundingClientRect();
    const fromRight = panel.right - (target.left + target.width / 2);
    dialog.style.setProperty('--anchor-arrow', Math.max(12, Math.min(fromRight, panel.width - 12)) + 'px');
  }
}

function openPanel(dialog, anchor) {
  panelAnchors.set(dialog, anchor);
  dialog.showModal();
  dialog.focus({ preventScroll: true });
  positionPanel(dialog, anchor);
}

function updateViewport() {
  updateWindowChrome();
  for (const [dialog, anchor] of panelAnchors) {
    if (dialog.open) positionPanel(dialog, anchor);
  }
}

standaloneMode.addEventListener('change', updateViewport);
window.addEventListener('resize', updateViewport);
window.addEventListener('pageshow', updateViewport);
for (const dialog of [settingsDialog, readerDialog]) {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
  });
}

function updateAppearance() {
  root.dataset.theme = settings.theme === 'auto' ? (mediaTheme.matches ? 'night' : 'day') : settings.theme;
  const colors = getComputedStyle(root);
  const chrome = colors.getPropertyValue('--background').trim();
  for (const meta of document.querySelectorAll('meta[name=theme-color]')) {
    meta.content = settings.theme === 'auto' ? meta.dataset.systemColor : chrome;
  }
  palette = Uint32Array.from(['--page', '--page-ink', '--page-muted', '--page-panel', '--page-accent'],
    name => Number.parseInt(colors.getPropertyValue(name).trim().slice(1), 16));
  invalidateThumbs();
}

function invalidateThumbs() {
  thumbCache.clear();
  thumbGeneration++;
  thumbQueue = [];
  clearTimeout(thumbTimer);
  stripCenter = null;
  thumbObserver?.disconnect();
}

function drawThumbCanvas(node, data) {
  node.width = data.width;
  node.height = data.height;
  const ctx = node.getContext('2d');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height), 0, 0);
}

function scheduleThumbDrain(delay = 220) {
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(() => void drainThumbQueue(), delay);
}

async function drainThumbQueue() {
  if (thumbBusy) return;
  thumbBusy = true;
  try {
    while (thumbQueue.length) {
      if (busy || settingsDialog.open || readerDialog.open || reader.hasAttribute('data-immersive')) break;
      const { location, canvas: target, generation } = thumbQueue.shift();
      if (generation !== thumbGeneration || !target.isConnected) continue;
      if (thumbCache.has(location)) {
        drawThumbCanvas(target, thumbCache.get(location));
        continue;
      }
      try {
        const result = await call('thumbnail', { location, palette, maxHeight: 140 });
        if (generation !== thumbGeneration) continue;
        if (thumbCache.size >= 64) thumbCache.delete(thumbCache.keys().next().value);
        thumbCache.set(location, result);
        if (target.isConnected) drawThumbCanvas(target, result);
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 40));
    }
  } finally {
    thumbBusy = false;
  }
}

function requestThumb(location, target) {
  if (thumbCache.has(location)) {
    drawThumbCanvas(target, thumbCache.get(location));
    return;
  }
  if (image && location === image.location && canvas.width && canvas.height) {
    const ctx = target.getContext('2d');
    ctx.drawImage(canvas, 0, 0, target.width, target.height);
    return;
  }
  const generation = thumbGeneration;
  if (!thumbQueue.some(item => item.location === location && item.generation === generation)) {
    thumbQueue.push({ location, canvas: target, generation });
    if (image) thumbQueue.sort((a, b) => Math.abs(a.location - image.location) - Math.abs(b.location - image.location));
  }
  scheduleThumbDrain(220);
}

function updateReturnButton() {
  const button = byId('return-origin');
  if (originLocation === null || !image || originLocation === image.location) {
    button.hidden = true;
    return;
  }
  button.textContent = image.scroll ? '← Назад' : '← Стр. ' + (originLocation + 1);
  button.hidden = false;
}

function renderChapterTicks() {
  const host = byId('chapter-ticks');
  host.replaceChildren();
  if (!image || image.scroll || image.limit <= 0 || !TOC.length) return;
  const seen = new Set();
  for (const entry of TOC) {
    const pos = Math.max(0, Math.min(image.limit, entry.page));
    const pct = Math.round(pos * 1000 / image.limit) / 10;
    if (seen.has(pct) || pct <= 0 || pct >= 100) continue;
    seen.add(pct);
    const tick = document.createElement('i');
    tick.style.left = pct + '%';
    host.append(tick);
  }
}

function selectStripThumb(location, scrollIntoView = true) {
  const strip = byId('page-strip');
  let activeButton = null;
  let bestDelta = Infinity;
  for (const button of strip.children) {
    const delta = Math.abs(Number(button.dataset.location) - location);
    if (delta < bestDelta) {
      bestDelta = delta;
      activeButton = button;
    }
  }
  for (const button of strip.children) {
    button.setAttribute('aria-selected', String(button === activeButton));
  }
  if (activeButton && scrollIntoView) {
    activeButton.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'instant' });
  }
}

function buildPageStrip(focusLocation, force = false) {
  if (!image || reader.hasAttribute('data-immersive') || settingsDialog.open || readerDialog.open) return;
  const strip = byId('page-strip');
  const step = image.scroll ? Math.max(1, image.stride * image.parts.length) : image.parts.length;
  const totalSlots = Math.max(1, Math.floor(image.limit / step) + 1);
  const focusSlot = Math.max(0, Math.min(totalSlots - 1, Math.round(focusLocation / step)));
  const maxSlots = 45;
  let startSlot = 0;
  let endSlot = totalSlots - 1;
  if (totalSlots > maxSlots) {
    const half = 20;
    startSlot = Math.max(0, Math.min(totalSlots - (half * 2 + 1), focusSlot - half));
    endSlot = Math.min(totalSlots - 1, startSlot + half * 2);
  }
  if (!force && stripCenter !== null && strip.children.length > 0 &&
      focusSlot >= Number(strip.dataset.startSlot) + 4 && focusSlot <= Number(strip.dataset.endSlot) - 4) {
    selectStripThumb(focusLocation);
    return;
  }
  stripCenter = focusSlot;
  strip.dataset.startSlot = String(startSlot);
  strip.dataset.endSlot = String(endSlot);
  thumbObserver?.disconnect();
  thumbQueue = [];
  const ratio = (image.width * image.parts.length) / image.height;
  const thumbW = Math.max(48, Math.round(92 * ratio));
  const fragment = document.createDocumentFragment();
  for (let slot = startSlot; slot <= endSlot; slot++) {
    const loc = Math.min(image.limit, slot * step);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'page-thumb';
    button.role = 'option';
    button.dataset.location = String(loc);
    const labelText = image.scroll
      ? Math.round(Math.min(image.count, loc + step) * 100 / image.count) + '%'
      : (image.parts.length === 2 && loc + 1 < image.count ? `${loc + 1}–${loc + 2}` : String(loc + 1));
    button.setAttribute('aria-label', image.scroll ? 'Позиция ' + labelText : 'Страница ' + labelText);
    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = thumbW;
    thumbCanvas.height = 92;
    thumbCanvas.style.width = thumbW + 'px';
    const caption = document.createElement('span');
    caption.textContent = labelText;
    button.append(thumbCanvas, caption);
    button.onclick = () => {
      if (originLocation === null) originLocation = image.location;
      go(loc);
      updateReturnButton();
    };
    fragment.append(button);
  }
  strip.replaceChildren(fragment);
  selectStripThumb(focusLocation, true);
  thumbObserver = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const btn = entry.target;
      thumbObserver.unobserve(btn);
      requestThumb(Number(btn.dataset.location), btn.querySelector('canvas'));
    }
  }, { root: strip, rootMargin: '60px' });
  for (const button of strip.children) thumbObserver.observe(button);
}

function showControls(visible) {
  reader.toggleAttribute('data-immersive', !visible);
  for (const id of ['reader-header', 'reader-footer']) byId(id).inert = !visible;
  if (visible && image) {
    originLocation = null;
    updateReturnButton();
    renderChapterTicks();
    buildPageStrip(image.location, true);
  } else {
    originLocation = null;
    updateReturnButton();
    clearTimeout(thumbTimer);
    thumbQueue = [];
    thumbObserver?.disconnect();
    if (!visible) paper.focus({ preventScroll: true });
  }
}

function toggleControls() {
  showControls(reader.hasAttribute('data-immersive'));
}

function setToc(raw) {
  TOC = raw.split('\n').filter(Boolean).map(line => {
    const [level, page, title] = line.split('\t');
    return { level: Number(level), page: Number(page), title };
  });

}

function chapterAt(page) {
  return TOC.findLast(entry => entry.page <= page)?.title;
}

function updatePageLabels(frame, percent) {
  const labels = byId('page-labels');
  labels.replaceChildren();
  labels.style.setProperty('--columns', frame.parts.length);
  labels.style.setProperty('--text-inset', 100 * frame.horizontalMargin / frame.width + '%');
  labels.style.setProperty('--vertical-band', 100 * frame.verticalMargin / frame.height + '%');
  for (const [index, column] of frame.parts.entries()) {
    const label = document.createElement('div');
    if (column.length) {
      const current = column[0].page;
      const title = document.createElement('span');
      title.textContent = frame.parts.length === 2 && index === 0 ? active.title : chapterAt(current) ?? active.title;
      label.append(title);
      if (!frame.scroll) {
        const number = document.createElement('small');
        number.textContent = String(frame.location + index + 1);
        label.append(number);
      } else if (index === 0) {
        const progress = document.createElement('small');
        progress.textContent = percent + '%';
        label.append(progress);
      }
    }
    labels.append(label);
  }
  labels.hidden = frame.scroll;
  updateBookmark();
}

function bookmarkAtPosition() {
  return (active?.bookmarks ?? []).findIndex(mark => mark.position.every((part, i) => part === image?.position[i]));
}

function updateBookmark() {
  const marked = bookmarkAtPosition() >= 0;
  byId('bookmark').setAttribute('aria-pressed', String(marked));
  reader.toggleAttribute('data-bookmarked', marked);
}
async function paint(frame, persist = true) {
  const { width, height, parts } = frame;
  canvas.width = width * parts.length;
  canvas.height = height;
  context.fillStyle = '#' + frame.background.toString(16).padStart(6, '0');
  context.fillRect(0, 0, canvas.width, canvas.height);
  parts.forEach((column, i) => {
    for (const tile of column) {
      context.putImageData(new ImageData(new Uint8ClampedArray(tile.pixels.buffer), width, tile.height), i * width, tile.y);
      delete tile.pixels;
    }
  });
  image = frame;
  const percent = Math.min(100, Math.round(frame.end * 100 / frame.count));
  updatePageLabels(frame, percent);
  showProgress(frame.location, percent);
  byId('scrubber').max = frame.limit;
  byId('scrubber').value = frame.location;
  if (!reader.hasAttribute('data-immersive')) {
    renderChapterTicks();
    buildPageStrip(frame.location);
    updateReturnButton();
  }
  canvas.setAttribute('aria-label', frame.scroll ? 'Прочитано ' + percent + '%' :
    'Страница ' + (frame.location + 1) + ' из ' + frame.count);
  if (selection || active.highlights?.length) await refreshSelection();
  else drawSelection();
  if (persist) {
    active.position = frame.position;
    active.percent = Math.max(1, percent);
    active.lastOpened = Date.now();
    await saveBook(active);
  }
}

async function openBook(book) {
  const stored = await bookFile(book.id);
  if (!stored) throw new Error('Файл книги отсутствует в библиотеке.');
  const file = await stored.arrayBuffer();
  library.hidden = true;
  reader.hidden = false;
  showControls(false);
  canvas.hidden = true;
  byId('book-title').textContent = book.title;
  try {
    tts.stop();
    byId('tts-bar').hidden = true;
    byId('tts-button').setAttribute('aria-pressed', 'false');
    invalidateThumbs();
    const opened = await call('open', { file, geometry: geometry(), position: book.position, palette }, [file]);
    active = book;
    setToc(opened.toc);
    await paint(opened.image, false);
    active.lastOpened = Date.now();
    active.percent ||= 1;
    await saveBook(active);
    canvas.hidden = false;
    paper.focus({ preventScroll: true });
  } catch (error) {
    active = undefined;
    reader.hidden = true;
    library.hidden = false;
    throw error;
  }
}

async function repaginate() {
  if (!active || !image) return;
  invalidateThumbs();
  const value = await call('resize', { geometry: geometry(), position: active.position, palette });
  setToc(value.toc);
  await paint(value.image, false);
}

function go(location) {
  if (!active || !image) return;
  if (busy) {
    if (image.scroll) scrollTarget = location;
    return;
  }
  location = Math.max(0, Math.min(image.limit, Math.round(location)));
  if (location === image.location) return;
  void run(async () => paint(await call('page', { location, palette })));
}

function turn(delta) {
  if (!image) return;
  if (delta > 0 && image.end >= image.count) return;
  const distance = image.stride * image.parts.length;
  go((scrollTarget ?? image.location) + delta * distance);
}

function saveSettings() {
  localStorage.setItem('bookworm-settings', JSON.stringify(settings));
}

function showSettings(event) {
  if (settingsDialog.open) return;
  const font = byId('font');
  font.replaceChildren(...[
    ...builtIn.map(name => new Option(name, name)),
    ...ownFonts.map(item => new Option(item.name, item.id)),
  ]);
  font.value = settings.font;
  draftSize = settings.size;
  draftTheme = settings.theme;
  syncQuickSettings();
  settingsForm.elements.columns.value = String(settings.columns);
  byId('scroll').value = settings.scroll;
  settingsForm.elements.margins.value = settings.margins;
  settingsForm.elements['line-spacing'].value = settings.lineSpacing;
  byId('bionic').checked = settings.bionic;
  byId('recent-report').hidden = !lastReport;
  byId('layout-settings').open = false;
  openPanel(settingsDialog, event.currentTarget);
}

function formatSize(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function syncQuickSettings() {
  byId('size-readout').textContent = formatSize(draftSize);
  byId('size-down').disabled = draftSize <= 16;
  byId('size-up').disabled = draftSize >= 46;
  for (const tile of settingsDialog.querySelectorAll('[data-theme-value]')) {
    tile.setAttribute('aria-pressed', String(tile.dataset.themeValue === draftTheme));
  }
}

async function applySettings() {
  const previous = { ...settings };
  Object.assign(settings, {
    font: byId('font').value || settings.font,
    size: draftSize,
    columns: settingsForm.elements.columns.value === 'auto' ? 'auto' : Number(settingsForm.elements.columns.value),
    scroll: byId('scroll').value === 'true',
    theme: draftTheme,
    margins: settingsForm.elements.margins.value,
    lineSpacing: settingsForm.elements['line-spacing'].value,
    bionic: byId('bionic').checked,
  });
  updateAppearance();
  try {
    if (active && ['font', 'size', 'columns', 'scroll', 'bionic', 'margins', 'lineSpacing'].some(key => settings[key] !== previous[key])) {
      await repaginate();
    } else if (active && settings.theme !== previous.theme) {
      await paint(await call('page', { location: image.location, palette }), false);
    }
    saveSettings();
  } catch (error) {
    Object.assign(settings, previous);
    updateAppearance();
    throw error;
  }
}

let settingsTimer;

function queueSettings() {
  clearTimeout(settingsTimer);
  const apply = () => {
    if (busy) {
      settingsTimer = setTimeout(apply, 100);
      return;
    }
    void run(applySettings);
  };
  settingsTimer = setTimeout(apply, 80);
}

async function installFonts(files) {
  const groups = new Map();
  for (const file of files) {
    if (!/\.(ttf|otf)$/i.test(file.name) || file.size > 12_000_000) continue;
    const filename = file.name.replace(/\.(ttf|otf)$/i, '');
    const name = filename.replace(/[-_ ]?(bolditalic|boldoblique|semibolditalic|regular|bold|semibold|italic|oblique|medium|book)$/i, '') || filename;
    const index = (/italic|oblique/i.test(filename) ? 1 : 0) + (/bold/i.test(filename) ? 2 : 0);
    const bytes = await file.arrayBuffer();
    const browserFont = new FontFace('BookwormFontCheck', bytes);
    await browserFont.load();
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)[index] = bytes;
  }
  if (!groups.size) throw new Error('Выберите файлы TTF или OTF размером до 12 МБ.');
  const fonts = [...groups].map(([name, faces]) => {
    const regular = faces[0] ?? faces.find(Boolean);
    return { id: 'custom-' + crypto.randomUUID(), name, faces: [regular, faces[1] ?? regular, faces[2] ?? regular, faces[3] ?? faces[1] ?? faces[2] ?? regular] };
  });
  ownFonts = [...ownFonts.filter(item => !groups.has(item.name)), ...fonts];
  await saveFonts(ownFonts);
  byId('font').replaceChildren(...[
    ...builtIn.map(name => new Option(name, name)),
    ...ownFonts.map(item => new Option(item.name, item.id)),
  ]);
  byId('font').value = fonts[0].id;
}

function showReaderDialog(title, body, anchor) {
  byId('reader-dialog-title').textContent = title;
  byId('reader-dialog-content').replaceChildren(body);
  openPanel(readerDialog, anchor);
}

function showToc() {
  if (!active || busy) return;
  const panel = document.createElement('div');
  const subtitle = document.createElement('p');
  subtitle.className = 'navigation-position';
  subtitle.textContent = image.scroll ? byId('progress').textContent :
    'Страница ' + (image.location + 1) + ' из ' + image.count;
  const tabs = document.createElement('div');
  tabs.className = 'navigation-tabs';
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Разделы навигации');
  const list = document.createElement('ul');
  list.className = 'toc';
  const sections = [
    { name: 'Главы', empty: 'В этой книге нет оглавления.' },
    { name: 'Закладки', empty: 'Закладок пока нет.', stored: 'bookmarks' },
    { name: 'Цитаты', empty: 'Сохранённых цитат пока нет.', stored: 'highlights' },
  ];

  function display(index) {
    const section = sections[index];
    const entries = section.stored ? active[section.stored] ?? [] : TOC;
    const current = section.stored ? -1 : TOC.findLastIndex(entry => entry.page <= image.page);
    for (const [tabIndex, tab] of [...tabs.children].entries()) {
      tab.setAttribute('aria-pressed', String(tabIndex === index));
    }
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'navigation-empty';
      empty.textContent = section.empty;
      list.append(empty);
      return;
    }
    entries.forEach((entry, entryIndex) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const text = document.createElement('span');
      text.textContent = entry.title ?? entry.label;
      const place = document.createElement('small');
      place.textContent = entry.labelPosition ?? (image.scroll ? '' : String(entry.page + 1));
      button.append(text, place);
      if (entry.level) button.style.setProperty('--toc-indent', Math.min(entry.level - 1, 5));
      if (current === entryIndex) button.setAttribute('aria-current', 'location');
      button.onclick = () => {
        readerDialog.close();
        void run(async () => paint(await call(section.stored ? 'position' : 'chapter', {
          position: entry.position, page: entry.page, palette,
        })));
      };
      item.append(button);
      if (section.stored) {
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'remove-mark';
        remove.textContent = '×';
        remove.setAttribute('aria-label', index === 1 ? 'Удалить закладку' : 'Удалить цитату');
        remove.onclick = () => void run(async () => {
          active[section.stored].splice(entryIndex, 1);
          await saveBook(active);
          updateBookmark();
          drawSelection();
          display(index);
        });
        item.append(remove);
      }
      list.append(item);
    });
  }

  sections.forEach((section, index) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = section.name;
    tab.onclick = () => display(index);
    tabs.append(tab);
  });
  const primary = TOC.length ? 0 : 1;
  panel.append(subtitle, tabs, list);
  readerDialog.classList.add('reader-navigation');
  display(primary);
  showReaderDialog(active.title, panel, byId('toc-button'));
  list.querySelector('[aria-current]')?.scrollIntoView({ block: 'center' });
}

readerDialog.addEventListener('close', () => readerDialog.classList.remove('reader-navigation'));

function point(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

async function readNote({ x, y }) {
  const column = Math.floor(x / image.width);
  const tile = image.parts[column]?.find(tile => y >= tile.y && y < tile.y + tile.height);
  if (!tile) return false;
  const note = await call('note', { page: tile.page, x: x % image.width, y: y - tile.y + tile.top, palette });
  if (!note) return false;
  const body = document.createElement(note.pixels.length ? 'canvas' : 'p');
  body.className = 'note-text';
  if (note.pixels.length) {
    body.width = note.width;
    body.height = note.pixels.length / (4 * note.width);
    body.setAttribute('role', 'img');
    body.setAttribute('aria-label', note.text);
    body.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(note.pixels.buffer), body.width, body.height), 0, 0);
  } else {
    body.textContent = note.text;
  }
  showReaderDialog('Сноска', body);
  return true;
}

async function refreshSelection(includeText = false) {
  const { width, parts } = image;
  const data = await call('select', { width, parts, includeText });
  cells = data.cells;
  if (data.text !== null) wholeText = data.text;
  drawSelection();
}

function nearestCell({ x, y }, maxDistance = Infinity) {
  let nearest;
  for (const cell of cells) {
    const [, , x1, y1, x2, y2] = cell;
    const distance = Math.max(x1 - x, x - x2, 0) + 2 * Math.max(y1 - y, y - y2, 0);
    if (distance < maxDistance) {
      nearest = cell;
      maxDistance = distance;
    }
  }
  return nearest;
}

function drawSelection() {
  const overlay = byId('selection');
  overlay.replaceChildren();
  byId('selection-tools').hidden = !selection;
  const highlights = active?.highlights ?? [];
  if (!selection && !highlights.length) return;
  const [start, end] = selection ?? [-1, -1];
  for (const [a, b, x1, y1, x2, y2] of cells) {
    const selected = a < end && b > start;
    const saved = highlights.some(mark => a < mark.end && b > mark.start);
    if (!selected && !saved) continue;
    const mark = document.createElement('span');
    mark.style.left = 100 * x1 / canvas.width + '%';
    mark.style.top = 100 * y1 / canvas.height + '%';
    mark.style.width = 100 * (x2 - x1) / canvas.width + '%';
    mark.style.height = 100 * (y2 - y1) / canvas.height + '%';
    if (!selected) mark.classList.add('saved-highlight');
    if (selected && a === start) mark.classList.add('range-start');
    if (selected && b === end) mark.classList.add('range-end');
    overlay.append(mark);
  }
}

function clearSelection() {
  selection = undefined;
  drawSelection();
}

function selectWord(at) {
  if (busy || !image) return;
  const gesture = pointer;
  void run(async () => {
    await refreshSelection(wholeText === undefined);
    if (pointer !== gesture) return;
    const cell = nearestCell(at, image.width * .035);
    if (!cell) return;
    let [start, end] = cell;
    const before = wholeText.slice(0, start).match(/[\p{L}\p{M}\p{N}]+$/u)?.[0] ?? '';
    const after = wholeText.slice(end).match(/^[\p{L}\p{M}\p{N}]+/u)?.[0] ?? '';
    if (/[\p{L}\p{M}\p{N}]/u.test(wholeText.slice(start, end))) {
      start -= before.length;
      end += after.length;
    }
    selection = [start, end];
    pointer.edge = 'end';
    drawSelection();
  });
}

function selectUntil(at) {
  const cell = nearestCell(at);
  if (!cell) return;
  if (pointer.edge === 'start') selection[0] = Math.min(cell[0], selection[1] - 1);
  else selection[1] = Math.max(cell[1], selection[0] + 1);
  drawSelection();
}

function readTap(at) {
  if (busy || !image) return;
  void run(async () => {
    if (await readNote(at)) return;
    const y = at.y / image.height;
    const x = at.x / canvas.width;
    if (y >= 1 / 3 && y <= 2 / 3 && x >= 1 / 3 && x <= 2 / 3) {
      toggleControls();
      return;
    }
    if (y >= 1 / 3 && y <= 2 / 3) return;
    const delta = y < 1 / 3 ? -1 : 1;
    if (delta > 0 && image.end >= image.count) return;
    const location = image.location + delta * image.stride * image.parts.length;
    if (location < 0 && image.location === 0) return;
    await paint(await call('page', { location, palette }));
  });
}

byId('import').onclick = () => { if (!busy) fileInput.click(); };
fileInput.onchange = () => {
  const files = Array.from(fileInput.files);
  fileInput.value = '';
  if (files.length) void run(() => importBooks(files, file => call('open', {
    file,
    geometry: {
      ...pageGeometry({ width: 720, height: 900 }), family: defaults.font, bionic: false,
    },
  }, [file])), 'Добавляем книги…');
};

byId('back').onclick = () => void run(async () => {
  tts.stop();
  byId('tts-bar').hidden = true;
  byId('tts-button').setAttribute('aria-pressed', 'false');
  active = undefined;
  image = undefined;
  wholeText = undefined;
  cells = [];
  scrollTarget = undefined;
  clearSelection();
  worker?.terminate();
  worker = undefined;
  reader.hidden = true;
  library.hidden = false;
  await listBooks();
});
byId('library-settings').onclick = showSettings;
byId('reader-settings').onclick = showSettings;
byId('toc-button').onclick = showToc;

const ttsBar = byId('tts-bar');
const ttsButton = byId('tts-button');
const ttsPlay = byId('tts-play');
const ttsVoice = byId('tts-voice');
const ttsRate = byId('tts-rate');
const ttsStatus = byId('tts-status');
const ttsTime = byId('tts-time');
const ttsSetup = byId('tts-setup');
const ttsApiKey = byId('tts-api-key');

const tts = createTtsController({
  async getContext(explicitOffset) {
    if (!active || !image) return null;
    const ctx = await call('ttsContext', { width: image.width, parts: image.parts });
    return {
      text: ctx.text,
      offset: explicitOffset ?? ctx.offset,
      title: active.title,
      author: active.author,
      chapter: chapterAt(image.page) ?? active.title,
    };
  },
  onCue(cue) {
    if (!active || !image || busy) return;
    void (async () => {
      try {
        const position = await call('textPosition', { offset: cue.start });
        if (!active || !image || busy) return;
        const frame = await call('position', { position, palette });
        if (frame.location !== image.location) await paint(frame);
      } catch {}
    })();
  },
  onNeedKey() {
    ttsSetup.hidden = false;
    ttsApiKey.focus();
  },
  onState(state) {
    ttsPlay.textContent = state.playing ? '❚❚' : '▶';
    ttsPlay.setAttribute('aria-label', state.playing ? 'Пауза' : 'Воспроизвести');
    ttsStatus.textContent = state.status || (state.hasKey ? (state.playing ? 'Читает' : 'Выберите голос и нажмите ▶') : 'Укажите Gemini API-ключ');
    ttsTime.textContent = state.time;
    ttsButton.setAttribute('aria-pressed', String(!ttsBar.hidden));
  },
});

for (const voice of tts.voices) ttsVoice.append(new Option(voice.label, voice.id));
for (const rate of tts.rates) ttsRate.append(new Option(`${rate}×`, String(rate)));
ttsVoice.value = tts.prefs.voice;
ttsRate.value = String(tts.prefs.rate);
ttsApiKey.value = tts.prefs.apiKey;

ttsButton.onclick = () => {
  const opening = ttsBar.hidden;
  ttsBar.hidden = !opening;
  ttsButton.setAttribute('aria-pressed', String(opening));
  if (opening) {
    showControls(false);
    ttsSetup.hidden = Boolean(tts.prefs.apiKey);
  } else {
    tts.stop();
  }
};
ttsPlay.onclick = () => { void tts.togglePlay(); };
byId('tts-back').onclick = () => tts.seekBy(-15);
byId('tts-forward').onclick = () => tts.seekBy(15);
ttsVoice.onchange = () => tts.setVoice(ttsVoice.value);
ttsRate.onchange = () => tts.setRate(ttsRate.value);
byId('tts-key-toggle').onclick = () => {
  ttsSetup.hidden = !ttsSetup.hidden;
  if (!ttsSetup.hidden) ttsApiKey.focus();
};
byId('tts-key-save').onclick = () => {
  tts.setApiKey(ttsApiKey.value);
  if (tts.prefs.apiKey) ttsSetup.hidden = true;
};
byId('tts-close').onclick = () => {
  tts.stop();
  ttsBar.hidden = true;
  ttsSetup.hidden = true;
  ttsButton.setAttribute('aria-pressed', 'false');
};
byId('bookmark').onclick = async () => {
  if (!active || !image) return;
  const marks = active.bookmarks ?? [];
  const index = bookmarkAtPosition();
  if (index >= 0) marks.splice(index, 1);
  else marks.push({
    position: image.position,
    label: chapterAt(image.page) ?? active.title,
    labelPosition: image.scroll ? byId('progress').textContent.split(' · ')[0] : 'Стр. ' + (image.location + 1),
  });
  active.bookmarks = marks;
  updateBookmark();
  await saveBook(active);
};
function stepSize(delta) {
  const next = Math.max(16, Math.min(46, Math.round((draftSize + delta) * 2) / 2));
  if (next === draftSize) return;
  draftSize = next;
  syncQuickSettings();
  queueSettings();
}
byId('size-down').onclick = () => stepSize(-0.5);
byId('size-up').onclick = () => stepSize(0.5);
for (const tile of settingsDialog.querySelectorAll('[data-theme-value]')) {
  tile.onclick = () => { draftTheme = tile.dataset.themeValue; syncQuickSettings(); queueSettings(); };
}
function showProgress(location, percent) {
  const position = image.scroll ? '' : 'Стр. ' + (location + 1) + ' из ' + image.count;
  byId('progress').textContent = [percent + '%', position, image.time].filter(Boolean).join(' · ');
  byId('scrubber-chapter').textContent = chapterAt(image.scroll ? image.page : location) ?? active?.title ?? '';
}

byId('scrubber').oninput = event => {
  const value = Number(event.target.value);
  const percent = Math.round(Math.min(image.count, value + image.stride * image.parts.length) * 100 / image.count);
  showProgress(value, percent);
  buildPageStrip(value);
};
byId('scrubber').onchange = event => {
  const value = Number(event.target.value);
  if (originLocation === null) originLocation = image.location;
  go(value);
  updateReturnButton();
};
byId('return-origin').onclick = () => {
  if (originLocation === null) return;
  const target = originLocation;
  originLocation = null;
  updateReturnButton();
  void go(target);
};
settingsDialog.onclose = queueSettings;
for (const id of ['font', 'scroll', 'bionic', ...segments]) {
  byId(id).onchange = queueSettings;
}
byId('font-files').onchange = event => {
  const files = [...event.target.files];
  event.target.value = '';
  if (!files.length) return;
  const done = settingsDialog.querySelector('button');
  done.disabled = true;
  void installFonts(files).then(queueSettings).catch(error => alert(error.message)).finally(() => { done.disabled = false; });
};
mediaTheme.addEventListener('change', () => {
  if (settings.theme !== 'auto') return;
  updateAppearance();
  if (active && image) void run(async () => paint(await call('page', { location: image.location, palette }), false));
});

async function copyText() {
  const text = wholeText?.slice(...selection);
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    clearSelection();
  } catch {
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    showReaderDialog('Копирование', field);
    field.select();
  }
}

function reportSelection() {
  const range = [...selection];
  const body = document.createElement('div');
  const label = document.createElement('label');
  label.textContent = 'Что выглядит неправильно и как должно быть?';
  const comment = document.createElement('textarea');
  label.append(comment);
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'primary';
  save.textContent = 'Сохранить TXT';
  save.onclick = () => {
    if (!comment.value.trim()) return comment.focus();
    void run(async () => {
      const report = await call('report', { start: range[0], end: range[1] });
      const contents = [
        'Bookworm PWA — ошибка вёрстки', 'Книга: ' + active.title, 'Автор: ' + active.author,
        'SHA-256: ' + active.id, 'Параметры: ' + JSON.stringify(settings),
        'Холст: ' + image.width + ' × ' + image.height,
        'Комментарий: ' + comment.value.trim(), 'Фрагмент:', wholeText.slice(...range), report,
      ].join('\n\n');
      await saveReport(contents);
      lastReport = contents;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([contents], { type: 'text/plain;charset=utf-8' }));
      link.download = 'bookworm-report.txt';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      readerDialog.close();
    });
  };
  body.append(label, save);
  showReaderDialog('Ошибка вёрстки', body);
}
byId('copy').onclick = () => void copyText();
byId('highlight').onclick = () => void run(async () => {
  if (!active || !selection) return;
  const [start, end] = selection;
  const excerpt = wholeText.slice(start, end).replace(/\s+/g, ' ').trim();
  if (!excerpt) return;
  const saved = active.highlights ??= [];
  if (!saved.some(mark => mark.start === start && mark.end === end)) {
    saved.push({
      start, end,
      position: await call('textPosition', { offset: start }),
      label: excerpt.length > 420 ? excerpt.slice(0, 420) + '…' : excerpt,
    });
    await saveBook(active);
  }
  clearSelection();
});
byId('select-all').onclick = () => {
  selection = [0, wholeText.length];
  drawSelection();
};
byId('report').onclick = reportSelection;
byId('clear').onclick = clearSelection;
byId('recent-report').onclick = () => {
  const panel = document.createElement('div');
  const field = document.createElement('textarea');
  field.value = lastReport;
  field.readOnly = true;
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'primary';
  copy.textContent = 'Копировать отчёт';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(lastReport); copy.textContent = 'Скопировано'; }
    catch { field.select(); }
  };
  panel.append(field, copy);
  showReaderDialog('Последний отчёт', panel);
};

document.addEventListener('keydown', event => {
  if (!active || settingsDialog.open || readerDialog.open || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.target instanceof HTMLInputElement) return;
  if (event.key === 'Escape' || event.key === 'Enter' && event.target === paper) {
    event.preventDefault();
    if (selection && event.key === 'Escape') clearSelection();
    else toggleControls();
    return;
  }
  const step = { ArrowLeft: -1, ArrowUp: -1, PageUp: -1, ArrowRight: 1, ArrowDown: 1, PageDown: 1 }[event.key];
  if (!step && (event.key !== ' ' || event.target instanceof HTMLButtonElement)) return;
  event.preventDefault();
  turn(step || (event.shiftKey ? -1 : 1));
});

function stopPointer() {
  clearTimeout(pointer?.hold);
  clearInterval(pointer?.edgeTimer);
  pointer = undefined;
}

paper.addEventListener('contextmenu', event => event.preventDefault());
paper.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0 || !image) return;
  const at = point(event);
  paper.setPointerCapture(event.pointerId);
  pointer = {
    x: event.clientX, y: event.clientY, location: image.location,
    lastY: event.clientY, lastTime: performance.now(), speed: 0,
    started: performance.now(), size: settings.size,
    fraction: (event.clientX - paper.getBoundingClientRect().left) / paper.clientWidth,
  };
  if (selection) {
    const cell = nearestCell(at);
    if (cell) pointer.edge = Math.abs(cell[0] - selection[0]) < Math.abs(cell[1] - selection[1]) ? 'start' : 'end';
    return;
  }
  pointer.hold = setTimeout(() => selectWord(at), 420);
});

paper.addEventListener('pointermove', event => {
  if (!pointer || !image || !event.isPrimary) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!pointer.moved && Math.hypot(dx, dy) < 10) return;
  pointer.moved = true;
  clearTimeout(pointer.hold);
  if (selection && pointer.edge) {
    selectUntil(point(event));
    const at = point(event);
    const edge = at.y < image.height * .06 ? -1 : at.y > image.height * .94 ? 1 : 0;
    if (edge !== pointer.pageEdge) {
      clearInterval(pointer.edgeTimer);
      pointer.pageEdge = edge;
      if (edge) pointer.edgeTimer = setInterval(() => {
        if (!pointer || busy) return;
        selectUntil(at);
        turn(edge);
      }, 400);
    }
    return;
  }
  if (!pointer.mode) {
    if (Math.abs(dx) > Math.abs(dy)) pointer.mode = 'swipe';
    else if (pointer.fraction < .045) pointer.mode = 'size';
    else pointer.mode = 'scroll';
  }
  if (pointer.mode === 'scroll' && image.scroll) {
    const now = performance.now();
    pointer.speed = (pointer.lastY - event.clientY) / Math.max(1, now - pointer.lastTime);
    pointer.lastY = event.clientY;
    pointer.lastTime = now;
    go(pointer.location - dy * image.height / canvas.clientHeight);
  }
});

paper.addEventListener('pointerup', event => {
  if (!pointer || !event.isPrimary) return;
  const gesture = pointer;
  const dx = event.clientX - gesture.x;
  const dy = event.clientY - gesture.y;
  const at = point(event);
  stopPointer();
  if (selection) {
    if (!gesture.moved && !gesture.edge) clearSelection();
    return;
  }
  if (gesture.mode === 'size') {
    const size = Math.max(16, Math.min(46, Math.round((gesture.size - dy / 30) * 2) / 2));
    if (size !== settings.size) void run(async () => {
      settings.size = size;
      await repaginate();
      saveSettings();
    });
  } else if (gesture.mode === 'scroll' && image.scroll) {
    const elapsed = performance.now() - gesture.lastTime;
    const velocity = elapsed < 90 ? Math.max(-2.2, Math.min(2.2, gesture.speed)) : 0;
    go(gesture.location + (-dy + velocity * 105) * image.height / canvas.clientHeight);
  } else if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy)) turn(dx < 0 ? 1 : -1);
  else if (!gesture.moved && performance.now() - gesture.started < 420) readTap(at);
});
paper.addEventListener('pointercancel', stopPointer);
paper.addEventListener('wheel', event => {
  if (!image?.scroll) return;
  event.preventDefault();
  const distance = event.deltaY * (event.deltaMode ? 22 : 1);
  go((scrollTarget ?? image.location) + distance * image.height / canvas.clientHeight);
}, { passive: false });

new ResizeObserver(() => {
  clearTimeout(resizeTimer);
  const resize = () => {
    if (!active || !image) return;
    if (busy) { resizeTimer = setTimeout(resize, 120); return; }
    const next = geometry();
    if (image.width !== next.width || image.height !== next.height) {
      void run(repaginate, 'Перевёрстываем страницы…');
    }
  };
  resizeTimer = setTimeout(resize, 160);
}).observe(paper);

setupLibrary(openBook, run);
updateViewport();
updateAppearance();
void run(async () => {
  ownFonts = await customFonts() ?? [];
  lastReport = await latestReport();
  await listBooks();
});
if ('serviceWorker' in navigator) {
  const update = byId('update-available');
  update.onclick = () => { if (!busy) location.assign('./update.html'); };
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(registration => {
    const showUpdate = () => { update.hidden = !registration.waiting || !navigator.serviceWorker.controller; };
    const watch = () => registration.installing?.addEventListener('statechange', showUpdate);
    registration.addEventListener('updatefound', watch);
    navigator.serviceWorker.addEventListener('controllerchange', showUpdate);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) void registration.update().catch(() => {});
    });
    watch();
    showUpdate();
  }).catch(() => {
    showStatus('Не удалось подготовить приложение для запуска офлайн.');
  });
}
