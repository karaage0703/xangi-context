// Local, synthetic data only. This is not a production host or a deployment command.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openStore} from '../lib/store.mjs';
import {createContextServer} from '../server.mjs';
import {session} from '../test/fixtures.mjs';
import {parseRollout,analyzeRollout} from '../lib/analysis.mjs';
import {rolloutFixture,providerId} from '../test/analysis-fixtures.mjs';
import {openMacroStore} from '../lib/macro-store.mjs';
import {createPricingUpdater} from '../lib/pricing-update.mjs';
import {seedMacro} from '../test/macro-fixtures.mjs';

let clock=Date.now()-3600000;
const store=openStore(':memory:',{now:()=>clock});
const status={state:'live',message:'接続中',lastSuccessAt:new Date().toISOString(),streamConnected:true};
function populate() {
  const missing={...session('missing'),title:'未取得の会話',backend:'other',contextUsage:undefined,tokenUsage:undefined};
  const zero={...session('zero',0),title:'ゼロから始まる会話'};
  const others=Array.from({length:122},(_,i)=>({...session(`extra-${i}`,i*1000),title:`検証用セッション ${i}`,lifecycle:i%2?'closed':'open'}));
  for (const used of [32000,64000,108800]) {
    const main={...session('session-a',used),title:'設計メモと実装方針',modelExecution:{effectiveModel:'sample-model'}};
    main.contextUsage.updatedAt=new Date(clock).toISOString();
    store.ingest([main,missing,zero,...others]);clock+=1200000;
  }
}
populate();
const token='synthetic-extension-token';
const parsed=parseRollout(rolloutFixture(),{providerSessionId:providerId});
const macro=openMacroStore(':memory:');seedMacro(macro);
macro.setStatus({...macro.status(),connectionRegistries:2});
const analysis=async(id,options)=>id==='session-a'?analyzeRollout(parsed,options):{available:false,reason:'このバックエンドでは内訳を取得できません。'};
const pricingDir=mkdtempSync(join(tmpdir(),'context-browser-pricing-'));
const pricingUpdater=createPricingUpdater({
  file:join(pricingDir,'pricing-overrides.json'),
  research:async({day})=>({
    models:[{model:'gpt-6.1-sol',input:4,cached:.2,output:20,source:'https://developers.openai.com/api/docs/pricing'}],
    exchangeRate:{jpyPerUsd:161.25,date:day,source:'https://www.boj.or.jp/statistics/market/forex/fxdaily/'},
  }),
});
const extension=createContextServer({store,collector:{status},token,analysis,macro,pricingUpdater});extension.listen(0,'127.0.0.1');await once(extension,'listening');
const upstream=`http://127.0.0.1:${extension.address().port}`;
const host=createServer(async(req,res)=>{
  if(req.url==='/favicon.ico'){res.writeHead(204);res.end();return;}
  if(req.url==='/fixture/disconnect'){status.state='degraded';status.message='xangiから取得できません。最後に取得した値を表示しています';res.end('ok');return;}
  if(req.url==='/fixture/empty'){store.ingest([]);res.end('ok');return;}
  if(req.url==='/fixture/loading'){status.totalSessions=13100;status.historyComplete=false;status.message='接続中 / 履歴を段階取得中';res.end('ok');return;}
  if(req.url==='/fixture/restore'){populate();status.state='live';status.message='接続中';res.end('ok');return;}
  if(req.url==='/fixture/point'){const main=store.list().find(s=>s.id==='session-a');store.ingest([{...session('session-a',100),title:main.title}]);res.end('ok');return;}
  if(req.url==='/'){res.end('<p>Fixture xangi home</p>');return;}
  const ui=req.url==='/api/extensions/xangi-context/ui';
  const prefix='/api/extensions/xangi-context/service';
  if(!ui&&!req.url.startsWith(prefix+'/')){res.writeHead(404);res.end();return;}
  try {
    const path=ui?'/ui':req.url.slice(prefix.length);
    const headersIn={Authorization:`Bearer ${token}`};
    let bodyIn;
    if(req.method==='POST'){
      headersIn['Content-Type']=req.headers['content-type'];
      const chunks=[];
      for await(const chunk of req)chunks.push(chunk);
      bodyIn=Buffer.concat(chunks);
    }
    const response=await fetch(upstream+path,{method:req.method,headers:headersIn,body:bodyIn});
    let body=await response.text();
    const headers={'Content-Type':response.headers.get('content-type')};
    if(ui){body=body.replace('<head>','<head><base href="./service/">');headers['Content-Security-Policy']="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'";}
    res.writeHead(response.status,headers);res.end(body);
  }catch{res.writeHead(502);res.end();}
});
host.listen(0,'127.0.0.1');await once(host,'listening');
console.log(JSON.stringify({baseUrl:`http://127.0.0.1:${host.address().port}`}));
async function stop(){pricingUpdater.stop();host.closeAllConnections();extension.closeAllConnections();await Promise.all([new Promise(r=>host.close(r)),new Promise(r=>extension.close(r))]);store.close();macro.close();rmSync(pricingDir,{recursive:true,force:true});}
for(const sig of ['SIGTERM','SIGINT'])process.once(sig,()=>void stop());
