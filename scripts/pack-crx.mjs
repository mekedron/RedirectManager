// Usage: CRX_PRIVATE_KEY="$(cat key.pem)" node scripts/pack-crx.mjs <zip> <crx>
import { readFileSync, writeFileSync } from 'node:fs';
import { extensionId, packCrx, verifyCrx } from './crx.mjs';

const [zipPath, crxPath] = process.argv.slice(2);
const key = process.env.CRX_PRIVATE_KEY;
if (!zipPath || !crxPath || !key) {
  console.error('Usage: CRX_PRIVATE_KEY="$(cat key.pem)" node scripts/pack-crx.mjs <zip> <crx>');
  process.exit(1);
}
const crx = packCrx(readFileSync(zipPath), key);
const { publicKey } = verifyCrx(crx);
// A different key would give the extension a new id, and the saved rules would stay with the old one.
if (!readFileSync(new URL('../wxt.config.ts', import.meta.url), 'utf8').includes(`'${publicKey.toString('base64')}'`)) {
  console.error('CRX_PRIVATE_KEY does not match the public key in wxt.config.ts');
  process.exit(1);
}
writeFileSync(crxPath, crx);
console.log(`${crxPath}: ${crx.length} bytes, extension id ${extensionId(publicKey)}`);
