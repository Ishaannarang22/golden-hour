// Makes a fixed extension ID for the unpacked dev extension, so Google sign-in can redirect back to it.
// Prints a public key for the "key" field of extension/manifest.json and the extension ID it gives.
// Chrome only needs the public key to fix the ID of an unpacked extension. The private key stays in
// memory and is dropped when this exits: it is never printed or written to disk.
// Usage: node scripts/devkey.mjs
import { generateKeyPairSync, createHash } from 'node:crypto';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const der = publicKey.export({ type: 'spki', format: 'der' });

// Chrome's extension ID: the first 32 hex digits of the SHA-256 of the key, with 0-f written as a-p.
const id = createHash('sha256').update(der).digest('hex').slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

console.log(`key: ${der.toString('base64')}`);
console.log(`id:  ${id}`);
