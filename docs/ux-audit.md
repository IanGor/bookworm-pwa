# UX-аудит Bookworm PWA на iPad

Сравнение опубликованной сборки `22ba6b2` и сборки с исправлениями. Для обеих серий снимков использовал Playwright WebKit, 834×1210 и 1210×834 CSS px при DPR 2, одну [FB2-фикстуру](../tests/fixtures/river.fb2) и пять её вариантов для библиотеки. Safe area в обеих сериях — 24 pt сверху, 20 pt снизу и 24 pt с каждой стороны в ландшафте. Снимки получены при DPR 2 и уменьшены до 65% исходного изображения перед сохранением в WebP.

Функциональные проверки в Chromium и WebKit также покрывают 1024×1366 и 820×1180. Оффлайн-перезапуск проверяет service worker, кэш ресурсов и книгу из IndexedDB. Нативное окно Safari и запуск с экрана «Домой» на физическом iPad остаются за пределами эмуляции.

## Проблемы и исправления

P0 — чтение или основное действие блокируется, P1 — заметное затруднение чтения или управления, P2 — локальная визуальная проблема. Блокирующих P0 в целевых сценариях в обычном профиле браузера не обнаружено.

| Приоритет | Проблема | Где в исходной сборке | Ориентир | Исправление |
| --- | --- | --- | --- | --- |
| P1 | В ландшафтном развороте медиана 39 знаков на колонку. Узкие поля в портрете почти совпадали с книжными из-за ограничения ширины строки внутри страницы. | [app.js:92](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/app.js#L92) | Kindle, 55–75 знаков в одной колонке, 45–60 в каждой колонке разворота | Отделил ширину полотна от полей. Новый кегль для чистого профиля — 20 px. Внешние поля зависят от ширины страницы, gutter равен двум внутренним полям. Порядок трёх пресетов проверяется тестами. [geometry.js](../web/geometry.js) |
| P1 | Шаг строк был 1,19 / 1,28 / 1,47. В обычном режиме строки расположены плотнее целевого интервала. | [app.js:97](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/app.js#L97) | Kindle, примерно 1,2 / 1,4 / 1,6 | Установил 1,2 / 1,4 / 1,6. Ключи `tight`, `normal`, `loose` и сохранённый пользователем кегль читаются по-прежнему. [geometry.js](../web/geometry.js) |
| P1 | Ползунки высотой 16 pt, чекбоксы 13×13 pt, селекты ниже 44 pt. Для ссылки обновления не было отдельной тач-зоны. Кнопка сведений перекрывала обложку. | [style.css:196](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L196), [style.css:275](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L275), [update.html:15](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/update.html#L15) | HIG, 44×44 pt и 8 pt между соседними целями | Сделал тач-зону полей, ползунков, чекбоксов и ссылок не меньше 44×44 pt. Развёл действия карточки и добавил промежутки в группах. [style.css](../web/style.css) |
| P1 | Лист оформления 608 pt, навигация 880 pt, панель управления 624 pt. Лист навигации и меню выделения резервировали экранные отступы лишь частично. | [style.css:242](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L242), [style.css:259](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L259), [style.css:363](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L363), [style.css:417](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L417) | HIG, компактные планшетные popover и sheet внутри safe area | Листы и меню выделения до 420 pt, нижняя панель до 480 pt. Диалоги, библиотека, жестовая область, колонтитулы и панели размещены по общим переменным всех четырёх inset. [style.css](../web/style.css), [index.html](../web/index.html) |
| P1 | В ночной и янтарной темах «Удалить» имела контраст 3,19:1 и 3,26:1. Приглушённая краска страницы в дневной и ночной палитрах давала 3,23:1 и 3,73:1 на бумаге. | [style.css:3](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L3), [style.css:296](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L296) | WCAG, 4,5:1 для текста и 3:1 для графики элементов управления | Подобрал оттенки в текущих палитрах для текста колонтитулов, удаления и границ контролов. Основные текстовые пары покрыты тестами. [style.css](../web/style.css) |
| P2 | Колонтитулы меняли размер в зависимости от viewport. Нижний номер попадал под нижнюю панель управления. | [app.js:153](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/app.js#L153), [style.css:313](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L313) | Kindle, приглушённый колонтитул 11–13 pt внутри поля страницы | Название и номер по 12 pt центрированы по высоте своих полей. При открытой панели снизу виден прогресс панели, при чтении — номер страницы. [app.js](../web/app.js), [style.css](../web/style.css) |
| P2 | На узких карточках подписи могли быть меньше 11 pt. Отступы и типографика панелей были разбросаны по отдельным правилам. | [style.css:128](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L128), [style.css:270](https://github.com/IanGor/bookworm-pwa/blob/4414d40/web/style.css#L270) | HIG, текст от 11 pt, отступы 16–20 pt в листах | Применил шкалу 4/8 pt, типошкалу с нижней границей 12 pt и группировку строк настроек. Сохранил Georgia и PT Serif, основное действие выделено в библиотеке и меню цитаты. [style.css](../web/style.css), [index.html](../web/index.html) |

Численные ориентиры Kindle взяты из задания. [Apple HIG Accessibility](https://developer.apple.com/design/human-interface-guidelines/accessibility), [Apple HIG Layout](https://developer.apple.com/design/human-interface-guidelines/layout), [Apple HIG Popovers](https://developer.apple.com/design/human-interface-guidelines/popovers), [WCAG Contrast Minimum](https://www.w3.org/WAI/WCAG21/Understanding/contrast-minimum.html).

## Замеры

В таблице ниже поля указаны в логических pt (CSS px при масштабе 1). Боковые поля отсчитаны от границы safe area, вертикальные — от границы полотна. Колонка «знаки» показывает медиану и максимум строк на первой странице или развороте FB2, измеренных по позициям глифов. Строки короче 25 знаков исключены, чтобы заголовок и короткие хвосты абзацев слабее влияли на результат.

| Книжные поля, обычный интервал | Знаки в строке, медиана / максимум | Внешнее боковое поле | Верх / низ | Gutter |
| --- | --- | --- | --- | --- |
| 834×1210, одна колонка | 59 / 64 → 64 / 71 | 51 → 61 | 122,5 → 103 | — |
| 1210×834, одна колонка | 71 / 74 → 64 / 71 | 152 → 225 | 83 → 70 | — |
| 1210×834, две колонки | 39 / 42 → 46 / 49 в каждой | 71 → 42,5 | 83 → 70 | 77 → 59 |
| 834×1210, две колонки | 28 / 30 → 33 / 37 в каждой | 51,5 → 30,5 | 122,5 → 103 | 56 → 42 |

Целевой диапазон двух колонок относится к ландшафту. В портрете сохранён переключатель двух колонок. В ландшафте поле между краем экрана и одиночной колонкой включает свободное место вокруг центрированного полотна. У самого полотна книжное боковое поле составляет около 7,2%. Логические значения line-height для кегля 20 px — 24 / 28 / 32 pt.

| Интерфейс, Chromium 1210×834 | До | После |
| --- | --- | --- |
| Фильтр библиотеки и чекбокс бионики | 13×13 | 44×44 |
| Положение в книге | 412×16 | 295×44 |
| Яркость | 503×16 | 306×44 |
| Выбор колонок | 75×34 | 80×44 |
| Загрузка шрифтов | 303×24 | 362×52 |
| Оформление / навигация | 608 / 880 | 420 / 420 |
| Нижняя панель управления | 624 | 480 |
| Кегль колонтитула в ландшафте | 13,9 | 12 |

| Тема | Текст книги / бумага после | Приглушённая краска / бумага до → после | «Удалить» / фон до → после | Текст primary / заливка после |
| --- | ---: | ---: | ---: | ---: |
| Светлая | 17,50 | 3,23 → 5,77 | 4,68 → 6,23 | 9,48 |
| Тёмная | 10,97 | 3,73 → 6,17 | 3,19 → 8,56 | 9,79 |
| Светлый янтарь | 13,81 | 6,59 → 6,59 | 4,79 → 6,38 | 6,70 |
| Янтарь | 7,41 | 5,41 → 5,41 | 3,26 → 8,75 | 9,12 |

До правки DOM-колонтитулы наследовали цвет интерфейсного `--muted` с контрастом 6,14 / 10,05 / 6,59 / 5,41. После правки DOM использует обновлённый `--page-muted` из таблицы. Системная тема выбирает светлую или тёмную палитру. Замеры контраста сделаны при яркости страницы 100%.

## Скриншоты

| Состояние | Портрет | Ландшафт |
| --- | --- | --- |
| Библиотека без книг | [до](screens/before-portrait-empty.webp) / [после](screens/after-portrait-empty.webp) | [до](screens/before-landscape-empty.webp) / [после](screens/after-landscape-empty.webp) |
| Библиотека с шестью книгами | [до](screens/before-portrait-library.webp) / [после](screens/after-portrait-library.webp) | [до](screens/before-landscape-library.webp) / [после](screens/after-landscape-library.webp) |
| Одна колонка, книжные поля, обычный интервал | [до](screens/before-portrait-single-book-normal.webp) / [после](screens/after-portrait-single-book-normal.webp) | [до](screens/before-landscape-single-book-normal.webp) / [после](screens/after-landscape-single-book-normal.webp) |
| Одна колонка, узкие поля, плотный интервал | [до](screens/before-portrait-single-compact-tight.webp) / [после](screens/after-portrait-single-compact-tight.webp) | [до](screens/before-landscape-single-compact-tight.webp) / [после](screens/after-landscape-single-compact-tight.webp) |
| Одна колонка, широкие поля, свободный интервал | [до](screens/before-portrait-single-wide-loose.webp) / [после](screens/after-portrait-single-wide-loose.webp) | [до](screens/before-landscape-single-wide-loose.webp) / [после](screens/after-landscape-single-wide-loose.webp) |
| Две колонки, книжные поля, обычный интервал | [до](screens/before-portrait-spread-book-normal.webp) / [после](screens/after-portrait-spread-book-normal.webp) | [до](screens/before-landscape-spread-book-normal.webp) / [после](screens/after-landscape-spread-book-normal.webp) |
| Две колонки, узкие поля, плотный интервал | [до](screens/before-portrait-spread-compact-tight.webp) / [после](screens/after-portrait-spread-compact-tight.webp) | [до](screens/before-landscape-spread-compact-tight.webp) / [после](screens/after-landscape-spread-compact-tight.webp) |
| Две колонки, широкие поля, свободный интервал | [до](screens/before-portrait-spread-wide-loose.webp) / [после](screens/after-portrait-spread-wide-loose.webp) | [до](screens/before-landscape-spread-wide-loose.webp) / [после](screens/after-landscape-spread-wide-loose.webp) |
| Панели управления | [до](screens/before-portrait-controls.webp) / [после](screens/after-portrait-controls.webp) | [до](screens/before-landscape-controls.webp) / [после](screens/after-landscape-controls.webp) |
| Настройки Аа | [до](screens/before-portrait-settings.webp) / [после](screens/after-portrait-settings.webp) | [до](screens/before-landscape-settings.webp) / [после](screens/after-landscape-settings.webp) |
| Шрифт и вёрстка | [до](screens/before-portrait-layout.webp) / [после](screens/after-portrait-layout.webp) | [до](screens/before-landscape-layout.webp) / [после](screens/after-landscape-layout.webp) |
| Навигация | [до](screens/before-portrait-navigation.webp) / [после](screens/after-portrait-navigation.webp) | [до](screens/before-landscape-navigation.webp) / [после](screens/after-landscape-navigation.webp) |
| Выделение | [до](screens/before-portrait-selection.webp) / [после](screens/after-portrait-selection.webp) | [до](screens/before-landscape-selection.webp) / [после](screens/after-landscape-selection.webp) |

## Воспроизведение

```sh
npm ci
npx playwright install chromium webkit
./build.sh
npm test
BOOKWORM_SCREENS=after npx playwright test tests/screens.spec.js --project=webkit
```

Сценарий снимков использует ImageMagick (`magick`). Для исходной серии задайте `BOOKWORM_SCREENS=before` и `BOOKWORM_DIST` с абсолютным путём к распакованному `git archive 22ba6b2`.

## Итерация 2. Установленный Bookworm на iPadOS 26–27

### Строка состояния

Safari 26 открывает добавленные сайты как Home Screen web apps, когда пользователь выбирает «Открыть как веб-приложение». В документации Apple тег `default` оставляет контент ниже системной строки, а `black-translucent` позволяет странице рисоваться под ней. Для Bookworm выбран `default`. В отчёте WebKit о Home Screen на 26.1 Apple отнесла поведение края к Safari. В том же отчёте есть воспроизведение на iOS 27.2.1, где размытие выходит ниже safe area на странице без CSS-фильтров. Системные release notes iPadOS 27 отмечают исправление размытой строки состояния в приложениях в целом. Подтверждения, что это закрывает именно случай установленного веб-приложения Bookworm, в release notes Safari 26–27 нет. [WebKit 26](https://webkit.org/blog/17333/webkit-features-in-safari-26-0/) · [Метатеги Apple](https://developer.apple.com/library/archive/documentation/AppleApplications/Reference/SafariHTMLRef/Articles/MetaTags.html) · [WebKit 300445](https://bugs.webkit.org/show_bug.cgi?id=300445) · [WebKit 301994](https://bugs.webkit.org/show_bug.cgi?id=301994) · [Apple Developer Forums](https://developer.apple.com/forums/thread/798014) · [iPadOS 27 Release Notes](https://developer.apple.com/documentation/ios-ipados-release-notes/ios-ipados-27-release-notes) · [Safari Release Notes](https://developer.apple.com/documentation/safari-release-notes)

`viewport-fit=cover` оставляет под контролем страницы все четыре края. Фон полноширинных панелей сплошной, верхняя и боковые зоны защищены `env(safe-area-inset-*, 0px)`. Два метатега `theme-color` задают стартовые цвета для светлой и тёмной системной темы. При ручном выборе оба тега обновляются из палитры вместе с фоном панели. Манифест задаёт `standalone` и светлый стартовый фон. Цвет нативной строки и её содержимого зависит от Safari и iPadOS. [Руководство WebKit по safe area](https://webkit.org/blog/7929/designing-websites-for-iphone-x/) · [Safari 27.1](https://webkit.org/blog/18486/webkit-features-for-safari-27-1/)

### Системные кнопки окна

`navigator.windowControlsOverlay` и `env(titlebar-area-*)` относятся к Window Controls Overlay, который Safari не реализует. `safe-area-inset-*` учитывает области, которые публикует WebKit. Для кнопок окна Home Screen iPadOS отдельного документированного значения в этих переменных нет. Документация Apple о полосе с кнопками описывает нативные приложения. [Спецификация и совместимость WCO](https://wicg.github.io/window-controls-overlay/) · [Apple WWDC25 о кнопках окна](https://developer.apple.com/videos/play/wwdc2025/208/?time=905) · [Полевые наблюдения об iPadOS 26](https://github.com/joe-bell/skills/blob/main/skills/apple-web-app/references/ios-26-notes.md#ipados-26-windows)

В установленном приложении на iPad верхняя строка библиотеки и читалки получает дополнительные 76 CSS px слева, если короткая или длинная сторона окна меньше соответствующей стороны экрана больше чем на 64 px. Допуск нужен для системных полос и небольших расхождений размеров. При полноэкранных размерах и в Safari дополнительный отступ равен нулю. Эвристика пересчитывается после изменения размеров. Почти полноэкранное окно с активными системными кнопками может совпасть по геометрии с полноэкранным режимом. Проверка физического iPad с iPadOS 26 и 27, в том числе Stage Manager, остаётся открытой.

### Интерфейс и сценарии

В библиотеке крупный заголовок переходит в компактный при прокрутке. Поиск по названию и автору работает вместе с фильтром. Карточка продолжения чтения и книжная сетка учитывают поля. Долгое нажатие, контекстное действие с клавиатуры или кнопка «⋯» открывают команды книги. Удаление подтверждается отдельным листом.

В читалке верхние действия и нижняя полоса прогресса скрыты до касания центра. Обе панели проявляются за 220 мс. «Аа» и навигация привязаны к кнопкам в широком альбомном окне стрелкой и открываются как нижние листы с ручкой в компактном. Панели используют системный шрифт и шкалу в `rem` от стиля `-apple-system-body` на iPad и iPhone. Интерфейс поддерживает клавиатурный фокус и настройку сокращения движения. Настройки чтения включают сегменты для колонок, полей и интервала, переключатель бионического чтения, нативные ползунки кегля и яркости и выбор темы. Книжные шрифты продолжают рисоваться движком. Меню выделения выводит команды в горизонтальной капсуле. [Apple HIG о листах](https://developer.apple.com/design/human-interface-guidelines/sheets) · [Apple HIG о всплывающих панелях](https://developer.apple.com/design/human-interface-guidelines/popovers) · [WebKit о Dynamic Type](https://webkit.org/blog/3709/using-the-system-font-in-web-content/)

| Экран | 834×1210 | 1210×834 |
|---|---|---|
| Пустая библиотека | [до](screens/ipados-before-portrait-empty.webp) / [после](screens/ipados-after-portrait-empty.webp) | [до](screens/ipados-before-landscape-empty.webp) / [после](screens/ipados-after-landscape-empty.webp) |
| Книжная сетка | [до](screens/ipados-before-portrait-library.webp) / [после](screens/ipados-after-portrait-library.webp) | [до](screens/ipados-before-landscape-library.webp) / [после](screens/ipados-after-landscape-library.webp) |
| Панели читалки | [до](screens/ipados-before-portrait-controls.webp) / [после](screens/ipados-after-portrait-controls.webp) | [до](screens/ipados-before-landscape-controls.webp) / [после](screens/ipados-after-landscape-controls.webp) |
| Аа | [до](screens/ipados-before-portrait-settings.webp) / [после](screens/ipados-after-portrait-settings.webp) | [до](screens/ipados-before-landscape-settings.webp) / [после](screens/ipados-after-landscape-settings.webp) |
| Вёрстка | [до](screens/ipados-before-portrait-layout.webp) / [после](screens/ipados-after-portrait-layout.webp) | [до](screens/ipados-before-landscape-layout.webp) / [после](screens/ipados-after-landscape-layout.webp) |
| Навигация | [до](screens/ipados-before-portrait-navigation.webp) / [после](screens/ipados-after-portrait-navigation.webp) | [до](screens/ipados-before-landscape-navigation.webp) / [после](screens/ipados-after-landscape-navigation.webp) |
| Выделение | [до](screens/ipados-before-portrait-selection.webp) / [после](screens/ipados-after-portrait-selection.webp) | [до](screens/ipados-before-landscape-selection.webp) / [после](screens/ipados-after-landscape-selection.webp) |

Исходные снимки этой серии сделаны со сборки задания 1 (`5049ba4` в `gh-pages`). Новые снимки сделаны в Playwright WebKit с сенсорным вводом и имитацией safe area. Локальный `?standalone=test` включает standalone-ветку для тестов. Размеры окна и экрана задаются отдельно, чтобы проверить полноэкранный запуск, уменьшение окна и обычный Safari. Playwright проверяет веб-часть шапки и геометрию панелей. Нативное оформление строки состояния и положение системных кнопок остаются за пределами этой эмуляции.

Для новой серии снимков после `./build.sh`:

```sh
BOOKWORM_SCREENS=ipados-after npx playwright test --project=webkit
```

Для исходной серии распакуйте `git archive 5049ba4` во временный каталог, укажите его абсолютный путь в `BOOKWORM_DIST` и задайте `BOOKWORM_SCREENS=ipados-before`.
