import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../lib/store.mjs';
import { createContextServer } from '../server.mjs';
import { session } from './fixtures.mjs';

test('API requires managed bearer, rejects cross-site/writes, and only serves allowlisted data', async () => {
  const store = openStore(':memory:');store.ingest([session()]);
  const collector = {status: {state: 'live', lastSuccessAt: store.lastSuccessAt(), message: '接続中'}};
  const server = createContextServer({store, collector, token: 'extension-secret',macro:{overview:filters=>({filters})}});
  server.listen(0,'127.0.0.1');await once(server,'listening');
  const base=`http://127.0.0.1:${server.address().port}`;
  const auth={Authorization:'Bearer extension-secret'};
  try {
    assert.equal((await fetch(base+'/health')).status,401);
    assert.equal((await fetch(base+'/api/overview',{headers:{...auth,'sec-fetch-site':'cross-site'}})).status,403);
    assert.equal((await fetch(base+'/api/overview',{headers:auth,method:'POST'})).status,405);
    const overview=await (await fetch(base+'/api/overview',{headers:auth})).json();
    assert.equal(overview.summary.measured,1);assert.equal(overview.summary.highUsage,0);
    assert.doesNotMatch(JSON.stringify(overview),/private|PRIVATE|extension-secret/);
    const macro=await(await fetch(base+'/api/macro?model=sample-model',{headers:auth})).json();
    assert.equal(macro.filters.model,'sample-model');
    assert.deepEqual(Object.keys(macro.filters).sort(),['period','day','endDay','model','workspace','agent','tool','skill','channel','backend'].sort());
    for(const query of ['endDay=2026-11-07','day=2026-11-07&endDay=2026-11-03','day=2026-11-03&endDay=2026-11-31']){
      assert.equal((await fetch(base+'/api/macro?'+query,{headers:auth})).status,400);
    }
    assert.equal((await fetch(base+'/api/macro?unknown=value',{headers:auth})).status,400);
    assert.equal((await fetch(base+'/api/macro?model='+ 'x'.repeat(151),{headers:auth})).status,400);
    assert.equal((await fetch(base+'/api/sessions/session-a?days=2',{headers:auth})).status,400);
    assert.equal((await fetch(base+'/api/sessions/missing',{headers:auth})).status,404);
    assert.equal((await fetch(base+'/api/sessions/session-a?days=1',{headers:auth})).status,200);
    assert.equal((await fetch(base+'/config.json',{headers:auth})).status,404);
    assert.equal((await fetch(base+'/api/sessions/missing/analysis',{headers:auth})).status,404);
    assert.equal((await fetch(base+'/api/sessions/session-a/analysis?step=invalid',{headers:auth})).status,400);
    const unsupported=await (await fetch(base+'/api/sessions/session-a/analysis',{headers:auth})).json();
    assert.equal(unsupported.available,false);
  } finally {server.closeAllConnections();await new Promise(r=>server.close(r));store.close();}
});

test('managed entrypoint rejects incomplete launch arguments', () => {
  for (const args of [[], ['serve'], ['serve', '--workspace', ''], ['serve', '--workspace', '.', '--extra']]) {
    const result = spawnSync('./scripts/xangi-extension', args, {
      cwd: new URL('..', import.meta.url),
      env: {PATH: process.env.PATH, XANGI_EXTENSION_AUTH_TOKEN: 'test-token'},
      encoding: 'utf8',
      timeout: 3000,
    });
    assert.ok(result.status > 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /serve --workspace PATH/);
  }
});

test('managed entrypoint announces ephemeral loopback, authenticates, and exits on stdin EOF', async () => {
  const dir=mkdtempSync(join(tmpdir(),'context-managed-'));
  const child=spawn('./scripts/xangi-extension',['serve','--workspace',dir],{cwd:new URL('..',import.meta.url),env:{PATH:process.env.PATH,XANGI_EXTENSION_AUTH_TOKEN:'test-token',XANGI_EXTENSION_INSTANCE_ID:'test-instance'},stdio:['pipe','pipe','pipe']});
  let stdout='',stderr='';child.stderr.on('data',chunk=>{stderr+=chunk;});
  const timer=setTimeout(()=>child.kill('SIGKILL'),8000);
  try {
    const ready=await new Promise((resolve,reject)=>{child.stdout.on('data',chunk=>{stdout+=chunk;if(stdout.includes('\n')){try {resolve(JSON.parse(stdout.split('\n')[0]));}catch(error){reject(error);}}});child.once('exit',code=>reject(new Error(`early exit ${code}: ${stderr}`)));});
    assert.equal(ready.id,'xangi-context');assert.equal(ready.schemaVersion,2);assert.equal(ready.workspace,dir);
    assert.equal(new URL(ready.baseUrl).hostname,'127.0.0.1');assert.ok(Number(new URL(ready.baseUrl).port)>0);
    assert.equal((await fetch(ready.baseUrl+'/health')).status,401);
    const health=await (await fetch(ready.baseUrl+'/health',{headers:{Authorization:'Bearer test-token'}})).json();
    const built = existsSync(new URL('../public/index.html', import.meta.url));
    assert.equal(health.ready, built);
    assert.equal(health.sourceState, 'unconfigured');
    if (built) {
      const ui = await fetch(ready.baseUrl + '/ui', {headers: {Authorization: 'Bearer test-token'}});
      assert.equal(ui.status, 200);
      assert.match(await ui.text(), /<title>xangi-context<\/title>/);
    } else {
      assert.match(health.detail, /npm run build/);
    }
    const exit=once(child,'exit');child.stdin.end();assert.equal((await exit)[0],0);
  } finally {clearTimeout(timer);if(child.exitCode===null)child.kill('SIGKILL');rmSync(dir,{recursive:true,force:true});}
});
