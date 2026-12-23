import { createServer } from 'node:http';
import { accessSync, constants, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual, createHash } from 'node:crypto';
import { openStore } from './lib/store.mjs';
import { createCollector, hostUrl } from './lib/collector.mjs';
import { usagePercent } from './lib/model.mjs';
import {createAnalysisSource} from './lib/analysis-source.mjs';
import {createMacroService} from './lib/macro-service.mjs';
import {createPricingUpdater} from './lib/pricing-update.mjs';
import {createPricingResearch} from './lib/pricing-research.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(root, 'public');
const uiPath = resolve(publicDir, 'index.html');
const equal = (a, b) => {const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y);};
export function createContextServer({store, collector, token, macro, pricingUpdater, analysis=async()=>({available:false,reason:'実行記録の解析元が未設定です。'})} = {}) {
  return createServer(async (req, res) => {
    const send = (status, body) => {res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'}); res.end(JSON.stringify(body));};
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'");
    if (token && !equal(req.headers.authorization ?? '', `Bearer ${token}`)) return send(401, {error: '認証が必要です'});
    if (!token && !['localhost', '127.0.0.1', '[::1]'].includes((req.headers.host ?? '').replace(/:\d+$/, ''))) return send(403, {error: 'ローカル接続のみ利用できます'});
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, {error: '接続元が一致しません'});
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) return send(403, {error: '接続元が一致しません'});
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      if(token&&pricingUpdater&&path==='/api/pricing-update'&&req.method==='GET')return send(200,pricingUpdater.status());
      const action=token&&pricingUpdater&&path.match(/^\/api\/pricing-update\/(start|apply|discard)$/)?.[1];
      if(action&&req.method==='POST'){
        if(req.headers['content-type']?.split(';')[0]!=='application/json')return send(415,{error:'JSONで送信してください。'});
        let body='';
        for await(const chunk of req){
          body+=chunk.toString();
          if(body.length>1024)return send(413,{error:'要求が大きすぎます。'});
        }
        let data;
        try{data=JSON.parse(body);}catch{return send(400,{error:'JSONが不正です。'});}
        if(!data||typeof data!=='object')return send(400,{error:'要求が不正です。'});
        if(action==='start')return send(202,pricingUpdater.start());
        const result=pricingUpdater[action](data.id);
        if(!result)return send(409,{error:'料金表の変更案が切り替わりました。開き直してください。'});
        return send(result.error?500:200,result);
      }
      if(req.method!=='GET'){res.setHeader('Allow','GET');return send(405,{error:'読み取り専用です'});}
      if (path === '/health') {
        const sourceState = collector.status.state;
        try {
          accessSync(uiPath, constants.R_OK);
        } catch {
          return send(200, {ready: false, sourceState, detail: 'UI is not built. Run npm run build.'});
        }
        return send(200, {ready: true, sourceState});
      }
      if (['/', '/ui', '/index.html', '/app.js', '/analysis.js', '/macro.js', '/style.css'].includes(path)) {
        const file = ['/', '/ui', '/index.html'].includes(path) ? 'index.html' : path.slice(1);
        const body = readFileSync(resolve(publicDir, file));
        res.writeHead(200, {'Content-Type': file.endsWith('.js') ? 'text/javascript; charset=utf-8' : file.endsWith('.css') ? 'text/css; charset=utf-8' : 'text/html; charset=utf-8'});
        return res.end(body);
      }
      if(path==='/api/macro'){
        const filters=Object.fromEntries(['period','day','endDay','model','workspace','agent','tool','skill','channel','backend'].map(key=>[key,url.searchParams.get(key)??'']));
        filters.period||='7';
        const invalidDate=value=>value&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number.isNaN(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value);
        const invalidRange=invalidDate(filters.day)||invalidDate(filters.endDay)||(filters.endDay&&(!filters.day||filters.endDay<filters.day));
        if([...url.searchParams.keys()].some(key=>!Object.hasOwn(filters,key))||!['1','7','30','90','all'].includes(filters.period)||Object.values(filters).some(value=>value.length>150)||invalidRange)return send(400,{error:'集計条件が不正です'});
        return send(200,{...(macro?macro.overview(filters):{status:{phase:'unconfigured',reason:'全体集計が未設定です'}}),connection:{...collector.status},pricingUpdate:!!(token&&pricingUpdater?.researchAvailable)});
      }
      if (path === '/api/overview') {
        const sessions = store.list().sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') || a.id.localeCompare(b.id));
        const measured = sessions.filter(s => usagePercent(s) !== null);
        return send(200, {status: {...collector.status}, sessions, summary: {sessions: sessions.length, measured: measured.length, highUsage: measured.filter(s => usagePercent(s) >= 80).length}, retentionDays: 30});
      }
      const analyze=path.match(/^\/api\/sessions\/([^/]+)\/(analysis|items\/item-\d+)$/);
      if(analyze){
        const id=decodeURIComponent(analyze[1]);
        if(!store.get(id))return send(404,{error:'セッションが見つかりません'});
        const step=url.searchParams.get('step')??'latest',category=url.searchParams.get('category')??'',query=url.searchParams.get('q')??'';
        if(!/^(latest|step-\d+)$/.test(step)||category.length>40||query.length>200)return send(400,{error:'解析条件が不正です'});
        return send(200,await analysis(id,{step,category,query,...(analyze[2].startsWith('items/')?{itemId:analyze[2].slice(6)}:{})}));
      }
      const match = path.match(/^\/api\/sessions\/([^/]+)$/);
      if (match) {
        const days = Number(url.searchParams.get('days') ?? 7);
        if (![1, 7, 30].includes(days)) return send(400, {error: '期間は1日・7日・30日から選んでください'});
        const detail = store.detail(decodeURIComponent(match[1]), days);
        return detail ? send(200, detail) : send(404, {error: 'セッションが見つかりません'});
      }
      return send(404, {error: '見つかりません'});
    } catch { return send(500, {error: '表示できませんでした。再読み込みしてください'}); }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.umask(0o077);
  const args = process.argv.slice(2);
  const managed = args[0] === 'serve';
  if (managed && (args.length !== 3 || args[1] !== '--workspace' || !args[2]?.trim())) {
    throw new Error('Start through xangi with serve --workspace PATH.');
  }
  const token = managed ? process.env.XANGI_EXTENSION_AUTH_TOKEN : undefined;
  if (managed && !token) throw new Error('XANGI_EXTENSION_AUTH_TOKEN is required');
  const position = args.indexOf('--workspace');
  if (position >= 0 && !args[position + 1]) throw new Error('--workspace requires a path');
  const workspace = resolve(position >= 0 ? args[position + 1] : process.cwd());
  const instance = createHash('sha256').update(process.env.XANGI_EXTENSION_INSTANCE_ID || 'standalone').digest('hex').slice(0, 16);
  const path = process.env.XANGI_CONTEXT_DATA_DIR || resolve(workspace, '.xangi-context', instance);
  const store = openStore(resolve(path, 'context.sqlite'));
  const collector = createCollector({baseUrl: hostUrl(), store, token: process.env.XANGI_CONTEXT_HOST_TOKEN});
  const macro=createMacroService({workspace,dataDir:path,baseUrl:hostUrl(),hostToken:process.env.XANGI_CONTEXT_HOST_TOKEN});
  const pricingOrigin=managed?hostUrl({XANGI_EXTENSION_HOST_URL:process.env.XANGI_EXTENSION_HOST_URL}):null;
  const pricingUpdater=managed?createPricingUpdater({
    file:resolve(path,'pricing-overrides.json'),observedModels:()=>macro.pricingModels(),
    research:pricingOrigin?createPricingResearch({origin:pricingOrigin,token:process.env.XANGI_TOKEN}):undefined,
  }):undefined;
  const server = createContextServer({store, collector, token,macro,pricingUpdater,analysis:createAnalysisSource({workspace})});
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    server.close(); server.closeAllConnections();
    await Promise.all([collector.stop(),macro.stop(),pricingUpdater?.stop()]);store.close();
    if (managed) process.stdin.pause();
  };
  server.on('error', () => {console.error('xangi-context could not bind its local port'); process.exitCode = 1; void stop();});
  server.listen(managed ? 0 : Number(process.env.PORT ?? 0), '127.0.0.1', () => {
    collector.start();macro.start();
    const baseUrl = `http://127.0.0.1:${server.address().port}`;
    console.log(managed ? JSON.stringify({schemaVersion: 2, event: 'ready', id: 'xangi-context', workspace, baseUrl}) : `xangi-context: ${baseUrl}`);
  });
  if (managed) {process.stdin.resume(); process.stdin.on('end', () => void stop());}
  for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => void stop());
}
