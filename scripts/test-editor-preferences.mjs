import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultEditorPreferences, normalizeEditorPreferences, editorFontStacks,
} from '../lib/editor-preferences.ts';

test('missing or corrupt stored preferences recover to usable defaults', () => {
  for (const value of [undefined, null, false, 42, 'broken storage', [], ['mono']]) {
    assert.deepEqual(normalizeEditorPreferences(value), defaultEditorPreferences);
  }
});

test('partial older preferences retain recognized choices and fill newly added fields', () => {
  assert.deepEqual(normalizeEditorPreferences({ fontSize: 18, fontFamily: 'serif' }), {
    ...defaultEditorPreferences, fontSize: 18, fontFamily: 'serif',
  });
});

test('new and invalid accent preferences default to graphite', () => {
  assert.equal(defaultEditorPreferences.accent, 'graphite');
  for (const accent of [undefined, null, '', 'unknown', 0, false, [], {}]) {
    assert.equal(normalizeEditorPreferences({ accent }).accent, 'graphite');
  }
});

test('every supported accent survives normalization without resetting saved editor choices', () => {
  for (const accent of ['graphite', 'sage', 'blue', 'violet']) {
    const saved = {
      fontSize: 18, fontFamily: 'serif', density: 'compact', accent,
      showInsights: true, focusMode: true,
    };
    assert.deepEqual(normalizeEditorPreferences(JSON.parse(JSON.stringify(saved))), saved);
  }
});

test('valid appearance and focus preferences survive a JSON storage roundtrip', () => {
  const preferences = {
    fontSize: 17, fontFamily: 'mono', density: 'compact', accent: 'violet',
    showInsights: true, focusMode: true,
  };
  assert.deepEqual(normalizeEditorPreferences(JSON.parse(JSON.stringify(preferences))), preferences);
});

test('out-of-range font sizes remain readable and fractional saved values become integers', () => {
  for (const [input, expected] of [[-100, 13], [12, 13], [13, 13], [15.4, 15], [15.6, 16], [20, 20], [1000, 20]]) {
    assert.equal(normalizeEditorPreferences({ fontSize: input }).fontSize, expected);
  }
});

test('nonfinite or nonnumeric font sizes fall back instead of producing invalid CSS', () => {
  for (const fontSize of [NaN, Infinity, -Infinity, '18', null, false, {}, []]) {
    assert.equal(normalizeEditorPreferences({ fontSize }).fontSize, defaultEditorPreferences.fontSize);
  }
});

test('unrecognized appearance fields fall back independently without losing valid preferences', () => {
  const actual = normalizeEditorPreferences({
    fontFamily: 'external-font', density: 'dense', accent: 'orange',
    fontSize: 19, showInsights: true, focusMode: true,
  });
  assert.deepEqual(actual, { ...defaultEditorPreferences, fontSize: 19, showInsights: true, focusMode: true });
});

test('stored strings and numbers cannot accidentally enable focus or insights', () => {
  for (const value of ['true', 'false', 1, 0, null, [], {}]) {
    const actual = normalizeEditorPreferences({ showInsights: value, focusMode: value });
    assert.equal(actual.showInsights, defaultEditorPreferences.showInsights);
    assert.equal(actual.focusMode, defaultEditorPreferences.focusMode);
  }
});

test('explicit false survives normalization alongside other custom values', () => {
  const actual = normalizeEditorPreferences({ fontFamily: 'serif', showInsights: false, focusMode: false });
  assert.equal(actual.fontFamily, 'serif');
  assert.equal(actual.showInsights, false);
  assert.equal(actual.focusMode, false);
});

test('unknown stored keys are discarded rather than becoming editor styling properties', () => {
  const stored = JSON.parse('{"fontSize":16,"accent":"blue","css":"display:none","__proto__":{"fontSize":99}}');
  const actual = normalizeEditorPreferences(stored);
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(defaultEditorPreferences).sort());
  assert.equal(actual.fontSize, 16);
  assert.equal(actual.accent, 'blue');
  assert.equal(Object.getPrototypeOf(actual), Object.prototype);
});

test('normalization does not mutate the caller or shared defaults', () => {
  const source = Object.freeze({ fontSize: 25, fontFamily: 'serif' });
  const baseline = { ...defaultEditorPreferences };
  const actual = normalizeEditorPreferences(source);
  assert.equal(source.fontSize, 25);
  actual.fontSize = 13;
  assert.deepEqual(defaultEditorPreferences, baseline);
  assert.deepEqual(normalizeEditorPreferences(undefined), baseline);
});

test('normalizing a restored configuration again is stable', () => {
  const first = normalizeEditorPreferences({ fontSize: 15.8, fontFamily: 'mono', density: 'bad', accent: 'blue', focusMode: true });
  assert.deepEqual(normalizeEditorPreferences(first), first);
});

test('every supported editor font has a generic local fallback', () => {
  assert.match(editorFontStacks.sans, /sans-serif/i);
  assert.match(editorFontStacks.serif, /serif/i);
  assert.match(editorFontStacks.mono, /monospace/i);
  for (const value of Object.values(editorFontStacks)) {
    assert.equal(typeof value, 'string');
    assert.ok(value.length > 0);
    assert.doesNotMatch(value, /url\(/i);
  }
});
