import { addBook, books, deleteBook, saveBook } from './db.js';

const byId = id => document.getElementById(id);
const info = byId('book-info');
const actions = byId('book-actions-sheet');
const deleteSheet = byId('book-delete-sheet');
let records = [];
let menuBook;
let menuPressTarget;
let pendingDelete;
let edit;
let requests;
let objectUrls = [];
let open;
let run;

function cover(book) {
  const tile = document.createElement('span');
  tile.className = 'cover';
  tile.dataset.palette = parseInt(book.id.slice(0, 2), 16) % 6;
  tile.setAttribute('aria-hidden', 'true');
  if (book.cover instanceof Blob) {
    const image = document.createElement('img');
    image.alt = '';
    image.src = URL.createObjectURL(book.cover);
    objectUrls.push(image.src);
    tile.append(image);
    return tile;
  }
  for (const [part, text] of [['title', book.title], ['author', book.author]]) {
    const line = document.createElement('span');
    line.className = 'cover-' + part;
    line.textContent = text;
    tile.append(line);
  }
  return tile;
}

function bookButton(book, resume = false) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = resume ? 'resume-book' : 'book';
  const details = document.createElement('span');
  details.className = 'book-details';
  if (resume) {
    const label = document.createElement('span');
    label.className = 'resume-label';
    label.textContent = 'Продолжить чтение';
    details.append(label);
  }
  const title = document.createElement('strong');
  title.textContent = book.title;
  const author = document.createElement('small');
  author.textContent = book.author;
  const progress = document.createElement('small');
  progress.className = 'book-progress';
  progress.textContent = [book.percent ? book.percent + '%' : 'Новая', book.finished ? 'Прочитано' : ''].filter(Boolean).join(' · ');
  details.append(title, author, progress);
  button.append(cover(book), details);
  let press;
  let suppressClick = false;
  function endPress() {
    clearTimeout(press?.timer);
    press = undefined;
  }
  button.onpointerdown = event => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    const { pointerId, clientX: x, clientY: y } = event;
    press = { pointerId, x, y, timer: setTimeout(() => {
      press = undefined;
      if (!button.isConnected) return;
      suppressClick = true;
      showActions(book, button, { x, y });
    }, 500) };
  };
  button.onpointermove = event => {
    if (press?.pointerId === event.pointerId &&
        Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) endPress();
  };
  button.onpointerup = button.onpointercancel = button.onpointerleave = endPress;
  button.onclick = event => {
    if (suppressClick && event.detail > 0) {
      suppressClick = false;
      return;
    }
    void run(() => open(book), 'Открываем книгу…');
  };
  button.oncontextmenu = event => {
    event.preventDefault();
    if (event.button === 2 || event.pointerType === 'mouse') {
      endPress();
      showActions(book, button, { x: event.clientX, y: event.clientY });
    }
  };
  button.onkeydown = event => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
      event.preventDefault();
      showActions(book, button);
    }
  };
  return button;
}

function syncLibraryHeader() {
  if (byId('library').hidden) return;
  const header = document.querySelector('.library-header');
  const collapsed = byId('library-title').getBoundingClientRect().bottom <= header.getBoundingClientRect().bottom;
  header.toggleAttribute('data-collapsed', collapsed);
}

function renderBooks() {
  const focused = document.activeElement;
  const focusedItem = focused?.closest('#books li');
  const focusedResume = focused?.matches('.resume-book');
  const query = byId('book-search').value.trim().toLocaleLowerCase('ru');
  const terms = query ? query.split(/\s+/) : [];
  const hideFinished = byId('filter').value === 'true';
  const visible = records.filter(book => {
    const searchable = (book.title + ' ' + book.author).toLocaleLowerCase('ru');
    return (!hideFinished || !book.finished) && terms.every(term => searchable.includes(term));
  });
  for (const url of objectUrls) URL.revokeObjectURL(url);
  objectUrls = [];
  const items = visible.map(book => {
    const item = document.createElement('li');
    item.dataset.bookId = book.id;
    const menuButton = document.createElement('button');
    menuButton.type = 'button';
    menuButton.className = 'book-actions';
    menuButton.textContent = '⋯';
    menuButton.setAttribute('aria-label', 'Действия с книгой «' + book.title + '»');
    menuButton.setAttribute('aria-haspopup', 'dialog');
    menuButton.onclick = () => showActions(book, menuButton);
    item.append(bookButton(book), menuButton);
    return item;
  });
  const current = visible.find(book => book.percent > 0 && book.percent < 100 && !book.finished);
  const resume = byId('resume');
  resume.replaceChildren(...(current ? [bookButton(current, true)] : []));
  resume.hidden = !current;
  byId('books').replaceChildren(...items);
  const empty = byId('empty');
  empty.hidden = visible.length > 0;
  empty.querySelector('p').textContent = !records.length ? 'Пока нет книг' :
    query ? 'Книги не найдены' : 'Нет непрочитанных книг';
  empty.querySelector('small').hidden = records.length > 0;
  byId('filter-row').hidden = records.length === 0;
  if (focusedItem || focusedResume) {
    const retainedItem = focusedItem && items.find(item => item.dataset.bookId === focusedItem.dataset.bookId);
    const retained = focusedResume ? resume.firstElementChild :
      retainedItem?.querySelector(focused.matches('.book') ? '.book' : '.book-actions');
    (retained ?? (records.length ? byId('book-search') : byId('import'))).focus({ preventScroll: true });
  }
  syncLibraryHeader();
}

export async function listBooks() {
  records = (await books()).sort((a, b) => b.lastOpened - a.lastOpened);
  renderBooks();
}

export async function importBooks(files, read) {
  const existing = new Set((await books()).map(book => book.id));
  const failures = [];
  const added = [];
  for (const original of files) {
    try {
      if (original.size > 64 * 1024 * 1024) throw new Error('файл больше 64 МБ');
      const file = await original.arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', file));
      const id = Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
      if (existing.has(id)) continue;
      const metadata = await read(file);
      const title = metadata.title.trim() || original.name;
      const author = metadata.author;
      const book = { id, title, author, sourceTitle: title, sourceAuthor: author, position: [0, 0],
        percent: 0, lastOpened: Date.now() };
      await addBook(book, original);
      added.push(book);
      existing.add(id);
    } catch (error) {
      failures.push(original.name + ' — ' + (error.message ?? error));
    }
  }
  await listBooks();
  if (failures.length) throw new Error(failures.join(' · '));
  if (files.length === 1 && added.length === 1) await open(added[0]);
}

function infoStatus(message = '') {
  byId('info-status').hidden = !message;
  byId('info-status').textContent = message;
}

function showActions(book, trigger, point) {
  if (actions.open) return;
  menuBook = book;
  menuPressTarget = undefined;
  const bounds = trigger.getBoundingClientRect();
  const { x, y } = point ?? { x: bounds.right, y: bounds.bottom };
  byId('book-actions-title').textContent = book.title;
  actions.style.setProperty('--menu-x', x + 'px');
  actions.style.setProperty('--menu-y', y + 'px');
  trigger.focus({ preventScroll: true });
  actions.showModal();
  actions.focus({ preventScroll: true });
  const height = actions.offsetHeight;
  actions.style.setProperty('--menu-height', height + 'px');
  if (y + height > window.innerHeight - 36) {
    actions.style.setProperty('--menu-y', (point?.y ?? bounds.top) - height - 12 + 'px');
  }
}

function confirmDeletion(book) {
  pendingDelete = book.id;
  byId('book-delete-message').textContent = '«' + book.title + '» будет удалена из библиотеки.';
  deleteSheet.returnValue = 'cancel';
  deleteSheet.showModal();
  deleteSheet.focus({ preventScroll: true });
}

function showInfo(book) {
  if (info.open) return;
  edit = { ...book, sourceTitle: book.sourceTitle ?? book.title, sourceAuthor: book.sourceAuthor ?? book.author };
  byId('info-title').value = book.title;
  byId('info-author').value = book.author;
  byId('info-finished').checked = Boolean(book.finished);
  byId('info-results').replaceChildren();
  infoStatus();
  info.returnValue = 'cancel';
  info.showModal();
  info.focus({ preventScroll: true });
}

async function metadata(query, signal) {
  try {
    const google = await fetch('https://www.googleapis.com/books/v1/volumes?maxResults=8&q=' + encodeURIComponent(query), { signal });
    if (google.ok) {
      const result = await google.json();
      const matches = (result.items ?? []).map(({ volumeInfo: item }) => ({
        title: item.title,
        author: (item.authors ?? []).join(', '),
        cover: item.imageLinks?.thumbnail?.replace(/^http:/, 'https:'),
      })).filter(item => item.title);
      if (matches.length) return matches;
    }
  } catch (error) {
    if (signal.aborted) throw error;
  }
  const library = await fetch('https://openlibrary.org/search.json?limit=8&fields=title,author_name,cover_i&q=' + encodeURIComponent(query), { signal });
  if (!library.ok) throw new Error('Поиск недоступен. Попробуйте позже.');
  const result = await library.json();
  return (result.docs ?? []).map(item => ({
    title: item.title,
    author: (item.author_name ?? []).join(', '),
    cover: item.cover_i && 'https://covers.openlibrary.org/b/id/' + item.cover_i + '-M.jpg',
  })).filter(item => item.title);
}

async function searchInfo() {
  const query = [byId('info-title').value.trim(), byId('info-author').value.trim()].filter(Boolean).join(' ');
  if (!query) return infoStatus('Введите название или автора.');
  requests?.abort();
  requests = new AbortController();
  const { signal } = requests;
  const results = byId('info-results');
  results.replaceChildren();
  infoStatus('Ищем…');
  try {
    const matches = await metadata(query, signal);
    if (signal.aborted) return;
    infoStatus(matches.length ? '' : 'Совпадений нет.');
    results.replaceChildren(...matches.map(match => {
      const item = document.createElement('li');
      const option = document.createElement('button');
      option.type = 'button';
      option.textContent = [match.title, match.author].filter(Boolean).join(' · ');
      option.onclick = async () => {
        byId('info-title').value = match.title;
        byId('info-author').value = match.author;
        results.replaceChildren();
        if (!match.cover) return;
        const save = info.querySelector('[value=save]');
        save.disabled = true;
        infoStatus('Загружаем обложку…');
        try {
          const response = await fetch(match.cover, { signal });
          const image = await response.blob();
          if (!response.ok || !/^image\/(jpeg|png|webp|gif)$/.test(image.type) || image.size > 4_000_000) {
            throw new Error('Не удалось скачать обложку.');
          }
          if (!signal.aborted) {
            edit.cover = image;
            infoStatus();
          }
        } catch {
          if (!signal.aborted) infoStatus('Название и автор подставлены. Обложка недоступна.');
        } finally {
          save.disabled = false;
        }
      };
      item.append(option);
      return item;
    }));
  } catch {
    if (!signal.aborted) infoStatus('Поиск недоступен. Проверьте подключение.');
  }
}

export function setupLibrary(openBook, runAction) {
  open = openBook;
  run = runAction;
  const filter = byId('filter');
  filter.value = String(localStorage.getItem('bookworm-filter') === 'true');
  filter.onchange = () => {
    localStorage.setItem('bookworm-filter', filter.value);
    renderBooks();
  };
  byId('book-search').oninput = renderBooks;
  window.addEventListener('scroll', syncLibraryHeader, { passive: true });
  window.addEventListener('resize', syncLibraryHeader);
  actions.onpointerdown = event => { menuPressTarget = event.target; };
  actions.addEventListener('click', event => {
    const target = menuPressTarget;
    menuPressTarget = undefined;
    // A long touch can end with a click retargeted to the newly opened dialog.
    if (event.detail > 0 && !target) {
      event.preventDefault();
      event.stopImmediatePropagation();
    } else if (target === actions && event.target === actions) {
      actions.close();
    }
  }, { capture: true });
  byId('action-info').onclick = () => {
    actions.close();
    showInfo(menuBook);
  };
  byId('action-delete').onclick = () => {
    actions.close();
    confirmDeletion(menuBook);
  };
  byId('info-cancel').onclick = () => info.close('cancel');
  byId('info-search').onclick = () => void searchInfo();
  byId('info-reset').onclick = () => {
    byId('info-title').value = edit.sourceTitle;
    byId('info-author').value = edit.sourceAuthor;
    delete edit.cover;
  };
  byId('info-delete').onclick = () => confirmDeletion(edit);
  deleteSheet.onclose = () => {
    if (deleteSheet.returnValue !== 'delete') return;
    const id = pendingDelete;
    if (info.open) info.close('cancel');
    void run(async () => { await deleteBook(id); await listBooks(); });
  };
  info.onclose = () => {
    requests?.abort();
    if (info.returnValue === 'save') {
      edit.title = byId('info-title').value.trim() || edit.sourceTitle;
      edit.author = byId('info-author').value.trim();
      edit.finished = byId('info-finished').checked;
      void run(async () => { await saveBook(edit); await listBooks(); });
    }
  };
}
