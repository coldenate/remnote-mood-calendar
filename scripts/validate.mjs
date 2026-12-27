import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Use the same validator as `remnote-plugin validate` without requiring a Git checkout.
const require = createRequire(import.meta.url);
const { parseManifest } = require('@remnote/plugin-sdk/dist/lib');
const sdk = require('@remnote/plugin-sdk/package.json');
const manifest = JSON.parse(readFileSync('public/manifest.json', 'utf8'));
const result = parseManifest(manifest);
console.log(`@remnote/plugin-sdk: ${sdk.version}`);
if (!result.success) {
  for (const { field, message } of result.errors) console.error(`${field}: ${message}`);
  process.exit(1);
}
const { major, minor, patch } = manifest.version;
const pkg = require('../package.json');
if (pkg.name !== manifest.id || pkg.author !== manifest.author || pkg.version !== `${major}.${minor}.${patch}` ||
    pkg.dependencies[sdk.name] !== sdk.version) throw Error('Package or SDK mismatch');
for (const path of ['README.md', 'public/logo.svg', 'THIRD_PARTY_NOTICES.txt']) {
  if (!readFileSync(path, 'utf8').trim()) throw Error(`Empty ${path}`);
}
for (const path of ['public/logo.png', 'public/screenshot.png']) {
  if (!readFileSync(path).subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) {
    throw new Error(`Invalid PNG: ${path}`);
  }
}
console.log('Manifest: OK');
