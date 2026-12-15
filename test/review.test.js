const test = require('node:test');
const assert = require('node:assert/strict');
const { changes, compose, merge } = require('../review.js');

const copy = (x) => JSON.parse(JSON.stringify(x));
const page = (id, more = {}) => ({ id, src: 0, index: +id.slice(1) - 1, rotate: 0, w: 600, h: 800, ...more });
const text = (id, value, more = {}) => ({ id, pageId: 'p1', type: 'text', text: value, x: 10, y: 10, w: 50, h: 12, rot: 0, size: 12, font: 'Helvetica', bold: false, italic: false, color: '#111111', opacity: 1, align: 'left', ...more });
const erase = (id, more = {}) => ({ id, pageId: 'p1', type: 'erase', line: 'l' + id, x: 10, y: 10, w: 50, h: 12, rot: 0, ...more });
const base = (more = {}) => ({ pages: [page('p1'), page('p2'), page('p3')], objects: [], settings: { numbers: { on: false, format: 'n', place: 'bottom-center' }, watermark: { on: false, text: '' } }, answers: {}, ...copy(more) });
const all = (found) => new Set(found.units.map((u) => u.id));

// Every choice must be possible, all gives the new document and none the old one.
function checkEnds(before, after, info) {
  const found = changes(before, after, info);
  assert.deepEqual(compose(before, after, found, all(found)), after);
  assert.deepEqual(compose(before, after, found, new Set()), before);
  return found;
}

test('each edited, deleted and added text is its own change', () => {
  const before = base({ objects: [text('a', 'Old note')] });
  const after = copy(before);
  after.objects = [text('a', 'Old note', { color: '#ff0000', size: 18 }), erase('e1'), text('t1', 'New', { from: 'e1', y: 40 }), erase('e2', { y: 80 }), text('n', 'Added', { y: 120 })];
  const made = new Map([['e1', text('t1', 'Was', { from: 'e1', y: 40 })], ['e2', text('t2', 'Gone', { from: 'e2', y: 80 })]]);
  const found = checkEnds(before, after, { made });
  assert.deepEqual(found.units.map((u) => [u.kind, u.before, u.after]), [['edit', '', ''], ['edit', 'Was', 'New'], ['delete', 'Gone', ''], ['add', '', 'Added']]);
  assert.deepEqual([found.units[0].colors, found.units[0].details], [['#111111', '#ff0000'], ['12 → 18 pt']]);
  assert.deepEqual(compose(before, after, found, new Set(['e2'])).objects.map((o) => o.id), ['a', 'e2']);
  assert.equal(compose(before, after, found, new Set(['e2'])).objects[0].color, '#111111');
});

test('text stays readable on an accepted background when its own change is rejected', () => {
  const before = base();
  const after = base({ objects: [{ id: 's', pageId: 'p1', type: 'rect', x: 0, y: 0, w: 300, h: 30, fill: '#ffee00', stroke: null }, erase('e1'), text('t1', '975.00', { from: 'e1' }), erase('e2'), text('t2', 'Monitor', { from: 'e2' })] });
  const made = new Map([['e1', text('t1', '930.00', { from: 'e1' })], ['e2', text('t2', 'Monitor', { from: 'e2' })]]);
  const found = checkEnds(before, after, { made, behind: new Map([['s', ['e1', 'e2']]]) });
  assert.deepEqual(found.units.map((u) => u.title), ['Background color', 'Change text']); // redrawn text isn't a change
  const texts = (ids) => compose(before, after, found, new Set(ids)).objects.map((o) => o.text || o.type);
  assert.deepEqual(texts(['s']), ['rect', 'erase', '930.00', 'erase', 'Monitor']);
  assert.deepEqual(texts(['e1']), ['erase', '975.00']);
});

test('pages can be added, deleted, turned and moved one by one', () => {
  const before = base({ objects: [text('a', 'On two', { pageId: 'p2' })] });
  const after = copy(before);
  after.pages = [page('p3', { rotate: 90 }), { id: 'p9', blank: true, rotate: 0, w: 600, h: 800 }, page('p1')];
  after.objects = [text('b', 'On the new page', { pageId: 'p9' })];
  const found = checkEnds(before, after);
  assert.deepEqual([...all(found)].sort(), ['order', 'page:p2', 'page:p3', 'page:p9']);
  const ids = (...on) => compose(before, after, found, new Set(on)).pages.map((p) => p.id);
  assert.deepEqual(ids('page:p9'), ['p1', 'p2', 'p3', 'p9']);
  assert.deepEqual(ids('page:p2'), ['p1', 'p3']);
  assert.deepEqual(ids('order'), ['p3', 'p1', 'p2']);
  assert.equal(compose(before, after, found, new Set(['page:p9'])).objects.length, 2);
});

test('a choice that leaves no page is refused', () => {
  const before = base({ pages: [page('p1')] });
  const after = base({ pages: [{ id: 'p9', blank: true, rotate: 0, w: 1, h: 1 }] });
  const found = changes(before, after);
  assert.throws(() => compose(before, after, found, new Set(['page:p1'])), /at least one page/);
});

test('form answers, page numbers and the watermark are separate changes', () => {
  const before = base({ answers: { city: 'Cork' } });
  const after = copy(before);
  after.answers = { city: 'Dublin', agree: true };
  after.settings.numbers = { on: true, format: 'total', place: 'top-right' };
  after.settings.watermark = { on: true, text: 'DRAFT' };
  const found = checkEnds(before, after, { fields: new Map([['city', { pageId: 'p1', x: 1, y: 1, w: 9, h: 9 }]]) });
  assert.deepEqual(found.units.map((u) => [u.title, u.before, u.after]), [['Form: city', 'Cork', 'Dublin'], ['Page numbers', 'None', '1 of 3, top right'], ['Watermark', 'None', 'DRAFT'], ['Form: agree', 'Empty', 'Checked']]);
  assert.deepEqual(compose(before, after, found, new Set(['watermark', 'field:agree'])).answers, { city: 'Cork', agree: true });
});

test('missing items go back next to their neighbors', () => {
  const list = (s) => [...s].map((id) => ({ id }));
  const ids = (l) => l.map((x) => x.id).join('');
  assert.equal(ids(merge(list('acd'), list('abcd'))), 'abcd');
  assert.equal(ids(merge(list('c'), list('abc'))), 'abc');
  assert.equal(ids(merge(list('xa'), list('ab'))), 'xab');
});

test('only the words that differ are marked, unless most of them do', () => {
  const { diff } = require('../review.js');
  const show = (a, b) => diff(a, b).map((p) => ({ same: '', del: '-', ins: '+' }[p.kind] + p.text));
  assert.deepEqual(show('Payment is due in 30 days', 'Payment is due in 45 days'), ['Payment is due in ', '-30', '+45', ' days']);
  assert.deepEqual(show('310.00', '325.00'), ['-310.00', '+325.00']);
  assert.deepEqual(show('Old', 'A whole new sentence'), ['-Old', '+A whole new sentence']);
});
