/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';

const root = new URL('../', import.meta.url);
const { name, version } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const paths = [
  'index.ts', 'plugin.yaml', 'README.md', 'LICENSE', 'LICENSE-ADDITIONAL', 'NOTICE.md',
  'THIRD_PARTY_NOTICES.md', 'vendor/monopoly-forge/LICENSE', 'vendor/monopoly-forge/core.mjs',
  'src/forge/rules.mjs', 'src/engine.mjs', 'src/board.mjs', 'src/purchase-target.mjs', 'src/table-setup.mjs', 'src/farewell.mjs',
  'web/table.html', 'web/table.js', 'web/table.css', 'web/voice.js', 'web/board.js', 'web/board.css',
  'web/sound.js', 'web/feedback.js', 'web/pawns.js', 'web/pawns.css', 'web/harbour-atlas.webp',
  'web/harbour-clear.webp', 'web/harbour-island.webp', 'web/atlas-layout.js', 'web/table-window.js',
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const contents = new Map(await Promise.all(paths.map(async path => [path, await readFile(new URL(path, root))])));
const manifest = contents.get('plugin.yaml').toString();
const id = /^id: ([a-z][a-z0-9-]*)$/m.exec(manifest)?.[1];
assert.ok(id);
assert.equal(name, 'whalelife-plugin-' + id);
assert.equal(/^version: (\S+)$/m.exec(manifest)?.[1], version);
const files = [...contents].map(([path, bytes]) => ({ path, sha256: hash(bytes) }));
contents.set('BUILD.json', Buffer.from(JSON.stringify({ version, files }, null, 2)));
const inventory = [...contents.keys()].sort().map(path => {
  const bytes = contents.get(path);
  return { path, size: bytes.length, sha256: hash(bytes) };
});
const header = Buffer.from(JSON.stringify({ format: 1, files: inventory }) + '\n');
const packed = gzipSync(Buffer.concat([header, ...inventory.map(item => contents.get(item.path))]));
const plain = gunzipSync(packed);
let offset = plain.indexOf(10) + 1;
const decoded = JSON.parse(plain.subarray(0, offset));
assert.deepEqual(decoded.files, inventory);
for (const item of decoded.files) {
  assert.equal(hash(plain.subarray(offset, offset + item.size)), item.sha256);
  offset += item.size;
}
assert.equal(offset, plain.length);
const dist = new URL('dist/', root);
await mkdir(dist, { recursive: true });
const target = fileURLToPath(new URL(id + '-' + version + '.wlpkg.gz', dist));
const temporary = target + '.' + randomUUID() + '.tmp';
try {
  await writeFile(temporary, packed, { flag: 'wx' });
  await rename(temporary, target);
} finally {
  await rm(temporary, { force: true });
}
console.log(target + '\nSHA-256 ' + hash(packed));
