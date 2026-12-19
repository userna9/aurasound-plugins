#!/usr/bin/env node
/**
 * Zero-dependency QPlayer ABI 1.0 .qplug packer & ECDSA P-256 signer.
 * Compatible with AuraSound HarmonyOS PluginPackageVerifier & QPlayer Android.
 *
 * Usage:
 *   node scripts/pack-and-sign.mjs plugins/subsonic-navidrome --key C:/Users/.../aurasound-publisher-p256-private.pem
 *   Or set env AURASOUND_SIGNING_PRIVATE_KEY (PEM text).
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// CRC-32 table (IEEE 802.3)
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let j = 0; j < 8; j++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Creates a clean standard ZIP buffer (method 0 STORE, UTF-8 names) with zero dependencies.
 */
function buildZip(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const crc = crc32(dataBuf);

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x0800, 6); // UTF-8 flag
    lh.writeUInt16LE(0, 8); // STORE
    lh.writeUInt16LE(0, 10); // mod time
    lh.writeUInt16LE(0x5421, 12); // mod date (deterministic)
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(dataBuf.length, 18);
    lh.writeUInt32LE(dataBuf.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    lh.writeUInt16LE(0, 28);
    localChunks.push(lh, nameBuf, dataBuf);

    // Central directory header (46 bytes + name)
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4); // version made by
    ch.writeUInt16LE(20, 6); // version needed
    ch.writeUInt16LE(0x0800, 8); // UTF-8 flag
    ch.writeUInt16LE(0, 10); // STORE
    ch.writeUInt16LE(0, 12);
    ch.writeUInt16LE(0x5421, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(dataBuf.length, 20);
    ch.writeUInt32LE(dataBuf.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt16LE(0, 30); // extra len
    ch.writeUInt16LE(0, 32); // comment len
    ch.writeUInt16LE(0, 34); // disk start
    ch.writeUInt16LE(0, 36); // internal attrs
    ch.writeUInt32LE(0, 38); // external attrs
    ch.writeUInt32LE(offset, 42);
    centralChunks.push(ch, nameBuf);

    offset += lh.length + nameBuf.length + dataBuf.length;
  }

  const centralSize = centralChunks.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, ...centralChunks, eocd]);
}

function collectFiles(rootDir, curDir = rootDir, out = []) {
  for (const name of fs.readdirSync(curDir)) {
    const full = path.join(curDir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) {
      if (name === 'META-INF' || name === '.git' || name === 'node_modules') continue;
      collectFiles(rootDir, full, out);
    } else if (stat.isFile()) {
      const rel = path.relative(rootDir, full).replace(/\\/g, '/');
      out.push({ name: rel, data: fs.readFileSync(full) });
    }
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return out;
}

function parseArgs(argv) {
  let pluginDir = '';
  let keyPath = '';
  let outDir = 'dist';
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--key' && i + 1 < argv.length) {
      keyPath = argv[++i];
    } else if (argv[i] === '--out' && i + 1 < argv.length) {
      outDir = argv[++i];
    } else if (!argv[i].startsWith('--')) {
      pluginDir = argv[i];
    }
  }
  return { pluginDir, keyPath, outDir };
}

const args = parseArgs(process.argv);
if (!args.pluginDir) {
  console.error('Usage: node scripts/pack-and-sign.mjs <pluginDir> [--key <privateKey.pem>] [--out <dist>]');
  process.exit(1);
}

const pluginJsonPath = path.join(args.pluginDir, 'plugin.json');
if (!fs.existsSync(pluginJsonPath)) {
  console.error(`Missing plugin.json in ${args.pluginDir}`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(pluginJsonPath, 'utf8'));
if (!manifest.id || !manifest.version) {
  console.error('plugin.json must contain id and version');
  process.exit(1);
}

const files = collectFiles(args.pluginDir);
const hashMap = {};
for (const f of files) {
  hashMap[f.name] = crypto.createHash('sha256').update(f.data).digest('hex');
}
const filesJsonText = JSON.stringify({ files: hashMap }, null, 2);
const filesJsonBuf = Buffer.from(filesJsonText, 'utf8');
const entries = [...files, { name: 'META-INF/qplayer-files.json', data: filesJsonBuf }];

let privateKeyPem = process.env.AURASOUND_SIGNING_PRIVATE_KEY || '';
if (!privateKeyPem && args.keyPath) {
  privateKeyPem = fs.readFileSync(args.keyPath, 'utf8');
}
if (!privateKeyPem) {
  console.error('No private key supplied. Pass --key <path> or set AURASOUND_SIGNING_PRIVATE_KEY.');
  process.exit(1);
}

const signer = crypto.createSign('SHA256');
signer.update(filesJsonBuf);
signer.end();
const sigDer = signer.sign({ key: privateKeyPem, dsaEncoding: 'der' });
const sigB64 = sigDer.toString('base64');

// Self-verify immediately
const pubKey = crypto.createPublicKey(privateKeyPem);
const verifier = crypto.createVerify('SHA256');
verifier.update(filesJsonBuf);
verifier.end();
if (!verifier.verify({ key: pubKey, dsaEncoding: 'der' }, sigDer)) {
  throw new Error('ECDSA P-256 self-verification failed!');
}

entries.push({ name: 'META-INF/qplayer.sig', data: Buffer.from(sigB64, 'utf8') });
fs.mkdirSync(args.outDir, { recursive: true });
const outFile = path.join(args.outDir, `${manifest.id}-${manifest.version}.qplug`);
const zipBuf = buildZip(entries);
fs.writeFileSync(outFile, zipBuf);

console.log(`PACKED_AND_SIGNED: ${outFile} (${zipBuf.length} bytes, ${files.length} source files)`);
console.log(`SIG_VERIFY_OK: SHA-256 + ECDSA P-256 DER`);
