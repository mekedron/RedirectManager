// CRX3 container, written with Node's own crypto so that signing pulls in no
// third-party code. Format: chromium/src/components/crx_file/crx3.proto
import { createHash, createPrivateKey, createPublicKey, createSign, createVerify } from 'node:crypto';

const MAGIC = Buffer.from('Cr24');
const CONTEXT = Buffer.from('CRX3 SignedData\0');

const uint32 = (n) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(n);
  return buffer;
};
const varint = (n) => {
  const bytes = [];
  for (; n > 127; n = Math.floor(n / 128)) bytes.push((n % 128) | 128);
  return Buffer.from([...bytes, n]);
};
const field = (number, data) => Buffer.concat([varint(number * 8 + 2), varint(data.length), data]);
const signedBytes = (header, zip) => [CONTEXT, uint32(header.length), header, zip];
const crxId = (publicKey) => createHash('sha256').update(publicKey).digest().subarray(0, 16);

/** The id Chrome shows: 32 letters from a to p. */
export const extensionId = (publicKey) =>
  crxId(publicKey).toString('hex').replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

export function packCrx(zip, privateKeyPem) {
  const key = createPrivateKey(privateKeyPem);
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const signedHeader = field(1, crxId(publicKey));
  const sign = createSign('sha256');
  signedBytes(signedHeader, zip).forEach((part) => sign.update(part));
  const proof = Buffer.concat([field(1, publicKey), field(2, sign.sign(key))]);
  const header = Buffer.concat([field(2, proof), field(10000, signedHeader)]);
  return Buffer.concat([MAGIC, uint32(3), uint32(header.length), header, zip]);
}

function readFields(buffer) {
  const fields = [];
  let at = 0;
  const next = () => {
    let value = 0;
    for (let scale = 1; ; scale *= 128) {
      const byte = buffer[at++];
      if (byte === undefined) throw new Error('Truncated CRX header');
      value += (byte & 127) * scale;
      if (byte < 128) return value;
    }
  };
  while (at < buffer.length) {
    const number = Math.floor(next() / 8);
    const length = next();
    fields.push([number, buffer.subarray(at, at + length)]);
    at += length;
  }
  return fields;
}

/** Checks the RSA signatures and returns the public key that matches the CRX id, plus the zip. */
export function verifyCrx(crx) {
  if (!crx.subarray(0, 4).equals(MAGIC) || crx.readUInt32LE(4) !== 3) throw new Error('Not a CRX3 file');
  const end = 12 + crx.readUInt32LE(8);
  const header = readFields(crx.subarray(12, end));
  const zip = crx.subarray(end);
  const signedHeader = header.find(([number]) => number === 10000)[1];
  const id = readFields(signedHeader).find(([number]) => number === 1)[1];
  let owner;
  for (const [, data] of header.filter(([number]) => number === 2)) {
    const proof = Object.fromEntries(readFields(data));
    const verify = createVerify('sha256');
    signedBytes(signedHeader, zip).forEach((part) => verify.update(part));
    if (!verify.verify({ key: proof[1], type: 'spki', format: 'der' }, proof[2])) throw new Error('Bad CRX signature');
    if (crxId(proof[1]).equals(id)) owner = proof[1];
  }
  if (!owner) throw new Error('No signature matches the CRX id');
  return { publicKey: owner, zip };
}
