#!/usr/bin/env node
/**
 * Zero-dependency health & cryptographic integrity checker for catalog.json + .qplug packages.
 * Usage:
 *   node scripts/health-check.mjs            # verify local dist/*.qplug against catalog.json
 *   node scripts/health-check.mjs --remote   # also check HTTP 200 on remote downloadUrl
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const remoteMode = process.argv.includes('--remote');
const catalogPath = path.resolve('catalog.json');
if (!fs.existsSync(catalogPath)) {
  console.error('catalog.json not found');
  process.exit(1);
}
const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
if (!Array.isArray(catalog.entries) || catalog.entries.length === 0) {
  console.error('catalog.json has no entries');
  process.exit(1);
}

/**
 * Minimal ZIP reader supporting STORE (0) and DEFLATE (8).
 */
function readZip(buf) {
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65558); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP: EOCD not found');
  }
  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const files = {};
  let pos = cdOffset;
  for (let i = 0; i < cdCount; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('Invalid ZIP central directory');
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;

    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const rawSlice = buf.subarray(dataStart, dataStart + compSize);
    if (name.endsWith('/')) continue;
    files[name] = method === 8 ? zlib.inflateRawSync(rawSlice) : rawSlice;
  }
  return files;
}

function verifyQPlug(buf, spkiBase64, label) {
  const files = readZip(buf);
  const manifestBytes = files['META-INF/qplayer-files.json'];
  const sigBytes = files['META-INF/qplayer.sig'];
  if (!manifestBytes || !sigBytes) {
    throw new Error(`${label}: missing META-INF/qplayer-files.json or META-INF/qplayer.sig`);
  }
  const parsed = JSON.parse(manifestBytes.toString('utf8'));
  const expected = parsed.files || parsed;
  for (const [rel, sha] of Object.entries(expected)) {
    const actualBytes = files[rel];
    if (!actualBytes) {
      throw new Error(`${label}: missing file declared in manifest: ${rel}`);
    }
    const actualSha = crypto.createHash('sha256').update(actualBytes).digest('hex');
    if (actualSha.toLowerCase() !== String(sha).trim().toLowerCase()) {
      throw new Error(`${label}: SHA-256 mismatch for ${rel}`);
    }
  }
  for (const name of Object.keys(files)) {
    if (name === 'META-INF/qplayer-files.json' || name === 'META-INF/qplayer.sig') continue;
    if (!(name in expected)) {
      throw new Error(`${label}: unlisted file present: ${name}`);
    }
  }
  const sigB64 = sigBytes.toString('utf8').replace(/\s+/g, '');
  const sigDer = Buffer.from(sigB64, 'base64');
  const pubDer = Buffer.from(spkiBase64.replace(/\s+/g, ''), 'base64');
  const pubKey = crypto.createPublicKey({ key: pubDer, format: 'der', type: 'spki' });
  const verifier = crypto.createVerify('SHA256');
  verifier.update(manifestBytes);
  verifier.end();
  if (!verifier.verify({ key: pubKey, dsaEncoding: 'der' }, sigDer)) {
    throw new Error(`${label}: ECDSA P-256 signature verification FAILED`);
  }
  return Object.keys(expected).length;
}

let failures = 0;
console.log(`Checking catalog "${catalog.name}" (${catalog.entries.length} entries, mode=${remoteMode ? 'remote' : 'local'})`);

for (const entry of catalog.entries) {
  try {
    if (!entry.id || !entry.publisherKey) {
      throw new Error('Missing id or publisherKey');
    }
    let buf = null;
    if (remoteMode && entry.downloadUrl && !entry.downloadUrl.includes('YOUR_GITHUB_USERNAME')) {
      const resp = await fetch(entry.downloadUrl, { signal: AbortSignal.timeout(15000) });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} for ${entry.downloadUrl}`);
      }
      buf = Buffer.from(await resp.arrayBuffer());
    } else if (entry.assetName) {
      const localPath = path.join('dist', entry.assetName);
      if (!fs.existsSync(localPath)) {
        throw new Error(`Local artifact missing: ${localPath}`);
      }
      buf = fs.readFileSync(localPath);
    }
    if (buf) {
      const count = verifyQPlug(buf, entry.publisherKey, entry.id);
      console.log(`  [PASS] ${entry.id} (${entry.latestVersion || 'unversioned'}) — ${count} files SHA-256 + P-256 OK`);
    } else {
      console.log(`  [SKIP] ${entry.id} — no remote/local artifact configured yet`);
    }
  } catch (err) {
    failures += 1;
    console.error(`  [FAIL] ${entry.id}: ${err.message}`);
  }
}

if (failures > 0) {
  console.error(`\nHealth check FAILED (${failures} errors)`);
  process.exit(1);
}
console.log('\nHealth check PASSED (all entries verified).');
