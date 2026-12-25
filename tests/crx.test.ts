import { generateKeyPairSync } from 'node:crypto';
import { expect, test } from 'vitest';
import { extensionId, packCrx, verifyCrx } from '../scripts/crx.mjs';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
const zip = Buffer.from('zip content');

test('a packed CRX verifies and returns the same zip', () => {
  const result = verifyCrx(packCrx(zip, pem));
  expect(result.zip.equals(zip)).toBe(true);
  expect(extensionId(result.publicKey)).toMatch(/^[a-p]{32}$/);
});

test('a changed CRX is rejected', () => {
  const crx = packCrx(zip, pem);
  crx[crx.length - 1] ^= 1;
  expect(() => verifyCrx(crx)).toThrow('Bad CRX signature');
});
