import {createHash} from 'node:crypto';

export const CATEGORIES = {
  instructions:'システム・実行指示', skills:'スキル・注入指示候補', user:'ユーザー入力',
  assistant:'アシスタント応答', tool_calls:'ツール引数', tool_results:'ツール出力', summary:'圧縮サマリー',
};
const hash = value => createHash('sha256').update(value).digest('hex').slice(0,24);
const textOf = value => {
  if(typeof value==='string')return value;
  if(Array.isArray(value))return value.map(textOf).filter(Boolean).join('\n');
  if(!value||typeof value!=='object')return '';
  if(typeof value.text==='string')return value.text;
  if(value.type==='input_image'||value.type==='image')return '';
  return '';
};
const instructionCategory = text => /^# AGENTS\.md instructions|<skills_instructions>|<skill>|<INSTRUCTIONS>/m.test(text) ? 'skills' : 'user';
const size = text => ({chars:[...text].length,bytes:Buffer.byteLength(text),estimatedTokens:Math.ceil(Buffer.byteLength(text)/4)});
const number = value => Number.isSafeInteger(value)&&value>=0?value:null;
function callHint(input){
  let candidate=input;
  try{const value=JSON.parse(input);candidate=value.cmd??value.command??value.path??value.file_path??value.code??input;}catch{ /* Plain custom tool input. */ }
  return typeof candidate==='string'?(candidate.split('\n').find(line=>line.trim()&&!line.trim().startsWith('//'))??'').trim().slice(0,100):'';
}

/** Read the recorded surface, never equate the whole log with the live model window. */
export function parseRollout(lines, {providerSessionId,cwd} = {}) {
  let linked=false, turn=0, serial=0, sinceCompaction=false, incompleteCompaction=false, hiddenItems=0, malformed=0;
  let current=[];
  const all=new Map(), calls=new Map(), pinned=new Map(), steps=[], events=[];
  let lastTurnId, latestUsage=null;
  const add=(category,text,label,timestamp,{pin,tool}={})=>{
    if(!text)return;
    if(all.size>=20000)throw new Error('item-limit');
    const item={id:`item-${++serial}`,category,label,tool:tool??null,time:timestamp??null,turn,text,...size(text),digest:hash(text)};
    all.set(item.id,item);
    if(pin){
      const previous=pinned.get(pin);
      if(previous)current=current.filter(id=>id!==previous);
      pinned.set(pin,item.id);
    }
    current.push(item.id);
  };
  function response(item,time){
    if(!item||typeof item!=='object')return;
    if(item.type==='message'){
      const text=textOf(item.content);
      const category=['developer','system'].includes(item.role)?'instructions':item.role==='assistant'?'assistant':instructionCategory(text);
      // Explicit replay of the same pinned instruction is one visible item.
      if([...pinned.values()].some(id=>all.get(id).text===text))return;
      add(category,text,category==='instructions'?'実行指示':category==='skills'?'注入された指示・スキル':item.role==='assistant'?'応答':'ユーザー入力',time);
      for(const block of Array.isArray(item.content)?item.content:[])if(/image|audio/.test(block?.type??''))hiddenItems++;
    }else if(['function_call','custom_tool_call'].includes(item.type)){
      const tool=typeof item.name==='string'?item.name:'不明なツール';
      const input=typeof item.arguments==='string'?item.arguments:textOf(item.input);
      const hint=callHint(input),label=hint?`${tool} / ${hint}`:tool;
      calls.set(item.call_id,{tool,label});
      add('tool_calls',input,label,time,{tool});
    }else if(['function_call_output','custom_tool_call_output'].includes(item.type)){
      const call=calls.get(item.call_id),tool=call?.tool??'不明なツール';
      const blocks=Array.isArray(item.output)?item.output:[item.output];
      for(const block of blocks)if(/image|audio/.test(block?.type??''))hiddenItems++;
      const text=typeof item.output==='string'?item.output:textOf(item.output)||(!Array.isArray(item.output)&&item.output&&!item.output.type?JSON.stringify(item.output):'');
      add('tool_results',text,call?.label??tool,time,{tool});
    }else if(item.type==='reasoning'){
      // Encrypted/private reasoning is not text and has no locally measurable size.
      hiddenItems++;
    }else if(item.type)hiddenItems++;
  }
  function totals(ids){
    const result=Object.fromEntries(Object.keys(CATEGORIES).map(key=>[key,{chars:0,estimatedTokens:0,count:0}]));
    for(const id of ids){const item=all.get(id);const group=result[item.category];group.chars+=item.chars;group.estimatedTokens+=item.estimatedTokens;group.count++;}
    return result;
  }
  function checkpoint(time,usage){
    const groups=totals(current), previous=steps.at(-1);
    const totalChars=Object.values(groups).reduce((n,g)=>n+g.chars,0);
    const key=JSON.stringify([usage,current]);
    if(previous?.key===key)return;
    const delta=Object.fromEntries(Object.keys(groups).map(k=>[k,groups[k].chars-(previous?.categories[k].chars??0)]));
    steps.push({id:`step-${steps.length+1}`,time:time??null,turn,usage,categories:groups,totalChars,delta,ids:[...current],key,sinceCompaction,incompleteCompaction});
    // Keep a bounded set of recent checkpoints without duplicating item text.
    if(steps.length>200)steps.shift();
  }
  let stepSerial=0;
  for(const line of lines){
    let event;
    try{event=typeof line==='string'?JSON.parse(line):line;}catch{malformed++;continue;}
    if(!event||typeof event!=='object')continue;
    const p=event.payload??{},time=event.timestamp;
    if(event.type==='session_meta'){
      if((p.id??p.session_id)!==providerSessionId||(cwd&&p.cwd!==cwd))throw new Error('session-mismatch');
      linked=true;
      add('instructions',textOf(p.base_instructions)||textOf(p.instructions),'ベース指示',time,{pin:'base'});
      continue;
    }
    if(!linked)continue;
    if(event.type==='turn_context'){
      if(p.turn_id!==lastTurnId){turn++;lastTurnId=p.turn_id;}
      if(p.developer_instructions)add('instructions',textOf(p.developer_instructions),'実行指示',time,{pin:'developer'});
      if(p.user_instructions)add('skills',textOf(p.user_instructions),'注入指示',time,{pin:'user-instructions'});
      continue;
    }
    if(event.type==='response_item')response(p,time);
    else if(event.type==='compacted'){
      const before=totals(current),beforeChars=Object.values(before).reduce((n,g)=>n+g.chars,0);
      current=[...pinned.values()];sinceCompaction=true;
      const exact=Array.isArray(p.replacement_history);
      if(exact){for(const item of p.replacement_history)response(item,time);}
      else {incompleteCompaction=true;add('summary',textOf(p.message),'圧縮サマリー',time);}
      const afterChars=Object.values(totals(current)).reduce((n,g)=>n+g.chars,0);
      events.push({type:'compaction',time,beforeChars,afterChars,retainedHistoryKnown:exact});
      checkpoint(time,null);steps.at(-1).id=`step-${++stepSerial}`;
    }else if(event.type==='event_msg'&&p.type==='token_count'){
      const usage=p.info?.last_token_usage;
      if(usage){latestUsage={inputTokens:number(usage.input_tokens),outputTokens:number(usage.output_tokens),cachedInputTokens:number(usage.cached_input_tokens),totalTokens:number(usage.total_tokens)};const before=steps.at(-1);checkpoint(time,latestUsage);if(steps.at(-1)!==before)steps.at(-1).id=`step-${++stepSerial}`;}
    }
  }
  if(!linked)throw new Error('session-mismatch');
  const before=steps.at(-1);checkpoint(null,latestUsage);if(steps.at(-1)!==before)steps.at(-1).id=`step-${++stepSerial}`;
  return {all,steps,events:events.slice(-50),sinceCompaction,incompleteCompaction,hiddenItems,malformed};
}

export function analyzeRollout(parsed,{step='latest',category='',query='',itemId}={}){
  const selected=step==='latest'?parsed.steps.at(-1):parsed.steps.find(s=>s.id===step);
  if(!selected)throw new Error('step-not-found');
  const items=selected.ids.map(id=>parsed.all.get(id));
  if(itemId){
    const item=items.find(i=>i.id===itemId);
    if(!item)throw new Error('item-not-found');
    return {id:item.id,label:item.label,text:item.text.slice(0,32000),chars:item.chars,truncated:item.text.length>32000};
  }
  const totalChars=selected.totalChars;
  const categories=Object.entries(CATEGORIES).map(([key,label])=>({key,label,...selected.categories[key],share:totalChars?selected.categories[key].chars/totalChars:0}));
  const sorted=[...items].sort((a,b)=>b.chars-a.chars);
  const duplicates=new Map();
  for(const item of items)if(item.chars>=400){const group=duplicates.get(item.digest)??[];group.push(item);duplicates.set(item.digest,group);}
  const repeated=[...duplicates.values()].filter(g=>g.length>1).sort((a,b)=>(b.length-1)*b[0].chars-(a.length-1)*a[0].chars);
  const recommendations=[];
  function suggest(key,title,action,evidence,chars,itemIds){recommendations.push({key,title,action,evidence,chars,itemIds});}
  if(repeated.length){const group=repeated[0];const chars=(group.length-1)*group[0].chars;suggest('duplicates','同じ内容の再注入を見直す','同じ本文を再掲せず、変更箇所・前回との差分だけを渡す。',`${group.length}件で同一本文。重複分 ${chars.toLocaleString('ja-JP')}文字。`,chars,group.map(i=>i.id));}
  for(const [key,title,action] of [
    ['tool_results','大きいツール出力を絞る','検索は対象ファイルと行数を指定し、長いログは必要な箇所だけ返す。全文を繰り返し読み込まない。'],
    ['tool_calls','大きいツール引数の再送を見直す','必要な変更単位・対象範囲を指定し、同じコードや差分の全文を繰り返し渡す呼び出しを減らす。実行に必要な引数は残す。'],
    ['skills','常時注入する指示を短くする','共通の短いルールと、必要な時だけ開く詳しい手順に分ける。重複したスキル説明をまとめる。'],
    ['instructions','実行指示の常時コストを見直す','繰り返す説明を統合し、詳細な例や長い参照資料は必要な時だけ読み込む。'],
    ['assistant','長い応答の再入力を減らす','回答を要点・差分中心に指定し、途中経過の長い再掲を減らす。'],
    ['user','入力する資料を絞る','資料全体ではなく、今回必要な節・関数・変更点だけを渡す。'],
  ]){
    const group=categories.find(c=>c.key===key),largest=sorted.find(i=>i.category===key);
    if(largest&&group.chars>=2000&&(group.share>=.2||largest.chars>=8000))suggest(key,title,action,`${group.label}が記録テキストの${(group.share*100).toFixed(1)}%。最大項目 ${largest.chars.toLocaleString('ja-JP')}文字。`,largest.chars,[largest.id]);
  }
  if(!recommendations.length)suggest('small','目立つ肥大化は記録内にない','別の時点を選び、急増した分類や項目を確認する。未観測のツール定義なども別途調べる。','取得できたテキスト内では、大きい項目・長い重複を検出しませんでした。',0,[]);
  const tools=new Map();
  for(const item of items)if(item.tool){const entry=tools.get(item.tool)??{name:item.tool,calls:0,outputChars:0,argumentChars:0};if(item.category==='tool_results')entry.outputChars+=item.chars;else{entry.calls++;entry.argumentChars+=item.chars;}tools.set(item.tool,entry);}
  const filtered=sorted.filter(i=>(!category||i.category===category)&&(!query||`${i.label}\n${i.text}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())));
  return {
    available:true,source:'Codexローカル実行記録',scope:selected.sinceCompaction?'最後の圧縮以降の記録':'セッションの実行記録',
    precision:'文字数は記録されたテキストの実測。参考tokensはUTF-8バイト÷4の概算。送信時のコンテキスト内訳・課金量とは一致しません。',
    unknown:['ツール定義の全体','記録されない内部指示','画像・暗号化された推論'],
    incompleteCompaction:selected.incompleteCompaction,hiddenItems:parsed.hiddenItems,malformedLines:parsed.malformed,
    selectedStep:selected.id,totalChars,categories,recommendations:recommendations.slice(0,6),
    steps:parsed.steps.map(({ids,key,...s})=>s),events:parsed.events,
    tools:[...tools.values()].sort((a,b)=>b.outputChars-a.outputChars).slice(0,30),
    items:filtered.slice(0,200).map(({text,digest,...item})=>({...item,share:totalChars?item.chars/totalChars:0,preview:text.slice(0,240)})),
    matchedItems:filtered.length,totalItems:items.length,limit:200,
  };
}
