(() => {
  let sessionId=null, sequence=0, pending, timer, itemSequence=0;
  const names={instructions:'システム・実行指示',skills:'スキル・注入指示候補',user:'ユーザー入力',assistant:'アシスタント応答',tool_calls:'ツール引数',tool_results:'ツール出力',summary:'圧縮サマリー'};
  const n=value=>fmt(value);
  const delta=value=>`${value>0?'+':''}${n(value)}`;
  const stepsValue=()=>$('analysis-step').value||'latest';
  function path(item){return `/api/sessions/${encodeURIComponent(sessionId)}/${item}?step=${encodeURIComponent(stepsValue())}`;}
  async function openItem(id){
    const request=++itemSequence,step=stepsValue();
    $('item-title').textContent='項目の内容';$('item-size').textContent='';$('item-body').textContent='読み込んでいます';
    if(!$('item-dialog').open)$('item-dialog').showModal();
    const target=sessionId;
    try{
      const data=await api(path(`items/${id}`));
      if(target!==sessionId||request!==itemSequence||step!==stepsValue())return;
      $('item-title').textContent=data.label??'項目の内容';
      $('item-size').textContent=data.chars!==undefined?`${n(data.chars)}文字${data.truncated?' / 先頭32,000文字を表示':''}`:'';
      $('item-body').textContent=data.text??data.reason??'取得できません';
    }catch(error){$('item-body').textContent=error.message;}
  }
  function filterCategory(category){$('analysis-category').value=category;void load();}
  function render(data){
    $('analysis-content').hidden=!data.available;
    if(!data.available){$('analysis-status').textContent=data.reason;return;}
    $('analysis-status').textContent=`${data.source}${data.recordedAt?` / 記録更新 ${time(data.recordedAt)}`:''}`;
    $('analysis-total').textContent=`記録テキスト ${n(data.totalChars)}文字`;
    $('analysis-scope').textContent=`${data.scope} / ${data.totalItems}項目。${data.steps.find(s=>s.id===data.selectedStep)?.usage?.inputTokens!==null&&data.steps.find(s=>s.id===data.selectedStep)?.usage?.inputTokens!==undefined?`プロバイダー報告入力 ${n(data.steps.find(s=>s.id===data.selectedStep).usage.inputTokens)} tokens。`:''}`;
    $('precision').textContent=data.precision;
    $('unknown').textContent=`未観測：${data.unknown.join('、')}。これらを0とは扱いません。`;
    $('compaction-warning').textContent=[data.incompleteCompaction?'圧縮後の置換履歴が残っていない区間があります。保持された全コンテキストを再現できないため、記録から見える範囲だけを表示しています。':'',data.malformedLines?`読み取れなかった行 ${data.malformedLines}件。編集中の末尾などが含まれる場合があります。`:''].filter(Boolean).join(' ');
    const requestedStep=stepsValue();
    $('analysis-step').replaceChildren(new Option('最新','latest'),...[...data.steps].reverse().map(s=>new Option(`${s.id} / ${s.time?time(s.time):'最新の記録'}`,s.id)));
    $('analysis-step').value=[...$('analysis-step').options].some(o=>o.value===requestedStep)?requestedStep:'latest';
    const selectedCategory=$('analysis-category').value;
    $('analysis-category').replaceChildren(new Option('すべて',''),...data.categories.map(c=>new Option(c.label,c.key)));
    $('analysis-category').value=selectedCategory;
    const bar=document.createDocumentFragment(),categories=document.createDocumentFragment();
    for(const c of data.categories){
      if(c.chars){const segment=node('span',`category-${c.key}`);segment.style.width=`${c.share*100}%`;segment.title=`${c.label} ${(c.share*100).toFixed(1)}%`;bar.append(segment);}
      if(!c.chars&&selectedCategory!==c.key)continue;
      const button=node('button',`category-choice category-${c.key}`);button.type='button';button.setAttribute('aria-pressed',String(selectedCategory===c.key));
      button.append(node('span','',c.label),node('strong','',`${n(c.chars)}文字 / ${(c.share*100).toFixed(1)}%`),node('span','muted',`参考 約${n(c.estimatedTokens)} tokens / ${c.count}項目`));
      button.addEventListener('click',()=>filterCategory(c.key));categories.append(button);
    }
    $('composition').replaceChildren(bar);$('categories').replaceChildren(categories);
    const suggestions=document.createDocumentFragment();
    for(const suggestion of data.recommendations){
      const li=node('li');li.append(node('strong','',suggestion.title),node('p','',suggestion.action),node('p','muted',suggestion.evidence));
      if(suggestion.itemIds.length){const button=node('button','evidence','根拠の項目を見る');button.type='button';button.addEventListener('click',()=>void openItem(suggestion.itemIds[0]));li.append(button);}
      suggestions.append(li);
    }
    $('recommendations').replaceChildren(suggestions);
    $('item-count').textContent=`上位${data.items.length} / 該当${data.matchedItems}項目`;
    const items=document.createDocumentFragment();
    for(const item of data.items){
      const button=node('button','analysis-item');button.type='button';
      const heading=node('span','item-heading');heading.append(node('strong','',item.label),node('span','',`${n(item.chars)}文字 / ${(item.share*100).toFixed(1)}%`));
      button.append(heading,node('span','muted',`${names[item.category]} / turn ${item.turn} / 参考 約${n(item.estimatedTokens)} tokens`),node('span','item-preview',item.preview));
      button.addEventListener('click',()=>void openItem(item.id));items.append(button);
    }
    if(!data.items.length)items.append(node('p','muted','条件に合う項目はありません。'));
    $('analysis-items').replaceChildren(items);
    const tools=document.createDocumentFragment();
    for(const tool of data.tools){const row=node('tr');for(const value of [tool.name,n(tool.calls),n(tool.outputChars),n(tool.argumentChars)])row.append(node('td','',value));tools.append(row);}
    $('analysis-tools').replaceChildren(tools);
    const steps=document.createDocumentFragment();
    for(const step of [...data.steps].reverse()){
      const row=node('tr'),first=node('td'),button=node('button','step-button',`${step.id} / ${step.time?time(step.time):'最新'}`);
      button.type='button';button.addEventListener('click',()=>{$('analysis-step').value=step.id;void load();});first.append(button);row.append(first);
      const increase=Object.entries(step.delta).sort((a,b)=>b[1]-a[1])[0];
      for(const value of [n(step.totalChars),delta(Object.values(step.delta).reduce((sum,x)=>sum+x,0)),increase&&increase[1]>0?`${names[increase[0]]} ${delta(increase[1])}`:'—'])row.append(node('td','',value));steps.append(row);
    }
    $('analysis-steps').replaceChildren(steps);
    $('analysis-events').replaceChildren(...data.events.map(event=>node('li','',`${time(event.time)} 圧縮 / ${n(event.beforeChars)} → ${n(event.afterChars)}文字${event.retainedHistoryKnown?'':'（置換履歴の全体は不明）'}`)));
  }
  async function load(){
    if(!sessionId)return;
    const call=++sequence;pending?.abort();pending=new AbortController();
    $('analysis').setAttribute('aria-busy','true');$('analysis-refresh').disabled=true;$('analysis-status').textContent='ローカル実行記録を解析しています';
    try{
      const url=path('analysis')+`&category=${encodeURIComponent($('analysis-category').value)}&q=${encodeURIComponent($('analysis-search').value)}`;
      const data=await api(url,pending.signal);if(call===sequence)render(data);
    }catch(error){if(call===sequence&&error.name!=='AbortError'){$('analysis-status').textContent=error.message;$('analysis-content').hidden=true;}}
    finally{if(call===sequence){$('analysis').removeAttribute('aria-busy');$('analysis-refresh').disabled=false;}}
  }
  window.loadContextAnalysis=id=>{
    if(id!==sessionId){
      sessionId=id;$('analysis-content').hidden=true;$('analysis-step').replaceChildren(new Option('最新','latest'));
      $('analysis-category').replaceChildren(new Option('すべて',''));$('analysis-search').value='';$('item-dialog').close();
    }
    return load();
  };
  $('analysis-refresh').addEventListener('click',()=>void load());
  $('analysis-step').addEventListener('change',()=>void load());
  $('analysis-category').addEventListener('change',()=>void load());
  $('analysis-search').addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(()=>void load(),250);});
  $('item-close').addEventListener('click',()=>$('item-dialog').close());
  $('item-dialog').addEventListener('close',()=>{itemSequence++;});
})();
