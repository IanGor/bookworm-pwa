export const DEFAULT_SIZE = 20;

const marginSizes = {
  compact: { outer: .04, inner: .035, vertical: .064 },
  book: { outer: .072, inner: .05, vertical: .088 },
  wide: { outer: .096, inner: .064, vertical: .108 },
};
const lineSpacing = { tight: 1.2, normal: 1.4, loose: 1.6 };

// Approximate advance of a character in PT Serif prose, including spaces.
const averageAdvance = .5;
const readableEms = 35.6;
const minSpreadChars = 42;

export function resolveColumns({ width, height, size = DEFAULT_SIZE, columns = 'auto', margins = 'book' }) {
  if (columns === 1 || columns === '1') return 1;
  if (columns === 2 || columns === '2') return 2;
  if (height && height > width) return 1;
  const preset = marginSizes[margins] ?? marginSizes.book;
  const leaf = width / 2;
  const spreadWidth = leaf - (leaf * preset.outer - leaf * preset.inner);
  const innerMargin = Math.min(spreadWidth * .22, Math.max(size * .35, leaf * preset.inner));
  const charsPerColumn = (spreadWidth - 2 * innerMargin) / (size * averageAdvance);
  return charsPerColumn >= minSpreadChars ? 2 : 1;
}

export function pageGeometry({ width, height, size = DEFAULT_SIZE, columns = 1,
  margins = 'book', spacing = 'normal', scroll = false, scale = 1 }) {
  const resolvedColumns = resolveColumns({ width, height, size, columns, margins });
  const preset = marginSizes[margins] ?? marginSizes.book;
  const spread = resolvedColumns === 2;
  const naturalWidth = Math.min(width, 2400 * resolvedColumns / scale);
  const preferredWidth = size * readableEms / (1 - 2 * marginSizes.book.outer);
  const layoutWidth = spread ? naturalWidth : Math.min(naturalWidth, preferredWidth);
  const leaf = layoutWidth / resolvedColumns;
  const outer = leaf * preset.outer;
  const inner = leaf * preset.inner;
  const spreadInset = spread ? outer - inner : 0;
  const fontSize = size * scale;
  const pageWidth = Math.max(120, Math.floor((leaf - spreadInset) * scale));
  const pageHeight = Math.max(260, Math.min(3200, Math.round(height * scale)));
  const horizontalMargin = Math.ceil(Math.min(pageWidth * .22,
    Math.max(fontSize * .35, (spread ? inner : outer) * scale)));
  const verticalMargin = Math.ceil(Math.min(pageHeight * .2, scroll ? fontSize * .72 :
    Math.min(116 * scale, Math.max(32 * scale, pageHeight * preset.vertical))));
  const surfaceWidth = pageWidth * resolvedColumns / scale;
  return {
    width: pageWidth, height: pageHeight, size: fontSize, horizontalMargin, verticalMargin,
    lineSpacing: lineSpacing[spacing] ?? lineSpacing.normal,
    columns: resolvedColumns, scroll, surfaceWidth,
    surfaceInset: (width - surfaceWidth) / 2,
    gutter: spread ? 2 * horizontalMargin / scale : 0,
    charactersPerLine: (pageWidth - 2 * horizontalMargin) / (fontSize * averageAdvance),
  };
}

// A small height deficit can be the system status or menu bar in full screen.
export function isReducedWindow(width, height, screenWidth, screenHeight) {
  if (!screenWidth || !screenHeight) return false;
  const [shortEdge, longEdge] = [width, height].sort((a, b) => a - b);
  const [screenShort, screenLong] = [screenWidth, screenHeight].sort((a, b) => a - b);
  const tolerance = 64;
  return shortEdge <= screenShort + tolerance && longEdge <= screenLong + tolerance &&
    (screenShort - shortEdge > tolerance || screenLong - longEdge > tolerance);
}
