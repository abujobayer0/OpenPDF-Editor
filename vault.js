/*
 * Encrypts an API key with a password, so that what is kept in the browser is useless without it.
 * PBKDF2-SHA-256 makes each password guess slow, and AES-256-GCM encrypts and detects tampering.
 * Uses the browser's own cryptography. The password itself is never stored.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KeyVault = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const ITERATIONS = 600000;
  const MIN_PASSWORD = 12;
  const LABEL = new TextEncoder().encode('pdf-editor-key-v1'); // ties the data to this use and version

  // Browsers only offer this on secure pages and, in most of them, for files opened directly.
  const available = () => Boolean(globalThis.crypto && globalThis.crypto.subtle);
  const pack = (bytes) => btoa(String.fromCharCode(...bytes));
  const unpack = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

  async function keyFrom(password, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function seal(secret, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: LABEL }, await keyFrom(password, salt), new TextEncoder().encode(secret));
    return JSON.stringify({ v: 1, salt: pack(salt), iv: pack(iv), data: pack(new Uint8Array(data)) });
  }

  // Gives the secret, or null if the password is wrong or the data was changed.
  async function open(sealed, password) {
    try {
      const { v, salt, iv, data } = JSON.parse(sealed);
      if (v !== 1) return null;
      const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unpack(iv), additionalData: LABEL }, await keyFrom(password, unpack(salt)), unpack(data));
      return new TextDecoder().decode(bytes);
    } catch { return null; }
  }

  return { available, seal, open, MIN_PASSWORD };
});
