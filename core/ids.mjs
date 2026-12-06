// Short random ids. Uses the global Web Crypto, so it runs in Node, browsers and Workers.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function uid() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = '';
  for (const b of bytes) out += ALPHABET[b & 63];
  return out;
}
