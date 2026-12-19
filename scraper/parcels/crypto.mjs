// Passphrase encryption for the landowner leads, readable in the browser with WebCrypto.
// gzip(JSON) -> AES-256-GCM, key = PBKDF2-SHA256(passphrase, 16-byte salt, 310,000 rounds).
import { randomBytes, pbkdf2Sync, createCipheriv, createDecipheriv } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';

export const ITERATIONS = 310000;

export function encryptJSON(obj, passphrase) {
  if (!passphrase || passphrase.length < 12) throw new Error('Passphrase must be at least 12 characters.');
  const salt = randomBytes(16), iv = randomBytes(12);
  const key = pbkdf2Sync(passphrase, salt, ITERATIONS, 32, 'sha256');
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(gzipSync(Buffer.from(JSON.stringify(obj)))), c.final(), c.getAuthTag()]);
  return { v: 1, alg: 'AES-256-GCM', kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, gzip: true,
    salt: salt.toString('base64'), iv: iv.toString('base64'), data: body.toString('base64') };
}

export function decryptJSON(box, passphrase) {
  const salt = Buffer.from(box.salt, 'base64'), iv = Buffer.from(box.iv, 'base64'), all = Buffer.from(box.data, 'base64');
  const key = pbkdf2Sync(passphrase, salt, box.iterations, 32, 'sha256');
  const d = createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(all.subarray(all.length - 16));
  const plain = Buffer.concat([d.update(all.subarray(0, all.length - 16)), d.final()]);
  return JSON.parse((box.gzip ? gunzipSync(plain) : plain).toString('utf8'));
}
