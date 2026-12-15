const test = require('node:test');
const assert = require('node:assert/strict');
const { seal, open } = require('../vault.js');

const secret = 'sk-ant-test-not-a-real-key';
const password = 'a long test password';

test('only the right password opens the key', async () => {
  const sealed = await seal(secret, password);
  assert.equal(await open(sealed, password), secret);
  assert.equal(await open(sealed, password + ' '), null);
  assert.equal(await open(sealed, ''), null);
});

test('what is stored holds neither the key nor the password, and is never the same twice', async () => {
  const [a, b] = [await seal(secret, password), await seal(secret, password)];
  for (const text of [secret, password, btoa(secret), btoa(password)]) assert.ok(!a.includes(text));
  const [x, y] = [JSON.parse(a), JSON.parse(b)];
  for (const part of ['salt', 'iv', 'data']) assert.notEqual(x[part], y[part]);
});

test('changed or broken data is refused', async () => {
  const box = JSON.parse(await seal(secret, password));
  const data = (box.data[0] === 'A' ? 'B' : 'A') + box.data.slice(1);
  assert.equal(await open(JSON.stringify({ ...box, data }), password), null);
  assert.equal(await open('not json', password), null);
  assert.equal(await open('{}', password), null);
});
