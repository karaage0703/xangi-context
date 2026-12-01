import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../lib/store.mjs';
import { normalizeSession, usagePercent } from '../lib/model.mjs';
import { session } from './fixtures.mjs';

test('normalization distinguishes unknown from zero and uses the xangi model execution contract', () => {
  assert.equal(normalizeSession(session()).model, 'observed-model');
  assert.equal(normalizeSession(session()).backend, 'codex');
  assert.equal(normalizeSession({...session(),modelExecution:undefined}).model,'test-model');
  assert.equal(usagePercent(normalizeSession(session('zero', 0))), 0);
  const invalid = session(); invalid.contextUsage.contextWindow = 0;
  assert.equal(usagePercent(normalizeSession(invalid)), null);
  invalid.contextUsage.contextWindow = 128000; invalid.contextUsage.usedTokens = -1;
  assert.equal(normalizeSession(invalid).usedTokens, null);
  assert.equal(normalizeSession({id: '../escape'}), null);
  const normalized = JSON.stringify(normalizeSession(session()));
  assert.doesNotMatch(normalized, /PRIVATE|private/);
});

test('persists changed measurements, survives restart, and drops upstream deletions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'context-store-'));
  let clock = Date.now();
  const path = join(dir, 'context.sqlite');
  let store = openStore(path, {now: () => clock});
  try {
    store.ingest([session()]);
    clock += 1000; store.ingest([{...session(), title: 'タイトルのみ更新'}]);
    assert.equal(store.detail('session-a').total, 1);
    clock += 1000; store.ingest([session('session-a', 8000)]);
    assert.equal(store.detail('session-a').total, 2);
    store.close(); store = openStore(path, {now: () => clock});
    assert.equal(store.detail('session-a').points.at(-1).usedTokens, 8000);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.ok(store.lastSuccessAt());
    store.ingest([]);
    assert.equal(store.detail('session-a'), null);
    assert.deepEqual(store.list(), []);
  } finally {store.close(); rmSync(dir, {recursive: true, force: true});}
});

test('retention and point count are bounded, and unchanged live sessions keep their latest value', () => {
  let clock = Date.now();
  const store = openStore(':memory:', {now: () => clock, maxPoints: 2});
  try {
    for (const used of [1000, 2000, 3000]) {clock += 1000; store.ingest([session('session-a', used)]);}
    assert.equal(store.detail('session-a').total, 2);
    clock += 31 * 86400000; store.ingest([session('session-a', 3000)]);
    assert.equal(store.detail('session-a', 30).points.length, 0);
    assert.equal(store.list()[0].usedTokens, 3000);
  } finally {store.close();}
});

test('partial snapshots retain other sessions and slow baseline pages cannot overwrite newer live rows', () => {
  let clock=Date.now();const store=openStore(':memory:',{now:()=>clock});
  try{
    store.ingest([session('old')]);
    const startedAt=clock+1;clock+=10;
    const newer={...session('new',64000),updatedAt:'2026-11-08T02:00:00.000Z'};
    store.ingest([newer],{replace:false});
    assert.equal(store.list().length,2);
    store.ingest([session('new',1000)],{replace:false});
    assert.equal(store.list().find(s=>s.id==='new').usedTokens,64000);
    store.ingest([],{replace:true,startedAt});
    assert.deepEqual(store.list().map(s=>s.id),['new']);
  }finally{store.close();}
});
