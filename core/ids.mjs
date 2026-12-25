// Short random ids from the global Web Crypto, so they work in Node, browsers and serverless hosts.
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

// Never starting with '-', so an id reads as a plain word and never looks like a command-line flag.
export function uid() {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (b) => ALPHABET[b & 63]).join('').replace(/^-/, 'x');
}
