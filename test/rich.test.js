const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, inline } = require('../rich.js');

test('a reply with bold list items becomes a list', () => {
  const blocks = parse('I can:\n\n- **Edit text:** change any line.\n- **Add things:** shapes\n  and lines.\n\nJust ask.');
  assert.deepEqual(blocks.map((b) => b.type), ['p', 'ul', 'p']);
  assert.equal(blocks[1].items.length, 2);
  assert.deepEqual(blocks[1].items[1].lines, ['**Add things:** shapes', 'and lines.']);
  assert.deepEqual(inline('**Edit text:** change'), [{ text: 'Edit text:', tag: 'strong' }, { text: ' change' }]);
});

test('numbered lists keep their numbers across blank lines', () => {
  const [list, ...rest] = parse('3. one\n\n4. two');
  assert.equal(rest.length, 0);
  assert.equal(list.start, 3);
  assert.equal(list.items.length, 2);
});

test('ordinary text from a document is left alone', () => {
  for (const text of ['5 * 3 * 2 = 30', 'FRT_2026_001', 'Paid -$40.00', '<b>hi</b>', 'a ** b ** c', '2026. A year']) {
    assert.deepEqual(inline(text), [{ text }], text);
  }
  assert.equal(parse('-$40.00 was removed')[0].type, 'p');
});
