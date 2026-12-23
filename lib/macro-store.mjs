import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {dayOf} from './macro-events.mjs';
import {COMPOSITION} from './composition.mjs';
import {summarizeCosts} from './pricing.mjs';
import {channelBreakdown,channelChartRows,usageBreakdown,usageChartRows,optimizationInsights} from './optimization.mjs';
import {skillBreakdown,skillChartRows} from './skill-costs.mjs';
import {previousRange,compareUsage,rankSessions} from './usage-review.mjs';

export function openMacroStore(path){
  if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
  const db=new DatabaseSync(path);if(path!==':memory:')chmodSync(path,0o600);
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS macro_sessions(provider TEXT PRIMARY KEY,session_id TEXT,workspace TEXT,agent TEXT,platform TEXT,signature TEXT,status TEXT,backend TEXT,agent_name TEXT,channel TEXT,channel_name TEXT,source TEXT,title TEXT);
    CREATE TABLE IF NOT EXISTS macro_usage(provider TEXT,day TEXT,model TEXT,input INTEGER,output INTEGER,cached INTEGER,cache_input INTEGER,cache_known INTEGER,requests INTEGER,PRIMARY KEY(provider,day,model));
    CREATE TABLE IF NOT EXISTS macro_activity(provider TEXT,day TEXT,model TEXT,kind TEXT,name TEXT,calls INTEGER,chars INTEGER,tokens INTEGER,known INTEGER,PRIMARY KEY(provider,day,model,kind,name));
    CREATE INDEX IF NOT EXISTS macro_usage_day ON macro_usage(day,model);
    CREATE INDEX IF NOT EXISTS macro_activity_day ON macro_activity(day,kind,name);
    CREATE TABLE IF NOT EXISTS macro_meta(key TEXT PRIMARY KEY,value TEXT);`);
  const columns=new Set(db.prepare('PRAGMA table_info(macro_sessions)').all().map(c=>c.name));
  if(!['backend','agent_name','channel','channel_name','source','title'].every(c=>columns.has(c))){db.close();throw new Error('Unsupported aggregate DB schema; use a new data directory to rebuild.');}
  db.exec('CREATE TABLE IF NOT EXISTS macro_initial(provider TEXT PRIMARY KEY,day TEXT,model TEXT,input INTEGER,capacity INTEGER,instructions INTEGER,definitions INTEGER,skills INTEGER,user INTEGER)');
  const initialColumns=new Set(db.prepare('PRAGMA table_info(macro_initial)').all().map(c=>c.name));
  const details=['toolsGuide','multiAgent','environment','permissions','otherRules','xangiSystem','conversation','suggestions'];
  const metrics=['base','xangi','agents','instructions','skills','user',...details];
  for(const column of [...metrics,'definitions']){
    if(!initialColumns.has(column))db.exec(`ALTER TABLE macro_initial ADD COLUMN ${column} INTEGER`);
  }
  db.exec('CREATE TABLE IF NOT EXISTS macro_composition(provider TEXT,day TEXT,model TEXT,category TEXT,chars INTEGER,tokens INTEGER,samples INTEGER,PRIMARY KEY(provider,day,model,category)); CREATE INDEX IF NOT EXISTS macro_composition_day ON macro_composition(day,model)');
  db.exec('CREATE INDEX IF NOT EXISTS macro_sessions_session ON macro_sessions(session_id,source)');
  const fields=['day','model','input','capacity','definitions',...metrics];
  const initialInsert=db.prepare(`INSERT INTO macro_initial(provider,${fields.join(',')}) VALUES(?,${fields.map(()=>'?').join(',')})`);
  // Keep all averages on the same set while older sessions are reindexed.
  const averages=metrics.map(key=>`AVG(c.${key}) FILTER (WHERE c.toolsGuide IS NOT NULL) AS ${key}`).join(',');
  const usageInsert=db.prepare('INSERT INTO macro_usage VALUES(?,?,?,?,?,?,?,?,?)');
  const activityInsert=db.prepare('INSERT INTO macro_activity VALUES(?,?,?,?,?,?,?,?,?)');
  const putSession=(entry,status,signature)=>db.prepare('INSERT INTO macro_sessions(provider,session_id,workspace,agent,platform,signature,status,backend,agent_name,channel,channel_name,source,title) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(provider) DO UPDATE SET session_id=excluded.session_id,workspace=excluded.workspace,agent=excluded.agent,platform=excluded.platform,signature=excluded.signature,status=excluded.status,backend=excluded.backend,agent_name=excluded.agent_name,channel=excluded.channel,channel_name=excluded.channel_name,source=excluded.source,title=excluded.title').run(entry.provider,entry.sessionId,entry.workspace,entry.agent,entry.platform,signature,status,entry.backend??'codex',entry.agentName??entry.agent,entry.channel??'',entry.channelName??'',entry.source??'codex',entry.title??'');
  function where(alias,filters,from,to){
    const terms=[`${alias}.day>=?`,`${alias}.day<=?`],args=[from,to];
    for(const [key,column] of [['model',`${alias}.model`],['workspace','s.workspace'],['agent','s.agent'],['channel','s.channel'],['backend','s.backend']])if(filters[key]){terms.push(`${column}=?`);args.push(filters[key]);}
    if(filters.skill){terms.push(`EXISTS(SELECT 1 FROM macro_activity f JOIN macro_sessions fs ON fs.provider=f.provider WHERE fs.session_id=s.session_id AND f.day>=? AND f.day<=? AND f.kind IN ('skill','skill-context') AND f.name=?)`);args.push(from,to,filters.skill);}
    if(filters.tool){terms.push(`EXISTS(SELECT 1 FROM macro_activity f JOIN macro_sessions fs ON fs.provider=f.provider WHERE fs.session_id=s.session_id AND f.day>=? AND f.day<=? AND f.kind IN ('tool','tool-output') AND f.name=?)`);args.push(from,to,filters.tool);}
    return {sql:terms.join(' AND '),args};
  }
  return {
    signature(provider){return db.prepare('SELECT signature FROM macro_sessions WHERE provider=? AND status=\'indexed\'').get(provider)?.signature;},
    pricingModels(){
      return db.prepare(`SELECT u.model FROM macro_usage u JOIN macro_sessions s USING(provider)
        WHERE s.backend IN ('codex','codex-cli','claude-code')
        AND (u.model GLOB 'gpt-*' OR u.model GLOB 'claude-*')
        GROUP BY u.model ORDER BY MAX(u.day) DESC, SUM(u.requests) DESC, u.model`).all().map(r=>r.model);
    },
    providers(){return db.prepare('SELECT provider FROM macro_sessions').all().map(r=>r.provider);},
    registrations(){return db.prepare('SELECT provider,session_id AS sessionId,source FROM macro_sessions').all();},
    hasUsage(provider){return !!db.prepare('SELECT 1 FROM macro_usage WHERE provider=? LIMIT 1').get(provider);},
    rememberNames(kind,fresh){
      const key=`names:${kind}`,old=db.prepare('SELECT value FROM macro_meta WHERE key=?').get(key),names=new Map(old?JSON.parse(old.value):[]);
      for(const [id,label] of fresh)names.set(id,label);
      db.prepare('INSERT INTO macro_meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify([...names]));
      return names;
    },
    touch(entry,signature){
      if(entry.source==='file'){
        db.prepare('UPDATE macro_sessions SET workspace=?,agent=?,agent_name=?,channel=?,channel_name=?,title=? WHERE session_id=?').run(entry.workspace,entry.agent,entry.agentName??entry.agent,entry.channel??'',entry.channelName??'',entry.title??'',entry.sessionId);
        db.prepare("UPDATE macro_sessions SET signature=?,status='indexed' WHERE provider=?").run(signature,entry.provider);
      }else putSession(entry,'indexed',signature);
    },
    replaceTranscript(entry,signature,result){
      db.exec('BEGIN IMMEDIATE');
      try{
        const children=db.prepare("SELECT provider FROM macro_sessions WHERE session_id=? AND source='transcript'").all(entry.sessionId);
        for(const {provider} of children)for(const table of ['macro_usage','macro_activity','macro_composition','macro_initial','macro_sessions'])db.prepare(`DELETE FROM ${table} WHERE provider=?`).run(provider);
        putSession(entry,'indexed',signature);
        db.prepare('UPDATE macro_sessions SET title=? WHERE session_id=?').run(entry.title??'',entry.sessionId);
        for(const backend of new Set(result.usage.map(r=>r.backend))){
          const provider=`turn:${JSON.stringify([entry.sessionId,backend])}`;putSession({...entry,provider,backend,source:'transcript'},'indexed',signature);
          for(const r of result.usage.filter(r=>r.backend===backend))usageInsert.run(provider,r.day,r.model,r.input,r.output,r.cached,r.cacheInput,r.cacheKnown,r.requests);
        }
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
    },
    status(){const row=db.prepare("SELECT value FROM macro_meta WHERE key='status'").get();return row?JSON.parse(row.value):{phase:'pending',scanned:0,total:0,indexed:0};},
    setStatus(status){db.prepare("INSERT INTO macro_meta VALUES('status',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(status));},
    replace(entry,signature,result){
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('DELETE FROM macro_usage WHERE provider=?').run(entry.provider);db.prepare('DELETE FROM macro_activity WHERE provider=?').run(entry.provider);db.prepare('DELETE FROM macro_composition WHERE provider=?').run(entry.provider);
        db.prepare('DELETE FROM macro_initial WHERE provider=?').run(entry.provider);
        const first=result.initial;
        if(first)initialInsert.run(entry.provider,...fields.map(key=>first[key]??null));
        putSession(entry,'indexed',signature);
        for(const r of result.usage)usageInsert.run(entry.provider,r.day,r.model,r.input,r.output,r.cached,r.cacheInput,r.cacheKnown,r.requests);
        for(const r of result.activity)activityInsert.run(entry.provider,r.day,r.model,r.kind,r.name,r.calls,r.chars,r.estimatedTokens,r.known);
        for(const r of result.composition??[])db.prepare('INSERT INTO macro_composition VALUES(?,?,?,?,?,?,?)').run(entry.provider,r.day,r.model,r.category,r.chars,r.tokens,r.samples);
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
    },
    mark(entry,status){putSession(entry,status,'');},
    forget(provider){db.exec('BEGIN IMMEDIATE');try{for(const table of ['macro_usage','macro_activity','macro_composition','macro_initial','macro_sessions'])db.prepare(`DELETE FROM ${table} WHERE provider=?`).run(provider);db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}},
    overview(filters={},now=Date.now()){
      db.exec('BEGIN');try{
      const today=dayOf(now),period=String(filters.period??'7');
      const start=period==='all'?(db.prepare('SELECT MIN(day) AS day FROM macro_usage').get().day??today):dayOf(now-(Number(period)-1)*86400000);
      const from=filters.day||start,to=filters.endDay||filters.day||today;
      const u=where('u',filters,from,to),a=where('a',filters,from,to),c=where('c',filters,from,to);
      const totals=db.prepare(`SELECT COALESCE(SUM(u.input),0) AS input,COALESCE(SUM(u.output),0) AS output,COALESCE(SUM(u.cached),0) AS cached,COALESCE(SUM(u.cache_input),0) AS cacheInput,COALESCE(SUM(u.cache_known),0) AS cacheKnown,COALESCE(SUM(u.requests),0) AS requests,COUNT(DISTINCT s.session_id) AS sessions FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql}`).get(...u.args);
      const rank=(column,label=column,limit=50)=>db.prepare(`SELECT ${column} AS name,MAX(${label}) AS label,SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.requests) AS requests,COUNT(DISTINCT s.session_id) AS sessions FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql} GROUP BY ${column} ORDER BY SUM(u.input+u.output) DESC ${limit?'LIMIT 50':''}`).all(...u.args);
      const daily=db.prepare(`SELECT u.day,SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.requests) AS requests FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql} GROUP BY u.day ORDER BY u.day`).all(...u.args);
      const tools=db.prepare(`SELECT a.name,SUM(CASE WHEN a.kind='tool' THEN a.calls ELSE 0 END) AS calls,SUM(CASE WHEN a.kind='tool-output' THEN a.chars ELSE 0 END) AS outputChars,COUNT(DISTINCT a.provider) AS sessions FROM macro_activity a JOIN macro_sessions s ON s.provider=a.provider WHERE ${a.sql} AND a.kind IN ('tool','tool-output') GROUP BY a.name ORDER BY outputChars DESC,calls DESC LIMIT 20`).all(...a.args);
      const skillCounts=db.prepare(`SELECT a.name,SUM(CASE WHEN a.kind='skill' THEN a.calls ELSE 0 END) AS loads,SUM(CASE WHEN a.kind='skill' THEN a.chars ELSE 0 END) AS injectedChars,SUM(CASE WHEN a.kind='skill' THEN a.known ELSE 0 END) AS measuredLoads,SUM(CASE WHEN a.kind='skill-context' THEN a.tokens ELSE 0 END) AS contextTokens,SUM(CASE WHEN a.kind='skill-context' THEN a.calls ELSE 0 END) AS observedRequests,COUNT(DISTINCT s.session_id) AS sessions FROM macro_activity a JOIN macro_sessions s ON s.provider=a.provider WHERE ${a.sql} AND a.kind IN ('skill','skill-context') GROUP BY a.name ORDER BY contextTokens DESC,loads DESC`).all(...a.args);
      const skillParts=db.prepare(`SELECT a.name,a.kind,a.model,s.backend,SUM(a.tokens) AS estimatedTokens,SUM(a.known) AS measured FROM macro_activity a JOIN macro_sessions s ON s.provider=a.provider WHERE ${a.sql} AND a.kind IN ('skill','skill-context') GROUP BY a.name,a.kind,a.model,s.backend`).all(...a.args);
      const skillUsage=db.prepare(`SELECT used.name AS skill,u.day,u.model,s.backend,SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.cached) AS cached,SUM(u.cache_input) AS cacheInput,SUM(u.cache_known) AS cacheKnown,SUM(u.requests) AS requests FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider JOIN (SELECT DISTINCT a.name,s.session_id FROM macro_activity a JOIN macro_sessions s ON s.provider=a.provider WHERE ${a.sql} AND a.kind IN ('skill','skill-context')) used ON used.session_id=s.session_id WHERE ${u.sql} GROUP BY used.name,u.day,u.model,s.backend`).all(...a.args,...u.args);
      const skills=skillBreakdown(skillCounts,skillParts,skillUsage);
      const commands=db.prepare(`SELECT a.name,SUM(a.calls) AS calls,COUNT(DISTINCT a.provider) AS sessions FROM macro_activity a JOIN macro_sessions s ON s.provider=a.provider WHERE ${a.sql} AND a.kind='command' GROUP BY a.name ORDER BY calls DESC LIMIT 20`).all(...a.args);
      const ids=db.prepare(`SELECT DISTINCT s.session_id AS id FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql}`).all(...u.args).map(r=>r.id);
      const costRows=db.prepare(`SELECT u.day,u.model,s.backend,s.channel,MAX(s.channel_name) AS channelName,s.agent,MAX(s.agent_name) AS agentName,s.workspace,SUM(u.cache_known) AS cacheKnown,SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.cached) AS cached,SUM(u.cache_input) AS cacheInput,SUM(u.requests) AS requests FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql} GROUP BY u.day,u.model,s.backend,s.channel,s.agent,s.workspace`).all(...u.args);
      const usageRows=scope=>db.prepare(`SELECT s.session_id AS id,u.day,u.model,s.backend,s.channel,s.channel_name AS channelName,s.agent,s.agent_name AS agentName,u.input,u.output,u.cached,u.cache_input AS cacheInput,u.cache_known AS cacheKnown,u.requests FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${scope.sql}`).all(...scope.args);
      const selectedRows=usageRows(u);
      const rankingMetadata=db.prepare(`SELECT s.session_id AS id,MAX(s.title) AS title,MAX(s.agent_name) AS agent,MAX(s.channel_name) AS channel,MAX(u.day) AS lastUsed FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql} GROUP BY s.session_id`).all(...u.args);
      const sessionRanking=rankSessions(selectedRows,rankingMetadata).slice(0,50);
      const previous=previousRange(from,to);
      const comparison=period==='all'&&!filters.day?{available:false,reason:'全期間には比較する前期間がありません。日数または日付を選んでください。'}:compareUsage(selectedRows,usageRows(where('u',filters,previous.from,previous.to)),previous);
      const usageCoverage=db.prepare(`SELECT COUNT(DISTINCT s.session_id) AS registered,COUNT(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM macro_sessions observed JOIN macro_usage u ON u.provider=observed.provider WHERE observed.session_id=s.session_id) THEN s.session_id END) AS withUsage FROM macro_sessions s WHERE s.source='file'`).get();
      usageCoverage.withoutUsage=usageCoverage.registered-usageCoverage.withUsage;
      const channelCounts=rank('s.channel','s.channel_name',null);
      const channels=channelBreakdown(costRows).map(row=>({...row,sessions:channelCounts.find(r=>r.name===row.name)?.sessions??0}));
      const dimensions={};for(const [key,label] of [['agent','agentName'],['workspace','workspace']]){const counts=new Map(rank(`s.${key}`,key==='agent'?'s.agent_name':'s.workspace',null).map(r=>[r.name,r.sessions]));dimensions[key]=usageBreakdown(costRows,key,label).map(r=>({...r,sessions:counts.get(r.name)??0}));}
      const optimization=optimizationInsights(channels);
      const registered=db.prepare("SELECT backend,COUNT(DISTINCT session_id) AS registered FROM macro_sessions WHERE source='file' GROUP BY backend").all();
      const measured=rank('s.backend','s.backend',null);
      const backends=[...new Set([...registered.map(r=>r.backend),...measured.map(r=>r.name)])].map(backend=>{
        const r=registered.find(r=>r.backend===backend),m=measured.find(r=>r.name===backend);
        return {name:backend,registered:r?.registered??0,...(m??{input:null,output:null,requests:0,sessions:0})};
      });
      const modelSessions=filters.model?db.prepare(`SELECT s.session_id AS id,MAX(s.title) AS title,MAX(s.agent_name) AS agent,MAX(s.channel_name) AS channel,MAX(s.workspace) AS workspace,SUM(u.input) AS input,SUM(u.output) AS output,SUM(u.requests) AS requests,MAX(u.day) AS lastUsed FROM macro_usage u JOIN macro_sessions s ON s.provider=u.provider WHERE ${u.sql} GROUP BY s.session_id ORDER BY SUM(u.input+u.output) DESC LIMIT 50`).all(...u.args):[];
      const parts=db.prepare(`SELECT c.category,SUM(c.chars) AS chars,SUM(c.tokens) AS tokens,SUM(c.samples) AS samples,COUNT(DISTINCT s.session_id) AS sessions FROM macro_composition c JOIN macro_sessions s ON s.provider=c.provider WHERE ${c.sql} GROUP BY c.category`).all(...c.args);
      const composition={categories:Object.entries(COMPOSITION).map(([category,label])=>({category,label,...(parts.find(p=>p.category===category)??{chars:0,tokens:0,samples:0,sessions:0})})),sessions:parts[0]?.sessions??0,samples:parts[0]?.samples??0};
      const initial=db.prepare(`SELECT s.agent,MAX(s.agent_name) AS agentName,s.workspace,c.model,c.capacity,
        COUNT(*) AS samples,AVG(c.input) AS input,COUNT(c.toolsGuide) AS classified,
        ${averages},
        COUNT(*) FILTER (WHERE c.toolsGuide IS NOT NULL AND c.definitions>0) AS definitionSamples,
        AVG(c.definitions) FILTER (WHERE c.toolsGuide IS NOT NULL AND c.definitions>0) AS measuredDefinitions,
        CASE WHEN COUNT(c.toolsGuide)=COUNT(*) FILTER (WHERE c.toolsGuide IS NOT NULL AND c.definitions>0)
          THEN AVG(c.definitions) FILTER (WHERE c.toolsGuide IS NOT NULL) END AS definitions
        FROM macro_initial c JOIN macro_sessions s USING(provider) WHERE ${c.sql}
        GROUP BY s.agent,s.workspace,c.model,c.capacity ORDER BY input DESC,s.agent,c.model`).all(...c.args);
      return {initial,comparison,sessionRanking,usageCoverage,agentCharts:{tokens:usageChartRows(dimensions.agent,'tokens',12,'エージェント'),cost:usageChartRows(dimensions.agent,'cost',12,'エージェント')},workspaceCharts:{tokens:usageChartRows(dimensions.workspace,'tokens',12,'ワークスペース'),cost:usageChartRows(dimensions.workspace,'cost',12,'ワークスペース')},skillCharts:Object.fromEntries(['cost','tokens','related-cost'].map(metric=>[metric,skillChartRows(skills,metric)])),optimization,channelCharts:{tokens:channelChartRows(channels,'tokens'),cost:channelChartRows(channels,'cost')},channelBreakdown:channels,status:this.status(),timeZone:'Asia/Tokyo',from,to,filters,totals:{...totals,total:totals.input+totals.output,cacheRate:totals.cacheInput?totals.cached/totals.cacheInput:null},daily,modelSessions,composition,models:rank('u.model','u.model',null),workspaces:dimensions.workspace,agents:dimensions.agent,channels,backends,tools,skills,commands,sessionIds:ids,cost:summarizeCosts(costRows)};
      }finally{db.exec('ROLLBACK');}
    },
    close(){db.close();},
  };
}
