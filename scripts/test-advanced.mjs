import assert from 'node:assert/strict';
import test from 'node:test';
import {
  protectedSpans, protectForModel, verifyMarkers, restoreProtected,
  planSections, seededRandom, addRareTypos, assertComplete,
} from '../lib/advanced-writing.ts';
import { defaults } from '../lib/writing.ts';

test('large paragraphs prefer whole sentences over arbitrary word boundaries',()=>{
 const source='One short sentence. Another complete sentence fits. A final sentence ends here.';
 const sections=planSections(source,55);
 assert.equal(sections.map(s=>s.text).join(''),source);
 assert.ok(sections.filter(s=>s.editable).every(s=>s.text.endsWith('.')));
});

// Run without a browser, network access, or model weights:
// node --experimental-strip-types scripts/test-advanced.mjs
const settings = { ...defaults, strength: 80 };
const marker = /\[\[KEEP_[A-Z]+_\d+\]\]/g;
const join = sections => sections.map(section => section.text).join('');
const selectedSpan = (source, value) => {
  const start = source.indexOf(value);
  assert.notEqual(start, -1, 'The selection fixture must occur in the source.');
  return { start, end: start + value.length };
};

test('protection round-trips quotes, links, code, citations, numbers, and exact terms', () => {
  const source = 'Keep "really 12.5% https://example.com/a?q=9"; ‘another phrase’; '
    + "'single\nquote'; `could(42)`; [Smith, 2026]; 2026-10-12; 08:30; Product Alpha.";
  const plan = protectForModel(source, { ...settings, protectedTerms: 'Product Alpha' });
  assert.equal(restoreProtected(plan.masked, plan), source);
  for (const value of ['really', 'https:', 'single', 'could', 'Smith', '2026', '08:30', 'Product Alpha']) {
    assert.ok(!plan.masked.replace(marker, '').includes(value), `${value} must be masked`);
  }
  assert.equal(new Set(plan.values.map(item => item.marker)).size, plan.values.length);
});

test('overlapping quote, URL, number, and protected phrase ranges form one span', () => {
  const quote = '"Please use https://example.com/42 for 12.5% growth"';
  const source = `Before ${quote} after.`;
  const options = { ...settings, protectedTerms: 'Please use https://example.com/42' };
  assert.deepEqual(protectedSpans(source, options), [{ start: 7, end: 7 + quote.length }]);
  assert.equal(restoreProtected(protectForModel(source, options).masked, protectForModel(source, options)), source);
});

for (const [label, source, chosen] of [
  ['quote', 'Outside "really use https://example.com/12 today" after.', 'really'],
  ['URL', 'Outside https://example.com/123/path after.', '123'],
  ['number', 'Outside 12345.67% after.', '345'],
  ['protected phrase', 'Outside Product Alpha after.', 'Alpha'],
]) {
  test(`selection inside a protected ${label} cannot expose its contents`, () => {
    const plan = protectForModel(source, { ...settings, protectedTerms: 'Product Alpha' }, selectedSpan(source, chosen));
    assert.equal(plan.masked.replace(marker, '').trim(), '');
    assert.ok(planSections(plan.masked).every(section => !section.editable));
    assert.equal(restoreProtected(plan.masked, plan), source);
  });
}

test('selection preserves surrounding text while allowing only selected prose to change', () => {
  const source = 'Before "keep this"; selected prose; https://example.com/42 after.';
  const plan = protectForModel(source, settings, selectedSpan(source, 'selected prose'));
  const edited = plan.masked.replace('selected prose', 'revised wording');
  assert.equal(restoreProtected(edited, plan), source.replace('selected prose', 'revised wording'));
});

test('a selection crossing a quote boundary keeps the entire quote protected', () => {
  const source = 'Before "keep this quote" and selected prose after.';
  const selection = { start: source.indexOf('this'), end: source.indexOf(' after.') };
  const plan = protectForModel(source, settings, selection);
  assert.ok(!plan.masked.includes('quote'));
  assert.ok(plan.masked.includes(' and selected prose'));
  assert.equal(restoreProtected(plan.masked.replace('selected prose', 'new prose'), plan), source.replace('selected prose', 'new prose'));
});

test('disabling quotation protection leaves prose editable but still protects numbers', () => {
  const plan = protectForModel('"really 42 people"', { ...settings, protectQuotes: false });
  assert.ok(plan.masked.includes('really'));
  assert.ok(!plan.masked.replace(marker, '').includes('42'));
  assert.equal(restoreProtected(plan.masked, plan), '"really 42 people"');
});

test('protected terms use literal matching and preserve original case', () => {
  const source = 'C++ and PRODUCT.ALPHA are product names.';
  const plan = protectForModel(source, { ...settings, protectedTerms: 'C++, product.alpha' });
  assert.ok(!plan.masked.includes('C++'));
  assert.ok(!plan.masked.includes('PRODUCT.ALPHA'));
  assert.equal(restoreProtected(plan.masked, plan), source);
});

test('source text resembling markers cannot collide with generated markers', () => {
  const source = 'Literal [[KEEP_FORMA_0]] and [[KEEP_FORMAX_0]] plus "protected".';
  const plan = protectForModel(source, settings);
  assert.equal(restoreProtected(plan.masked, plan), source);
  for (const item of plan.values) assert.ok(!source.includes(item.marker));
});

for (const [label, mutate] of [
  ['missing', markers => markers[0]],
  ['duplicated', markers => markers.join(' ') + ' ' + markers[0]],
  ['reordered', markers => [...markers].reverse().join(' ')],
  ['renamed', markers => markers.join(' ').replace('KEEP_FORMA_', 'KEEP_OTHER_')],
  ['malformed', markers => markers.join(' ').replace('[[KEEP_', '[KEEP_')],
  ['invented', markers => markers.join(' ') + ' [[KEEP_NEW_9]]'],
]) {
  test(`restoration rejects ${label} markers`, () => {
    const plan = protectForModel('"first" and "second"', settings);
    assert.throws(() => restoreProtected(mutate(plan.values.map(item => item.marker)), plan), /protected content/i);
  });
}

test('marker verification allows editing prose around intact ordered markers', () => {
  assert.doesNotThrow(() => verifyMarkers('Old [[KEEP_FORMA_0]] prose.', 'New prose [[KEEP_FORMA_0]].'));
});

for (const source of ['', ' \n\t ', '  First paragraph.\n\n\tSecond paragraph.  ', 'First.\n \t\n\nSecond.']) {
  test(`sections reconstruct whitespace exactly: ${JSON.stringify(source)}`, () => {
    const sections = planSections(source, 40);
    assert.equal(join(sections), source);
    assert.ok(sections.filter(section => section.editable).every(section => section.text.length <= 40));
  });
}

test('long paragraphs split into bounded model inputs without losing whitespace', () => {
  const source = '  ' + 'A paragraph with several short words. '.repeat(100) + '\n\nTail.  ';
  const sections = planSections(source, 70);
  assert.equal(join(sections), source);
  assert.ok(sections.filter(section => section.editable).length > 20);
  assert.ok(sections.filter(section => section.editable).every(section => section.text.length <= 70));
});

test('protected markers remain intact during chunking and marker-only sections skip the model', () => {
  const source = '[[KEEP_FORMA_0]]\n\nShort prose beside [[KEEP_FORMA_1]].';
  const sections = planSections(source, 25);
  assert.equal(join(sections), source);
  assert.equal(sections[0].editable, false);
  for (const value of source.match(marker)) assert.ok(sections.some(section => section.text.includes(value)));
});

test('a genuinely overlong unbroken word is rejected', () => {
  assert.throws(() => planSections('a'.repeat(41), 40), /unbroken word|section limit/i);
});

test('a word at the section limit accepts following separator whitespace', () => {
  const source = 'abcdefgh rest';
  const sections = planSections(source, 8);
  assert.equal(join(sections), source);
  assert.ok(sections.filter(section => section.editable).every(section => section.text.length <= 8));
});

test('whitespace preceding a full-size chunk is not duplicated', () => {
  const source = '   word';
  assert.equal(join(planSections(source, 4)), source);
});

test('long whitespace runs are retained without treating them as overlong words', () => {
  const source = 'Short' + ' '.repeat(100) + 'tail.';
  const sections = planSections(source, 40);
  assert.equal(join(sections), source);
  assert.ok(sections.filter(section => section.editable).every(section => section.text.length <= 40));
});

test('Windows paragraph separators remain noneditable', () => {
  const sections = planSections('First paragraph.\r\n\r\nSecond paragraph.');
  assert.equal(join(sections), 'First paragraph.\r\n\r\nSecond paragraph.');
  assert.ok(sections.some(section => !section.editable && section.text === '\r\n\r\n'));
});

test('seeded randomness is reproducible and bounded', () => {
  const first = seededRandom(431), second = seededRandom(431), different = seededRandom(432);
  const a = Array.from({ length: 100 }, first);
  assert.deepEqual(a, Array.from({ length: 100 }, second));
  assert.notDeepEqual(a, Array.from({ length: 100 }, different));
  assert.ok(a.every(value => value >= 0 && value < 1));
});

test('the same typo seed gives the same text, audit records, and at most two changes', () => {
  const source = 'because people really write words about things. '.repeat(4000);
  const first = addRareTypos(source, 482);
  assert.deepEqual(first, addRareTypos(source, 482));
  assert.ok(first.changes.length <= 2);
  assert.equal(first.text.length, source.length);
});

test('injected randomness exercises the typo path and two-change cap', () => {
  const source = 'because really people different';
  const result = addRareTypos(source, 7, () => 0);
  assert.equal(result.text, 'bceause raelly people different');
  assert.deepEqual(result.changes, [
    { before: 'because', after: 'bceause', position: 0 },
    { before: 'really', after: 'raelly', position: 8 },
  ]);
  assert.equal(result.seed, 7);
  assert.equal(result.text.length, source.length);
});

test('random values at or above the probability threshold leave text unchanged', () => {
  for (const value of [0.0001, 0.5, 0.99999]) {
    const result = addRareTypos('because really people', 0, () => value);
    assert.equal(result.text, 'because really people');
    assert.deepEqual(result.changes, []);
  }
});

test('swapping identical letters never creates a false change record', () => {
  const randomValues = [0, 0.4];
  const result = addRareTypos('little', 0, () => randomValues.shift());
  assert.equal(result.text, 'little');
  assert.deepEqual(result.changes, []);
});

test('forced typos cannot change quoted text, protected phrases, code, links, or numbers', () => {
  const source = '"because really" Product Alpha `people` https://example.com/42 19.5% because unknownterm Really';
  const plan = protectForModel(source, { ...settings, protectedTerms: 'Product Alpha' });
  const result = addRareTypos(plan.masked, 0, () => 0);
  assert.equal(result.changes.length, 1);
  assert.equal(restoreProtected(result.text, plan), source.replace(' because unknownterm', ' bceause unknownterm'));
});

test('forced typos respect selection boundaries through protected markers', () => {
  const source = 'because really people';
  const plan = protectForModel(source, settings, selectedSpan(source, 'really'));
  const result = addRareTypos(plan.masked, 0, () => 0);
  assert.equal(restoreProtected(result.text, plan), 'because raelly people');
});

test('complete output with protected numbers passes and restores original amounts', () => {
  const source = 'About 42 people attended on 2026-10-12.';
  const plan = protectForModel(source, settings);
  const result = plan.masked.replace('About', 'Approximately');
  assert.doesNotThrow(() => assertComplete(plan.masked, result, 'stop'));
  assert.equal(restoreProtected(result, plan), source.replace('About', 'Approximately'));
});

for (const reason of ['length', 'content_filter', null, undefined]) {
  test(`unfinished output is rejected for finish reason ${String(reason)}`, () => {
    assert.throws(() => assertComplete('A complete sentence.', 'A complete sentence.', reason), /before finishing|partial rewrite/i);
  });
}

test('empty completed output is rejected', () => {
  assert.throws(() => assertComplete('A sentence.', ' \n\t', 'stop'), /empty/i);
});

test('completion validation rejects missing protected markers', () => {
  const plan = protectForModel('There were 42 attendees.', settings);
  assert.throws(() => assertComplete(plan.masked, 'There were attendees.', 'stop'), /protected content/i);
});

for (const value of ['2', '2.5', '2026-10-12', '5%', 'Model2', '٢٣', '𝟠', '½', 'CO₂']) {
  test(`completion validation rejects unsupported new digits: ${value}`, () => {
    assert.throws(() => assertComplete('Some people attended.', `Some ${value} people attended.`, 'stop'), /new number/i);
  });
}

for (const value of ['B12', 'ISO9001', 'CO₂', '-5', '+5', '−5', '1e6', '1.2e-3', '12.5%', '٢٣', '𝟠', '½', '- 5', '+ 12.5', '− 8', '− ٢٥']) {
  test(`numeric tokens preserve their complete amount, identifier, and sign: ${value}`, () => {
    const plan = protectForModel(value, settings);
    assert.equal(plan.masked.replace(marker, '').trim(), '', 'All parts of a numeric value must be protected.');
    assert.equal(restoreProtected(plan.masked, plan), value);
    assert.doesNotThrow(() => assertComplete(plan.masked, plan.masked, 'stop'));
  });
}

test('unchanged alphanumeric identifiers do not fail numeric validation', () => {
  const source = 'Use Model2 and ISO9001 for this example.';
  const plan = protectForModel(source, settings);
  assert.doesNotThrow(() => assertComplete(plan.masked, plan.masked, 'stop'));
  assert.equal(restoreProtected(plan.masked, plan), source);
});

test('completion validation rejects substantial truncation and expansion', () => {
  const source = 'A careful account preserves every substantive detail. '.repeat(10);
  assert.throws(() => assertComplete(source, 'A short summary.', 'stop'), /length too much|lost or added/i);
  assert.throws(() => assertComplete(source, source.repeat(3), 'stop'), /length too much|lost or added/i);
  assert.doesNotThrow(() => assertComplete(source, source, 'stop'));
});

for (const [label, code] of [
  ['backtick block', '```javascript\nconst phrase = "utilize this";\nreturn phrase;\n```'],
  ['tilde block', '~~~python\nprint("carefully preserve this")\n~~~'],
  ['Windows line endings', '```text\r\nKeep this literal wording.\r\n```'],
]) {
  test(`fenced ${label} stays locked while surrounding prose can be rewritten`, () => {
    const source = `Editable before.\n\n${code}\n\nEditable after.`;
    const plan = protectForModel(source, settings);
    assert.ok(!plan.masked.includes('phrase') && !plan.masked.includes('preserve this') && !plan.masked.includes('literal wording'));
    const revised = plan.masked.replace('Editable before.', 'Revised opening.').replace('Editable after.', 'Revised ending.');
    assert.equal(restoreProtected(revised, plan), `Revised opening.\n\n${code}\n\nRevised ending.`);
  });
}

for (const fence of ['```javascript', '~~~python']) {
  test(`an unfinished ${fence} fence protects code through the end of the document`, () => {
    const source = `Editable opening.\n\n${fence}\nUse these literal words.\nKeep the remaining lines.`;
    const plan = protectForModel(source, settings);
    assert.ok(!plan.masked.includes('literal words'));
    assert.ok(!plan.masked.includes('remaining lines'));
    assert.equal(restoreProtected(plan.masked.replace('Editable opening.', 'Revised opening.'), plan), source.replace('Editable opening.', 'Revised opening.'));
  });
}
