'use strict';
const $ = id => document.getElementById(id);
const fmt = value => value === null || value === undefined ? '未取得' : new Intl.NumberFormat('ja-JP').format(value);
const time = value => value ? new Date(value).toLocaleString('ja-JP', {month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '未取得';
const percent = s => s.usedTokens === null || !s.contextWindow ? null : s.usedTokens / s.contextWindow * 100;
const pct = s => percent(s) === null ? '未取得' : `${percent(s).toFixed(1)}%`;
const hostMatch = location.pathname.match(/^\/api\/extensions\/xangi-context\/(?:ui|service(?:\/|$))/);
const apiBase = hostMatch ? '/api/extensions/xangi-context/service' : '';
let sessions = [], selected = null, detailRequest = 0, loading = false, detailAbort, listLimit = 100;
let chartPoints = [], chartWidth = 0;
let macroSessionIds=null;
window.openContextSessions=ids=>{macroSessionIds=ids?new Set(ids):null;if(ids){$('search').value='';$('backend').value='';$('lifecycle').value='';selected=null;detailRequest++;detailAbort?.abort();$('detail').hidden=true;$('empty-detail').hidden=false;}$('macro-session-filter').hidden=!ids;$('macro-session-filter').querySelector('span').textContent=ids?`全体集計から絞り込み: ${ids.length}セッション`:'';$('macro-view').hidden=true;$('session-view').hidden=false;$('view-macro').setAttribute('aria-pressed','false');$('view-sessions').setAttribute('aria-pressed','true');document.body.classList.remove('reading');renderList();void refresh();};
window.openContextSession=id=>{window.openContextSessions([id]);void selectSession(id,true);};
$('macro-session-clear').addEventListener('click',()=>window.openContextSessions(null));
const node = (tag, className, text) => {const e=document.createElement(tag); if(className)e.className=className; if(text!==undefined)e.textContent=text; return e;};
const media = matchMedia('(prefers-color-scheme: dark)');
function preference() {try {const value=localStorage.getItem('xangi-theme');return ['light','dark'].includes(value)?value:'system';} catch {return 'system';}}
function theme(value) {$('theme').value=value;document.documentElement.dataset.theme=value==='system'?(media.matches?'dark':'light'):value;}
theme(preference());
$('theme').addEventListener('change', () => {try {localStorage.setItem('xangi-theme',$('theme').value);} catch {}theme($('theme').value);});
media.addEventListener('change',()=>theme($('theme').value));
window.addEventListener('storage',event=>{if(event.key==='xangi-theme'||event.key===null)theme(preference());});
$('home').hidden=!hostMatch;

async function api(path, signal) {
  const response = await fetch(apiBase+path, {signal: AbortSignal.any([signal ?? new AbortController().signal, AbortSignal.timeout(10000)]), cache:'no-store'});
  if (!response.ok) throw new Error('読み込めませんでした。接続を確認して再読み込みしてください。');
  return response.json();
}
function showError(message) {$('error').hidden=!message;$('error').textContent=message;}
function renderList() {
  const focusedId=document.activeElement?.closest('.session')?.dataset.id;
  const query=$('search').value.trim().toLocaleLowerCase();
  const visible=sessions.filter(s=>(!macroSessionIds||macroSessionIds.has(s.id))&&(!$('backend').value||s.backend===$('backend').value)&&(!$('lifecycle').value||s.lifecycle===$('lifecycle').value)&&(!query||[s.title,s.model,s.backend].join(' ').toLocaleLowerCase().includes(query)));
  if($('sort').value==='usage')visible.sort((a,b)=>(percent(b)??-1)-(percent(a)??-1));
  $('list-count').textContent=`${visible.length} / ${sessions.length}件（${Math.min(listLimit,visible.length)}件表示）`;
  $('more').hidden=visible.length<=listLimit;
  const fragment=document.createDocumentFragment();
  for(const s of visible.slice(0,listLimit)) {
    const button=node('button','session');button.type='button';button.dataset.id=s.id;
    if(s.id===selected)button.setAttribute('aria-current','true');
    button.append(node('span','session-title',s.title));
    const bottom=node('span','row-bottom');bottom.append(node('span','',`${s.backend} / ${s.lifecycle==='closed'?'完了':'作業中'}`),node('strong','',pct(s)));button.append(bottom);
    button.addEventListener('click',()=>{void selectSession(s.id,true);});fragment.append(button);
  }
  if(!visible.length)fragment.append(node('p','empty',sessions.length?'条件に合うセッションがありません。':'セッションはまだありません。接続状態を確認してください。'));
  $('sessions').replaceChildren(fragment);
  if(focusedId)[...$('sessions').querySelectorAll('.session')].find(e=>e.dataset.id===focusedId)?.focus({preventScroll:true});
}

function svgNode(name, attrs, text) {
  const e=document.createElementNS('http://www.w3.org/2000/svg',name);
  for(const [k,v] of Object.entries(attrs))e.setAttribute(k,String(v));
  if(text!==undefined)e.textContent=text;return e;
}
function renderChart(points) {
  chartPoints=points;
  $('chart').replaceChildren();
  const valid=points.filter(p=>percent(p)!==null);
  if(valid.length<2){$('chart').append(node('p','muted',valid.length?'まだ観測が1件です。次に使用量が更新されると推移を表示します。':'この期間の使用量は未取得です。'));return;}
  const width=Math.max(280,Math.min(900,$('chart').clientWidth||640));
  const svg=svgNode('svg',{viewBox:`0 0 ${width} 220`,role:'img','aria-label':'コンテキスト使用率の推移。数値は下の表で確認できます。'});
  const max=Math.max(100,...valid.map(percent)),from=Date.parse(points[0].observedAt),to=Date.parse(points.at(-1).observedAt);
  const x=p=>48+(Date.parse(p.observedAt)-from)/(to-from||1)*(width-60);
  const y=p=>180-percent(p)/max*150;
  for(const n of [0,50,100]) {const yy=180-n/max*150;svg.append(svgNode('line',{x1:48,y1:yy,x2:width-12,y2:yy,class:'chart-grid'}),svgNode('text',{x:0,y:yy+4,class:'chart-label'},`${n}%`));}
  // Missing observations break the line; do not interpolate across unknown values.
  let segment=[];
  const flush=()=>{if(segment.length)svg.append(svgNode('polyline',{points:segment.join(' '),class:'chart-line'}));segment=[];};
  for(const p of points) {
    if(percent(p)===null){flush();continue;}
    segment.push(`${x(p)},${y(p)}`);
    const dot=svgNode('circle',{cx:x(p),cy:y(p),r:3,class:'chart-point'});dot.append(svgNode('title',{},`${time(p.observedAt)} ${pct(p)}`));svg.append(dot);
  }
  flush();svg.append(svgNode('text',{x:48,y:212,class:'chart-label'},time(points[0].observedAt)),svgNode('text',{x:width-12,y:212,'text-anchor':'end',class:'chart-label'},time(points.at(-1).observedAt)));
  $('chart').append(svg);
}

async function selectSession(id, focus = false) {
  const changed=selected!==id;
  selected=id;
  const sequence=++detailRequest;
  detailAbort?.abort();detailAbort=new AbortController();
  renderList();
  $('empty-detail').hidden=true;$('detail').hidden=false;$('detail').setAttribute('aria-busy','true');
  if(focus)document.body.classList.add('reading');
  if(changed){
    $('title').textContent=sessions.find(s=>s.id===id)?.title??'セッション';
    $('session-meta').textContent='読み込んでいます';
    for(const field of ['occupancy','input','cached','output'])$(field).textContent='—';
    $('meter').hidden=true;$('chat').hidden=true;
    $('context-numbers').textContent='';$('context-source').textContent='';$('trend-note').textContent='';
    renderChart([]);$('observations').replaceChildren();
    window.loadContextAnalysis?.(id);
  }
  try {
    const detail=await api(`/api/sessions/${encodeURIComponent(id)}?days=${$('days').value}`,detailAbort.signal);
    if(sequence!==detailRequest)return;
    const s=detail.session;
    $('title').textContent=s.title;
    $('session-meta').textContent=[s.backend,s.model,s.platform,s.lifecycle==='closed'?'完了':'作業中'].filter(Boolean).join(' / ');
    $('occupancy').textContent=pct(s);
    $('meter').hidden=percent(s)===null;$('meter').value=Math.min(100,percent(s)??0);
    $('context-numbers').textContent=s.usedTokens===null?'このバックエンドから使用量を取得できていません。':`${fmt(s.usedTokens)} / ${fmt(s.contextWindow)} tokens`;
    $('context-source').textContent=s.source?`取得元：${s.source} / 報告時刻：${time(s.contextUpdatedAt)}`:'';
    $('input').textContent=fmt(s.inputTokens);$('cached').textContent=fmt(s.cachedInputTokens);$('output').textContent=fmt(s.outputTokens);
    $('chat').hidden=!hostMatch;if(hostMatch)$('chat').href=`/chat/${encodeURIComponent(s.id)}`;
    $('trend-note').textContent=`使用量が変わった時点の観測値です。最大30日保存。表示 ${detail.points.length} / ${detail.total}件${detail.total>detail.limit?'（最新500件）':''}。過去の各リクエストを再現するものではありません。`;
    renderChart(detail.points);
    const fragment=document.createDocumentFragment();
    for(const p of [...detail.points].reverse()) {const row=node('tr');for(const value of [time(p.observedAt),fmt(p.usedTokens),fmt(p.contextWindow),pct(p)])row.append(node('td','',value));fragment.append(row);}
    $('observations').replaceChildren(fragment);
    if(focus&&document.body.classList.contains('reading')){$('title').tabIndex=-1;$('title').focus({preventScroll:true});}
    if(!changed&&focus)window.loadContextAnalysis?.(id);
  } catch(error) {if(sequence===detailRequest&&error.name!=='AbortError')showError(error.message);}
  finally {if(sequence===detailRequest)$('detail').removeAttribute('aria-busy');}
}
async function refresh() {
  if(loading)return;loading=true;$('refresh').disabled=true;
  try {
    const body=await api('/api/overview');sessions=body.sessions;
    const status=body.status;
    $('connection').dataset.state=status.state;
    $('connection').textContent=`${status.message}${status.lastSuccessAt?` / 最終取得 ${time(status.lastSuccessAt)}`:''}`;
    $('count').textContent=Number.isSafeInteger(status.totalSessions)&&body.summary.sessions<status.totalSessions?`${fmt(body.summary.sessions)} / ${fmt(status.totalSessions)}`:fmt(body.summary.sessions);$('measured').textContent=fmt(body.summary.measured);$('high').textContent=fmt(body.summary.highUsage);
    const old=$('backend').value;
    $('backend').replaceChildren(new Option('すべて',''),...[...new Set(sessions.map(s=>s.backend))].sort().map(b=>new Option(b,b)));
    if([...$('backend').options].some(o=>o.value===old))$('backend').value=old;
    showError('');renderList();
    if(selected&&sessions.some(s=>s.id===selected))await selectSession(selected);
    else if(selected){selected=null;detailRequest++;detailAbort?.abort();$('detail').hidden=true;$('empty-detail').hidden=false;document.body.classList.remove('reading');}
  } catch(error) {showError(error.message);}
  finally {loading=false;$('refresh').disabled=false;}
}
for(const id of ['backend','lifecycle','sort'])$(id).addEventListener('change',()=>{listLimit=100;renderList();});
$('search').addEventListener('input',()=>{listLimit=100;renderList();});
$('more').addEventListener('click',()=>{listLimit+=100;renderList();});
$('days').addEventListener('change',()=>{if(selected)void selectSession(selected);});
$('refresh').addEventListener('click',()=>{if(!$('session-view').hidden)void refresh();});
$('back').addEventListener('click',()=>{document.body.classList.remove('reading');document.querySelector('.session[aria-current="true"]')?.focus();});
new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width&&width!==chartWidth){chartWidth=width;renderChart(chartPoints);}}).observe($('chart'));
if(!$('session-view').hidden)void refresh();
setInterval(()=>{if(!document.hidden&&!$('session-view').hidden)void refresh();},15000);
