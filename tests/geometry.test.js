import assert from 'node:assert/strict';
import test from 'node:test';
import { isReducedWindow, pageGeometry } from '../web/geometry.js';

const portrait = { width: 834, height: 1210, scale: 2 };
const landscape = { width: 1210, height: 834, scale: 2 };

for (const viewport of [portrait, landscape]) {
  test('single-column measure at ' + viewport.width, () => {
    const { charactersPerLine, horizontalMargin, surfaceInset } = pageGeometry(viewport);
    assert.ok(charactersPerLine >= 55 && charactersPerLine <= 75);
    assert.ok((horizontalMargin / 2 + surfaceInset) / viewport.width >= .06);
  });
  for (const columns of [1, 2]) {
    test('ordered margin presets at ' + viewport.width + ' × ' + columns, () => {
      const results = ['compact', 'book', 'wide'].map(margins => pageGeometry({ ...viewport, columns, margins }));
      for (const key of ['horizontalMargin', 'verticalMargin']) {
        assert.ok(results[0][key] < results[1][key] && results[1][key] < results[2][key], key);
      }
      if (columns === 2) {
        for (const result of results) {
          const inner = result.horizontalMargin / viewport.scale;
          assert.ok(result.gutter >= inner);
          assert.equal(result.gutter, 2 * inner);
          assert.ok(result.surfaceInset + inner > inner);
        }
      }
    });
  }
}

test('landscape spread measure with and without side insets', () => {
  for (const width of [1210, 1162]) {
    const result = pageGeometry({ ...landscape, width, columns: 2 });
    assert.ok(result.charactersPerLine >= 45 && result.charactersPerLine <= 60);
  }
});

test('old preset keys keep their ordering and unknown values use defaults', () => {
  assert.deepEqual(['tight', 'normal', 'loose'].map(spacing => pageGeometry({ ...portrait, spacing }).lineSpacing),
    [1.2, 1.4, 1.6]);
  assert.deepEqual(pageGeometry({ ...portrait, spacing: 'unknown', margins: 'unknown' }), pageGeometry(portrait));
});

test('window size detection tolerates system bars and screen rotation', () => {
  assert.equal(isReducedWindow(834, 1170, 834, 1210), false);
  assert.equal(isReducedWindow(1210, 810, 834, 1210), false);
  assert.equal(isReducedWindow(1210, 730, 834, 1210), true);
  assert.equal(isReducedWindow(690, 1180, 834, 1210), true);
  assert.equal(isReducedWindow(910, 690, 834, 1210), true);
  assert.equal(isReducedWindow(834, 1210, 0, 0), false);
});

test('auto columns switches between 1 in portrait/narrow and 2 in wide landscape', () => {
  assert.equal(pageGeometry({ ...portrait, columns: 'auto' }).columns, 1);
  assert.equal(pageGeometry({ ...portrait, size: 14, columns: 'auto' }).columns, 1);
  assert.equal(pageGeometry({ width: 1032, height: 1376, size: 16, scale: 2, columns: 'auto' }).columns, 1);
  assert.equal(pageGeometry({ ...landscape, columns: 'auto' }).columns, 2);
  assert.equal(pageGeometry({ width: 580, height: 760, scale: 2, columns: 'auto' }).columns, 1);
  assert.equal(pageGeometry({ ...landscape, size: 36, columns: 'auto' }).columns, 1);
});
