import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fetchSessions, createCollector, hostUrl } from '../lib/collector.mjs';
import { openStore } from '../lib/store.mjs';
import { session, page, waitFor } from './fixtures.mjs';

test('host comes from the owning instance; it never falls back to a guessed port', () => {
  assert.equal(hostUrl({}), null);
  assert.equal(hostUrl({XANGI_EXTENSION_HOST_URL: 'http://127.0.0.1:1234'}), 'http://127.0.0.1:1234');
  for (const value of ['file:///tmp', 'http://user:secret@localhost', 'http://localhost/a', 'http://localhost/?token=secret']) assert.throws(() => hostUrl({XANGI_CONTEXT_HOST_URL: value}));
});

test('follows cursor pages and refuses incomplete snapshots, redirects and repeated cursors', async () => {
  const seen = [];
  const request = async (url, options) => {seen.push([url.searchParams.get('cursor'), options.redirect]); return Response.json(url.searchParams.has('cursor') ? page([session('b')]) : page([session('a')], true, 'next\tpage'));};
  assert.equal((await fetchSessions('http://localhost', {request})).length, 2);
  assert.deepEqual(seen, [[null, 'error'], ['next\tpage', 'error']]);
  await assert.rejects(fetchSessions('http://localhost', {request: async () => Response.json(page([], true, 'same'))}), /pagination/);
  await assert.rejects(fetchSessions('http://localhost', {request: async () => new Response('no', {status: 401})}), /401/);
  await assert.rejects(fetchSessions('http://localhost', {request: async () => Response.json({sessions: []})}), /shape/);
});

test('SSE updates reconcile the full list; failures keep cached values; stop ends requests', async () => {
  let current = session(), failing = false, connection;
  let requests = 0;
  const host = createServer((req, res) => {
    assert.equal(req.headers.authorization, undefined);
    if (req.url === '/api/sessions/stream') {
      res.writeHead(200, {'Content-Type': 'text/event-stream'});res.write(`event: sessions\ndata: ${JSON.stringify(page([current]))}\n\n`);connection = res;return;
    }
    requests++;
    res.writeHead(failing ? 503 : 200, {'Content-Type': 'application/json'});res.end(JSON.stringify(page([current])));
  });
  host.listen(0, '127.0.0.1'); await once(host, 'listening');
  const store = openStore(':memory:');
  const collector = createCollector({baseUrl: `http://127.0.0.1:${host.address().port}`, store, retryMs: 50});
  try {
    collector.start();await waitFor(() => collector.status.lastSuccessAt && connection);
    assert.equal(store.list()[0].usedTokens, 32000);
    const initialRequests=requests;
    current = session('session-a', 64000);connection.write('event: sess');connection.write(`ions\ndata: ${JSON.stringify(page([current]))}\n\n`);
    await waitFor(() => store.list()[0].usedTokens === 64000);
    assert.equal(requests,initialRequests,'a live snapshot must not re-read all history');
    failing = true;await collector.sync();
    assert.equal(collector.status.state, 'degraded');assert.equal(store.list()[0].usedTokens, 64000);
    failing = false;connection.end();
    await waitFor(() => collector.status.state === 'live');
    await collector.stop();const stoppedRequests=requests;await new Promise(r=>setTimeout(r,100));assert.equal(requests,stoppedRequests);
  } finally {await collector.stop();host.closeAllConnections();await new Promise(resolve => host.close(resolve));store.close();}
});

test('more than 10,000 sessions can be paged without the old 100-page ceiling', async () => {
  let pages=0;
  const request=async()=>{
    const n=pages++;
    return Response.json(page(Array.from({length:100},(_,i)=>({id:`session-${n*100+i}`})),n<130,`cursor-${n}`));
  };
  const rows=await fetchSessions('http://localhost',{request});
  assert.equal(pages,131);assert.equal(rows.length,13100);
});

test('first page is visible before history completes, and an interrupted scan preserves unrelated cached rows', async () => {
  const store=openStore(':memory:');store.ingest([session('cached')]);
  let pageNumber=0,release;
  const blocked=new Promise(resolve=>{release=resolve;});
  const request=async()=>{
    if(pageNumber++===0)return Response.json({...page([session('new')],true,'next'),meta:{hasMore:true,nextCursor:'next',total:13100}});
    await blocked;return new Response('unavailable',{status:503});
  };
  const collector=createCollector({baseUrl:'http://localhost',store,request});
  try {
    const work=collector.sync();
    await waitFor(()=>store.list().some(s=>s.id==='new'));
    assert.equal(collector.status.historyComplete,false);assert.equal(collector.status.totalSessions,13100);
    release();await work;
    assert.equal(collector.status.historyError,true);
    assert.deepEqual(store.list().map(s=>s.id).sort(),['cached','new']);
  }finally{release();await collector.stop();store.close();}
});
