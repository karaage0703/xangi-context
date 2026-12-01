import {setTimeout as delay} from 'node:timers/promises';

export function hostUrl(env = process.env) {
  const raw = env.XANGI_CONTEXT_HOST_URL || env.XANGI_EXTENSION_HOST_URL;
  if (!raw) return null;
  const url = new URL(raw);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash) throw new Error('Host URL must be an HTTP(S) origin without credentials');
  return url.origin;
}

export async function fetchSessions(base, {request = fetch, signal, token, onPage, updatedSince, pageDelayMs = 0} = {}) {
  const rows = new Map();
  let cursor = '';
  const cursors = new Set();
  for (let page = 0; page < 1000; page++) {
    const url = new URL('/api/sessions', base);
    url.searchParams.set('limit', '100');
    if (updatedSince) url.searchParams.set('updatedSince',updatedSince);
    if (cursor) url.searchParams.set('cursor', cursor);
    const response = await request(url, {signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(10000)]), redirect: 'error', headers: token ? {Authorization: `Bearer ${token}`} : {}});
    if (!response.ok) throw new Error(`upstream-http-${response.status}`);
    // Bound response memory even when the upstream returns a malformed page.
    const reader = response.body.getReader();
    let bytes = 0;
    const chunks = [];
    try {
      for (;;) {
        const {done, value} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 8 * 1024 * 1024) throw new Error('upstream-page-too-large');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!Array.isArray(body.sessions) || !body.meta || typeof body.meta.hasMore !== 'boolean') throw new Error('upstream-shape');
    for (const row of body.sessions) if (row && typeof row.id === 'string') rows.set(row.id, row);
    onPage?.(body);
    if (!body.meta.hasMore) return [...rows.values()];
    cursor = body.meta.nextCursor;
    if (typeof cursor !== 'string' || !cursor || cursors.has(cursor)) throw new Error('upstream-pagination');
    cursors.add(cursor);
    if(pageDelayMs)await delay(pageDelayMs,undefined,{signal});
  }
  throw new Error('upstream-session-limit');
}

/** One reader for the extension, independent of the number of browser windows. */
export function createCollector({baseUrl, store, request = fetch, token, retryMs = 5000, reconcileMs = 300000}) {
  const status = {state: baseUrl ? 'connecting' : 'unconfigured', message: baseUrl ? 'xangiに接続しています' : '接続先xangiが未設定です', lastSuccessAt: store.lastSuccessAt(), streamConnected: false, historyComplete: false, historyError: false, totalSessions: null};
  const controller = new AbortController();
  const timers = new Set();
  let syncing, stopped = false, lastFullAt = 0, incrementalSince = store.lastSuccessAt(), streamConnections = 0;
  function later(fn, ms) {
    const timer = setTimeout(() => {timers.delete(timer); fn();}, ms);
    timer.unref?.();
    timers.add(timer);
    return timer;
  }
  function acquired(rows) {
    store.ingest(rows,{replace:false});
    status.lastSuccessAt=store.lastSuccessAt();
    status.state=status.streamConnected?'live':'degraded';
    status.message=status.streamConnected?(status.historyComplete?'接続中':status.historyError?'接続中 / 一部の履歴は未取得':'接続中 / 履歴を段階取得中'):'更新通知に再接続しています';
  }
  async function sync({full = true} = {}) {
    if (stopped || !baseUrl) return;
    if (syncing) return syncing;
    const startedAt=Date.now();
    if(full)status.historyError=false;
    const since=!full&&incrementalSince?new Date(Date.parse(incrementalSince)-5000).toISOString():undefined;
    syncing = (async () => {
      try {
        const rows = await fetchSessions(baseUrl, {request, signal: controller.signal, token, updatedSince:since, pageDelayMs:full?1000:0, onPage:body=>{
          if(stopped)return;
          if(full&&Number.isSafeInteger(body.meta.total))status.totalSessions=body.meta.total;
          acquired(body.sessions);
        }});
        if (stopped) return;
        store.ingest(rows,{replace:full,startedAt});
        if(full){status.historyComplete=true;status.historyError=false;lastFullAt=Date.now();}
        incrementalSince=new Date(startedAt).toISOString();
        status.lastSuccessAt = store.lastSuccessAt();
        status.state = status.streamConnected ? 'live' : 'degraded';
        status.message = status.streamConnected ? (status.historyComplete?'接続中':'接続中 / 履歴を段階取得中') : '更新通知に再接続しています';
      } catch {
        if (!stopped) {if(full)status.historyError=true;status.state = 'degraded'; status.message = '一部の履歴を取得できません。取得済みの値を表示しています';}
      }
    })();
    try { await syncing; } finally { syncing = undefined; }
  }
  async function stream() {
    if (stopped || !baseUrl) return;
    let reader, idle;
    const attempt = new AbortController();
    const resetIdle = () => {clearTimeout(idle); idle = setTimeout(() => attempt.abort(), 60000); idle.unref?.();};
    try {
      resetIdle();
      const response = await request(new URL('/api/sessions/stream', baseUrl), {redirect: 'error', signal: AbortSignal.any([controller.signal, attempt.signal]), headers: {Accept: 'text/event-stream', ...(token ? {Authorization: `Bearer ${token}`} : {})}});
      if (!response.ok || !response.headers.get('content-type')?.includes('text/event-stream')) throw new Error('stream unavailable');
      status.streamConnected = true;
      // Reconnects reconcile only changes since the last scan, not the entire history.
      if (++streamConnections > 1 && incrementalSince) void sync({full:false});
      reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      while (!stopped) {
        const {done, value} = await reader.read();
        if (done) break;
        resetIdle();
        buffer += decoder.decode(value, {stream: true});
        buffer = buffer.replace(/\r\n/g, '\n');
        if (buffer.length > 8 * 1024 * 1024) throw new Error('stream too large');
        let boundary;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const frame = buffer.slice(0, boundary);
          buffer = buffer.slice(boundary + 2);
          if (/^event:\s*sessions\s*$/m.test(frame)) {
            const data=frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
            const body=JSON.parse(data);
            if(!Array.isArray(body.sessions)||!body.meta||typeof body.meta.hasMore!=='boolean')throw new Error('stream shape');
            if(Number.isSafeInteger(body.meta.total))status.totalSessions=body.meta.total;
            // Stream snapshots are paginated. Upsert them without deleting older rows.
            acquired(body.sessions);
          }
        }
      }
    } catch { /* Surface a safe status; never include upstream payloads or tokens. */ }
    finally {
      clearTimeout(idle);
      attempt.abort();
      await reader?.cancel().catch(() => {});
      status.streamConnected = false;
      if (!stopped) {
        status.state = 'degraded'; status.message = '更新通知に再接続しています';
        later(() => {void sync({full:!lastFullAt}); void stream();}, retryMs);
      }
    }
  }
  function reconcile() {if (stopped) return; void sync({full:!lastFullAt||Date.now()-lastFullAt>=86400000}); later(reconcile, reconcileMs);}
  return {
    status,
    start() {if (!baseUrl) return; void sync(); void stream(); later(reconcile, reconcileMs);},
    sync,
    async stop() {
      stopped = true; controller.abort();
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      await syncing;
    },
  };
}
