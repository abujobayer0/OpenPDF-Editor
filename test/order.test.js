const test = require('node:test');
const assert = require('node:assert/strict');
const { moveItems } = require('../editing.js');

const list = [...'abcde'].map((id) => ({ id }));
const move = (ids, to) => moveItems(list, new Set(ids), to).map((x) => x.id).join('');

test('moves one or several pages and keeps their order', () => {
  assert.equal(move('a', 2), 'bcade');
  assert.equal(move('e', 0), 'eabcd');
  assert.equal(move('db', 0), 'bdace');
  assert.equal(move('ac', 99), 'bdeac');
  assert.equal(move('c', 2), 'abcde');
  assert.equal(list.map((x) => x.id).join(''), 'abcde');
});
