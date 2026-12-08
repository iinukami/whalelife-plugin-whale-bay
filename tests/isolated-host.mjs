/*! Copyright (c) 2026 iinukami and contributors.
 * SPDX-License-Identifier: AGPL-3.0-only
 * Additional terms under AGPLv3 Section 7: see LICENSE-ADDITIONAL.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
export const gameId = 'whale-bay-shops';
export const table = '/plugins/games/' + gameId + '/table';
export const api = '/plugins/games/api';

export async function withIsolatedHost(run, {packagePath} = {}) {
  assert.ok(process.env.WHALELIFE_HOST && process.env.WHALELIFE_GAMES,
    '设置 WHALELIFE_HOST 和 WHALELIFE_GAMES，分别指向独立的宿主及游戏平台源码目录');
  const host = pathToFileURL(resolve(process.env.WHALELIFE_HOST, 'core/index.ts'));
  const { boot } = await import(host);
  const { installOfficialFiles, inspectOfficialFiles } = await import(new URL('official-package-files.ts', host));
  const { version } = JSON.parse(await readFile(join(repo, 'package.json'), 'utf8'));
  const scratch = resolve(repo, '.artifacts', 'tests');
  await mkdir(scratch, {recursive:true});
  assert.equal(await realpath(scratch), scratch);
  const root = await mkdtemp(join(scratch, 'host-'));
  let app;
  try {
    const parent = join(root, 'plugins/games');
    await mkdir(parent, {recursive:true});
    for (const name of ['index.ts','plugin.yaml','src','web']) {
      await cp(join(process.env.WHALELIFE_GAMES, name), join(parent, name), {recursive:true});
    }
    const pkg = await readFile(packagePath ?? join(repo, 'dist', gameId + '-' + version + '.wlpkg.gz'));
    const sha256 = createHash('sha256').update(pkg).digest('hex');
    const cache = join(root, '.artifacts/official-packages');
    await mkdir(cache, {recursive:true});
    await writeFile(join(cache, sha256 + '.wlpkg.gz'), pkg);
    const spec = {directory:'plugins/games/sub/' + gameId, sha256};
    await installOfficialFiles(root, spec);
    assert.equal((await inspectOfficialFiles(root, spec)).state, 'installed');
    await mkdir(join(root,'config'));
    await writeFile(join(root,'config/config.json'), JSON.stringify({
      log: {level:'warn'}, web: {host:'127.0.0.1', port:0}, memory:{root:'memory',budget_tokens:6000},
      providers:[{id:'mock',base_url:'http://127.0.0.1:1/v1'}],
      models:[{id:'mock',provider:'mock',model:'mock',type:'chat',enabled:true,context_window:96000}],
      model_bindings:{chat:'mock'}, personas:{test:{name:'鲸鲸',file:'fixture.md',permission:'full'}},
      channels:{web:{persona:'test',permission:'full'}},
    }));
    app = await boot(root);
    for (const id of ['games','games/' + gameId]) {
      const record = app.runtime.records.get(id);
      assert.equal(record?.status, 'active', id + ': ' + record?.error);
    }
    const origin = 'http://127.0.0.1:' + app.web.server.address().port;
    const login = await fetch(origin + '/api/login', {method:'POST', body:'{}'});
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const request = (path, data) => fetch(origin + path, {
      method:data === undefined ? 'GET' : 'POST',
      headers:{Cookie:cookie, Origin:origin, Referer:origin + table, 'Content-Type':'application/json'},
      ...(data === undefined ? {} : {body:JSON.stringify(data)}),
    });
    const json = async (path, data) => {
      const response = await request(path, data);
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      return result;
    };
    return await run({app, root, origin, request, json});
  } finally {
    try { await app?.close(); }
    finally {
      assert.equal(dirname(await realpath(root)), scratch);
      await rm(root, {recursive:true, force:true, maxRetries:3, retryDelay:100});
    }
  }
}
