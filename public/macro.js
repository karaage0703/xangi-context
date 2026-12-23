(() => {
  const filters={period:'7',day:'',endDay:'',model:'',workspace:'',agent:'',tool:'',skill:'',channel:'',backend:''};
  let current,sequence=0,pending;
  const modelColors=new Map();
  const modelPalette=[
    '#3478bc','#c76428','#3b885b','#9856a5','#b84063','#9b801e',
    '#28898c','#6658c3','#9c523d','#698b31','#c05d95','#5b7187',
  ];
  function modelColor(name){
    if(!modelColors.has(name)){
      const index=modelColors.size;
      // Spread additional hues around the color wheel without repeating the palette.
      const color=modelPalette[index]??`hsl(${(index*137.508)%360} 57% 48%)`;
      modelColors.set(name,color);
    }
    return modelColors.get(name);
  }
  let pricingReviewId,pricingPoll;
  const compact=value=>new Intl.NumberFormat('ja-JP',{notation:'compact',maximumFractionDigits:1}).format(value??0);
  const yenFormatter=new Intl.NumberFormat('ja-JP',{style:'currency',currency:'JPY',maximumFractionDigits:2});
  const money=value=>{
    const rate=current?.cost?.exchangeRate;
    if(!rate)return '未算出';
    const yen=value*rate.jpyPerUsd;
    return yen>0&&yen<.01?`<${yenFormatter.format(.01)}`:yenFormatter.format(yen);
  };
  const costLabel=row=>!row||(!row.pricedRequests&&row.unknownRequests)?'未算出':`${money(row.usd)}${row.unknownRequests?'＋未算出分':''}`;
  const outputCost=row=>!row?'未取得':!row.pricedTokens&&row.unknownTokens?'未算出':`${row.cachedInputUsd===row.inputUsd?money(row.inputUsd):`${money(row.cachedInputUsd)}〜${money(row.inputUsd)}`}${row.unknownTokens?'＋未算出分':''}`;
  const preciseCost=row=>row?costLabel(row):'未取得';
  const modelsCost=(cost,input=false)=>!cost?'未取得':cost.models.map(m=>`${m.name}: ${input?outputCost({...m,pricedTokens:m.tokens-m.unknownTokens}):costLabel(m)}`).join('\n');
  function costBars(id,rows,{unit='cost',limit=12,sort=true,label='チャンネル'}={}){
    const number=value=>unit==='tokens'?`${compact(value)} tokens`:money(value);
    const ordered=rows.filter(r=>r.amount>0);if(sort)ordered.sort((a,b)=>b.amount-a.amount);const positive=ordered.slice(0,limit);
    if(!positive.length){$(id).replaceChildren(node('p','muted',unit==='tokens'?'この範囲の使用量記録は未取得です。':'この範囲の算出済みコストは0、または単価・記録が未取得です。数値は表で確認できます。'));return;}
    const max=Math.max(...positive.map(r=>r.amount)),models=new Set(),width=640,height=positive.length*34+10;
    const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':unit==='tokens'?`${label}別token量。色は記録時点のモデル。数値は対応する表で確認できます。`:'算出済み参考コスト。色は記録時点のモデル。数値と未取得は対応する表で確認できます。'});
    positive.forEach((row,index)=>{
      const y=6+index*34;svg.append(svgNode('text',{x:0,y:y+16,class:'chart-label'},(row.label||row.name).slice(0,29)));
      let x=200;
      for(const model of row.models??[]){if(!model.amount)continue;models.add(model.name);const size=model.amount/max*335,bar=svgNode('rect',{x,y,width:size,height:22,fill:modelColor(model.name)});bar.append(svgNode('title',{},`${row.label||row.name} / ${model.name} ${number(model.amount)}`));svg.append(bar);x+=size;}
      svg.append(svgNode('text',{x:635,y:y+16,'text-anchor':'end',class:'chart-label'},number(row.amount)));
    });
    const legend=node('ul','cost-chart-legend');for(const name of models){const item=node('li'),swatch=node('span','composition-swatch');swatch.style.background=modelColor(name);item.append(swatch,document.createTextNode(name));legend.append(item);}
    const mobile=node('ul','cost-mobile-bars');for(const row of positive){const item=node('li'),label=node('div','cost-bar-label'),bar=node('div','cost-bar-track');label.append(node('span','',row.label||row.name),node('strong','',number(row.amount)));for(const m of row.models??[])if(m.amount){const segment=node('span');segment.style.width=`${m.amount/max*100}%`;segment.style.background=modelColor(m.name);bar.append(segment);}item.append(label,bar);mobile.append(item);}
    $(id).replaceChildren(svg,mobile,legend);
  }
  function costs(data){
    const c=data.cost;if(!c)return;
    const exchange=c.exchangeRate;
    $('cost-exchange').replaceChildren();
    if(exchange){
      const source=node('a','','日本銀行の中心相場');
      source.href=exchange.source;source.target='_blank';source.rel='noopener noreferrer';
      $('cost-exchange').replaceChildren(document.createTextNode(`1 USD = ${exchange.jpyPerUsd}円（${exchange.date}、`),source,document.createTextNode('）'));
    }
    $('macro-cost').textContent=!data.totals.requests&&data.status.phase!=='ready'?'—':costLabel(c);
    $('macro-local').textContent=data.status.phase==='indexing'&&(data.status.local?.indexed??0)<(data.status.local?.total??0)?'集計中':`${compact(c.localInput+c.localOutput)} tokens / ${fmt(c.localReports)}報告`;
    $('cost-coverage').textContent=`算出済み ${fmt(c.pricedRequests)} / ${fmt(data.totals.requests)}報告${c.unknownRequests?`・単価不明 ${fmt(c.unknownRequests)}報告を除外`:''}。キャッシュ未報告の入力 ${fmt(c.unknownCacheInput)} tokensは通常入力として換算。`;
    const gaps=c.models.filter(row=>row.unknownRequests>0);
    $('pricing-gaps').hidden=!gaps.length;
    $('pricing-gaps').textContent=gaps.length
      ?'単価未登録（集計範囲内） '+gaps.map(row=>row.name+'（'+fmt(row.unknownRequests)+'報告）').join('、')
      :'';
    $('cost-source').replaceChildren(document.createTextNode(`単価表更新 ${c.checkedAt} / `));for(const source of c.sources??[{name:'OpenAI公式料金表',url:c.source}]){const link=node('a','',source.name);link.href=source.url;link.target='_blank';link.rel='noopener noreferrer';$('cost-source').append(link,document.createTextNode(' '));}
    table('cost-rates',c.rates.map(r=>({...r,name:r.model==='local-llm'?'ローカルLLM（指定値）':r.model})),[r=>money(r.input),r=>money(r.cached),r=>money(r.output)]);
  }
  function modelChart(data){
    const unit=$('model-metric').value;
    const values=unit==='tokens'
      ?data.models.map(r=>({name:r.name,amount:r.input+r.output}))
      :(data.cost?.models??[]).map(r=>({name:r.name,amount:r.usd}));
    costBars('model-cost-chart',values.map(row=>({...row,models:[row]})),{unit,label:'モデル'});
  }
  function showMacro(){$('macro-view').hidden=false;$('session-view').hidden=true;$('view-macro').setAttribute('aria-pressed','true');$('view-sessions').setAttribute('aria-pressed','false');void load();}
  function choose(key,value){filters[key]=filters[key]===value?'':value;if(key==='day')setDay(filters.day);void load().then(()=>{if(key==='model'&&filters.model){$('model-detail').focus({preventScroll:true});$('model-detail').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start'});}});}
  function table(id,rows,columns,key){
    const fragment=document.createDocumentFragment();
    for(const row of rows){
      const tr=node('tr'),first=node('td');
      if(key&&row.selectable!==false){const button=node('button','rank-button',row.label||row.name);button.type='button';button.addEventListener('click',()=>choose(key,row.name));first.append(button);}
      else first.textContent=row.label||row.name;
      tr.append(first);
      for(const column of columns){const td=node('td','',column(row));tr.append(td);}
      fragment.append(tr);
    }
    if(!rows.length){const tr=node('tr'),td=node('td','muted','この範囲の取得済み記録はありません');td.colSpan=columns.length+1;tr.append(td);fragment.append(tr);}
    $(id).replaceChildren(fragment);
  }
  function chart(data){
    if(!data.daily.length){$('macro-chart').replaceChildren(node('p','muted','この範囲で取得できた使用量記録はまだありません。'));$('macro-days').replaceChildren();return;}
    const width=Math.max(280,Math.min(1200,$('macro-chart').clientWidth||700)),height=200;
    const byDay=new Map(data.daily.map(d=>[d.day,d]));
    const from=new Date(`${data.from}T00:00:00Z`),end=new Date(`${data.to}T00:00:00Z`);
    const days=[];
    for(let t=Math.max(from.getTime(),end.getTime()-89*86400000);t<=end.getTime();t+=86400000){const day=new Date(t).toISOString().slice(0,10);days.push(byDay.get(day)??{day,input:0,output:0,requests:0});}
    const isCost=$('macro-metric').value==='cost',costDays=new Map((data.cost?.daily??[]).map(d=>[d.day,d]));
    const value=d=>isCost?(costDays.get(d.day)?.usd??0):d.input+d.output;
    const max=Math.max(isCost ? 0.0001 : 1,...days.map(value)),space=width-80,bar=space/Math.max(days.length,1);
    $('macro-legend').hidden=isCost;
    const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':isCost?'日別の参考コスト（算出済み分・円）':'日別の入力・出力token使用量。日付別の数値は下の表で確認できます。'});
    for(const ratio of [0,.5,1]){const y=166-ratio*136;svg.append(svgNode('line',{x1:66,y1:y,x2:width-8,y2:y,class:'chart-grid'}),svgNode('text',{x:0,y:y+4,class:'chart-label'},isCost?money(max*ratio):compact(max*ratio)));}
    days.forEach((d,i)=>{
      const x=66+i*bar+bar*.1,w=Math.max(.5,bar*.8),inputHeight=(isCost?value(d):d.input)/max*136,outputHeight=isCost?0:d.output/max*136;
      const group=svgNode('g',{});group.append(svgNode('title',{},isCost?`${d.day} ${costLabel(costDays.get(d.day))}`:`${d.day} 入力 ${fmt(d.input)} / 出力 ${fmt(d.output)} tokens`));
      group.append(svgNode('rect',{x,y:166-inputHeight,width:w,height:inputHeight,class:'macro-input-bar'}),svgNode('rect',{x,y:166-inputHeight-outputHeight,width:w,height:outputHeight,class:'macro-output-bar'}));svg.append(group);
    });
    if(days.length){svg.append(svgNode('text',{x:66,y:192,class:'chart-label'},days[0].day.slice(5)),svgNode('text',{x:width-8,y:192,'text-anchor':'end',class:'chart-label'},days.at(-1).day.slice(5)));}
    $('macro-chart').replaceChildren(svg);
    const fragment=document.createDocumentFragment();
    for(const day of [...data.daily].reverse()){
      const row=node('tr'),td=node('td'),button=node('button','rank-button',day.day);button.type='button';button.addEventListener('click',()=>choose('day',day.day));td.append(button);row.append(td);
      for(const value of [fmt(day.input),fmt(day.output),fmt(day.requests),costLabel(costDays.get(day.day))])row.append(node('td','',value));fragment.append(row);
    }
    $('macro-days').replaceChildren(fragment);
  }
  function initialDetails(r,id,open){
    const details=node('details','initial-details');
    details.dataset.id=id;
    details.open=open;
    const summary=node('summary','','Codex・xangi の内訳とツール定義');
    const grid=node('div','initial-grid');
    for(const [heading,entries] of [
      ['Codex追加指示',[
        ['toolsGuide','利用可能なツールの案内'],['multiAgent','エージェントの役割・連携'],
        ['environment','作業環境'],['permissions','実行権限'],['otherRules','その他の指示']]],
      ['xangi追加分',[
        ['xangiSystem','システム指示'],['conversation','会話情報・履歴など'],['suggestions','返信候補の生成指示']]],
    ]){
      const group=node('div'),list=node('dl');
      for(const [key,label] of entries){
        list.append(node('dt','',label),node('dd','',r[key]==null?'未集計':'約'+fmt(Math.round(r[key]))));
      }
      group.append(node('strong','',heading),list);
      grid.append(group);
    }
    const coverage=r.definitionSamples
      ? '記録のある '+fmt(r.definitionSamples)+' / '+fmt(r.classified)+' 件の平均は約'+fmt(Math.round(r.measuredDefinitions))+' tokens。'
      : '記録がなく、使用量は不明です。';
    details.append(summary,grid,
      node('p','muted','ツール定義は、ツール名や引数の仕様が dynamic_tools に残った分です。'+coverage+'ツールの案内文は Codex追加指示に含めます。'),
      node('p','muted','単位は推定 tokens。AGENTS.md は環境情報を除き、スキルは初回の一覧や指示を数えます。識別できない xangi の付加情報はユーザー本文に含まれます。'));
    return details;
  }
  function initialContext(rows=[]){
    const target=$('initial-context');
    const expanded=new Set([...target.querySelectorAll('details[open]')].map(el=>el.dataset.id));
    const focused=target.contains(document.activeElement)?document.activeElement.closest('details')?.dataset.id:null;
    target.replaceChildren();
    if(!rows.length){
      target.append(node('p','muted','選択範囲に初回入力の記録がありません。'));
      return;
    }
    for(const r of rows){
      const item=node('div','initial-row'),identity=node('div'),usage=node('div');
      identity.append(node('strong','',r.agentName||r.agent||'不明'),
        node('div','muted',`${r.workspace} / ${r.model} · ${fmt(r.samples)}件`));
      const ratio=r.capacity?r.input/r.capacity:null;
      usage.append(node('strong','',`${fmt(Math.round(r.input))} tokens`),
        node('span','',ratio===null?' ／ 容量不明':` / ${fmt(r.capacity)} （${(100*ratio).toFixed(1)}%）`));
      if(ratio!==null){
        const meter=node('progress');
        meter.max=r.capacity;meter.value=r.input;
        meter.setAttribute('aria-label',`${r.agentName||r.agent} のウィンドウ使用率`);
        usage.append(meter);
      }
      const parts=node('div','initial-parts');
      if(r.classified<r.samples)identity.append(node('div','muted',`内訳を集計済みの記録 ${fmt(r.classified)}件 / ${fmt(r.samples)}件`));
      const categories=[['base','モデル基本指示'],['agents','AGENTS.md'],['skills','スキル'],['xangi','xangi追加分'],
        ['user','ユーザー本文'],['instructions','Codex追加指示'],['definitions','ツール定義']];
      const total=categories.reduce((sum,[key])=>sum+(r[key]||0),0);
      const bar=node('div','initial-bar');
      bar.setAttribute('aria-hidden','true');
      if(total)parts.append(bar);
      for(const [key,label] of categories){
        const color='var(--cat-'+key+',var(--accent))';
        if(r[key]){
          const segment=node('span');
          segment.style.flexGrow=r[key];segment.style.background=color;
          bar.append(segment);
        }
        const part=node('span','',label+' ');
        if(r[key]){
          const swatch=node('span','composition-swatch');
          swatch.style.background=color;part.prepend(swatch);
        }
        const missing=!r.classified?'未集計':key==='definitions'?(r.definitionSamples?'一部のみ計測':'未計測'):'記録なし';
        part.append(node('b','',r[key]?`約${fmt(Math.round(r[key]))} （${(100*r[key]/total).toFixed(1)}%）`:missing));
        parts.append(part);
      }
      const id=JSON.stringify([r.agent,r.workspace,r.model,r.capacity]);
      const details=initialDetails(r,id,expanded.has(id));
      item.append(identity,usage,parts,details);
      target.append(item);
      if(focused===id)details.querySelector('summary').focus({preventScroll:true});
    }
  }
  function composition(data){
    const fragment=document.createDocumentFragment(),rows=data.composition?.categories??[],total=rows.reduce((n,r)=>n+r.tokens,0);
    if(!total){$('macro-composition').replaceChildren(node('p','muted','構成の取得はCodex記録が対象です。この範囲の構成記録は未取得です。'));return;}
    const svg=svgNode('svg',{viewBox:'0 0 160 160',role:'img','aria-label':'システム指示・会話・ツールの記録内構成比。下の凡例に割合を表示。'}),radius=56,ring=2*Math.PI*radius;
    let offset=0;
    for(const r of rows)if(r.tokens){const arc=svgNode('circle',{cx:80,cy:80,r:radius,fill:'none',stroke:`var(--cat-${r.category},var(--accent))`,'stroke-width':24,'stroke-dasharray':`${r.tokens/total*ring} ${ring}`,'stroke-dashoffset':-offset,transform:'rotate(-90 80 80)'});arc.append(svgNode('title',{},`${r.label} ${(r.tokens/total*100).toFixed(1)}%`));svg.append(arc);offset+=r.tokens/total*ring;}
    svg.append(svgNode('text',{x:80,y:84,'text-anchor':'middle',class:'chart-label'},'保持量の割合'));fragment.append(svg);
    const list=node('ul','composition-legend');for(const r of rows){const item=node('li'),swatch=node('span','composition-swatch');swatch.style.background=`var(--cat-${r.category},var(--accent))`;item.append(swatch,document.createTextNode(`${r.label}：${r.tokens?`${(r.tokens/total*100).toFixed(1)}% / 約${fmt(r.tokens)} tokens`:'記録なし'}`));list.append(item);}fragment.append(list);$('macro-composition').replaceChildren(fragment);
  }
  function modelDetail(data){
    $('model-detail').hidden=!filters.model;if(!filters.model)return;
    $('model-detail-title').textContent=`${filters.model} の利用先`;
    $('model-detail-note').textContent=`${fmt(data.totals.sessions)}セッション / ${fmt(data.totals.total)} tokens。記録時点のモデルです。現在の設定は変更しません。上位50件。`;
    const fragment=document.createDocumentFragment();for(const r of data.modelSessions??[]){const tr=node('tr'),td=node('td'),button=node('button','rank-button',r.title||'無題のセッション');button.type='button';button.addEventListener('click',()=>window.openContextSession(r.id));td.append(button);tr.append(td);for(const value of [r.agent||'名称未取得',r.channel||'経路未取得',fmt(r.input+r.output),r.lastUsed])tr.append(node('td','',value));fragment.append(tr);}if(!fragment.childNodes.length){const tr=node('tr'),td=node('td','muted','対象の使用量記録はありません');td.colSpan=5;tr.append(td);fragment.append(tr);}$('model-sessions').replaceChildren(fragment);
  }
  function reviewView(data){
    const coverage=data.usageCoverage;
    $('usage-coverage').textContent=coverage?`登録 ${fmt(coverage.registered)}会話 / 日時付きusageあり ${fmt(coverage.withUsage)}会話 / usage記録なし ${fmt(coverage.withoutUsage)}会話`:'取得範囲は未取得です。';
    const c=data.comparison,available=c?.available;
    $('comparison-note').textContent=available?`${data.from}〜${data.to} と ${c.from}〜${c.to}（各${c.days}日・JST）。同じ絞り込み条件で比較。当日分は途中の値です。記録なしは未使用と断定せず、差は未算出。参考額（円）差は両期間の単価が判明した場合のみ表示します。`:c?.reason||'比較を取得できません。';
    const value=n=>n===null||n===undefined?'記録なし':fmt(n);
    const signed=(n,format)=>n===null||n===undefined?'未算出':`${n>0?'+':n<0?'−':''}${format(Math.abs(n))}`;
    const delta=(n,rate,format)=>`${signed(n,format)}${rate===null||rate===undefined?'':`（${signed(rate*100,n=>n.toFixed(1))}%）`}`;
    const totals=available?[
      {name:'入出力tokens',left:value(c.current.total),right:value(c.previous.total),diff:delta(c.delta.tokens,c.delta.tokensRate,fmt)},
      {name:'参考額（円）',left:c.current.requests?preciseCost(c.current.cost):'記録なし',right:c.previous.requests?preciseCost(c.previous.cost):'記録なし',diff:delta(c.delta.usd,c.delta.usdRate,money)},
    ]:[];
    table('comparison-totals',totals,[r=>r.left,r=>r.right,r=>r.diff]);
    const rows=[...(c?.changes?.[$('comparison-dimension').value]??[])].sort((a,b)=>a.delta.tokens===null?(b.delta.tokens===null?(b.current.total??b.previous.total??0)-(a.current.total??a.previous.total??0):1):b.delta.tokens===null?-1:b.delta.tokens-a.delta.tokens);
    table('comparison-changes',rows.slice(0,20),[r=>value(r.current.total),r=>value(r.previous.total),r=>signed(r.delta.tokens,fmt),r=>signed(r.delta.usd,money)]);
    $('session-ranking-note').textContent=`${data.from}〜${data.to}（JST）の選択条件で入出力tokensが多い上位50会話。取得済み${fmt(data.totals.sessions)}会話中。行から会話の詳細を開けます。会話の全期間累計ではありません。`;
    const fragment=document.createDocumentFragment();
    for(const r of data.sessionRanking??[]){
      const tr=node('tr'),td=node('td'),button=node('button','rank-button',r.title||'無題のセッション');button.type='button';button.addEventListener('click',()=>window.openContextSession(r.id));td.append(button);tr.append(td);
      for(const v of [fmt(r.total),preciseCost(r.cost),r.agent||'名称未取得',r.channel||'経路未取得',r.lastUsed])tr.append(node('td','',v));fragment.append(tr);
    }
    if(!fragment.childNodes.length){const tr=node('tr'),td=node('td','muted','この範囲の使用量記録はありません');td.colSpan=6;tr.append(td);fragment.append(tr);}
    $('session-ranking').replaceChildren(fragment);
  }
  function channelView(data){
    const metric=$('channel-metric').value,rows=[...(data.channelBreakdown??[])].sort((a,b)=>metric==='cost'?b.cost.usd-a.cost.usd:b.total-a.total);
    costBars('channel-chart',data.channelCharts?.[metric]??[],{unit:metric,limit:13,sort:false});
    table('macro-channels',rows,[r=>preciseCost(r.cost),r=>fmt(r.total),r=>r.cacheRate===null?'未取得':`${(r.cacheRate*100).toFixed(1)}%（入力の${((r.cacheCoverage??0)*100).toFixed(0)}%に報告あり）`,r=>r.models.map(m=>`${m.name}: ${preciseCost(m.cost)}`).join('\n')],'channel');
    $('channel-coverage').textContent=`図は選択指標の上位12チャンネルと残り合計。表は全${fmt(rows.length)}件。参考コストは報告されたcache割引込み、単価不明${fmt(data.cost?.unknownRequests??0)}報告は未算出。行→モデル→用途の会話へ進めます。`;
  }
  function dimensionView(data){
    for(const [key,collection,label] of [['agent','agents','エージェント'],['workspace','workspaces','ワークスペース']]){
      const metric=$(`${key}-metric`).value,rows=[...(data[collection]??[])].sort((a,b)=>metric==='cost'?b.cost.usd-a.cost.usd:b.total-a.total);
      costBars(`${key}-chart`,data[`${key}Charts`]?.[metric]??[],{unit:metric,limit:13,sort:false,label});
      table(`macro-${collection}`,rows,[r=>preciseCost(r.cost),r=>fmt(r.total),r=>fmt(r.sessions),r=>r.models.map(m=>`${m.name}: ${preciseCost(m.cost)}`).join('\n')],key);
      $(`${key}-coverage`).textContent=`図は上位12件と残り合計、表は全${fmt(rows.length)}件。実際のモデル・usage・報告cacheから換算。単価不明${fmt(rows.reduce((n,r)=>n+r.cost.unknownRequests,0))}報告は未算出。行で絞ると同じ条件の内訳を確認できます。`;
    }
    const metric=$('skill-metric').value,skills=[...(data.skills??[])].sort((a,b)=>metric==='tokens'?b.contextTokens-a.contextTokens:metric==='related-cost'?(b.relatedUsage?.cost.usd??0)-(a.relatedUsage?.cost.usd??0):(b.contextCost?.inputUsd??0)-(a.contextCost?.inputUsd??0));
    costBars('skill-chart',data.skillCharts?.[metric]??[],{unit:metric==='tokens'?'tokens':'cost',limit:13,sort:false,label:'スキル'});
    table('macro-skills',skills,[r=>outputCost(r.contextCost),r=>r.observedRequests?fmt(r.contextTokens):'未取得',r=>preciseCost(r.relatedUsage?.cost),r=>fmt(r.loads),r=>r.measuredLoads?`${fmt(r.injectedChars)}（${r.measuredLoads}/${r.loads}件）`:'未取得',r=>outputCost(r.injectionCost),r=>modelsCost(r.contextCost,true)],'skill');
    $('skill-coverage').textContent=`表は全${fmt(skills.length)}スキル。本文保持量の取得${fmt(skills.filter(r=>r.contextCost).length)}件、未取得${fmt(skills.filter(r=>!r.contextCost).length)}件。図は上位12件と残り合計。${metric==='related-cost'?'利用会話全体のcache込み参考費用です。同じ会話を複数スキルに含むため重複します。スキル固有費用ではなく、合計を全体費用へ足せません。':metric==='cost'?'図は本文の保持量に通常入力単価を当てた目安。表の範囲は全量cache単価〜通常単価で、実cache配賦や実請求額ではありません。':'本文を後続の報告時点で数えた保持量の推定です。読込候補しか分からない分を0負荷とは判断しません。'}`;
  }
  function optimizationView(data){
    const open=new Map([...$('optimization-list').querySelectorAll('details[data-id]')].map(element=>[element.dataset.id,element.open]));
    const rows=(data.optimization?.recommendations??[]),fragment=document.createDocumentFragment();
    for(const [index,r] of rows.entries()){
      const detail=node('details','optimization-card');detail.dataset.id=r.id;detail.open=open.has(r.id)?open.get(r.id):index===0;
      const summary=node('summary','',`${r.title} / ${r.subject}`),e=r.evidence??{};detail.append(summary);
      const evidence=[];
      if(e.usd!==undefined)evidence.push(`見直し対象の参考費用 ${money(e.usd)}（削減額予測ではありません）`);
      if(e.tokens!==undefined)evidence.push(`報告tokens ${fmt(e.tokens)}`);
      if(e.components)evidence.push(`入力 ${money(e.components.normalInputUsd+e.components.cachedInputUsd)} / 出力 ${money(e.components.outputUsd)}`);
      if(e.unitRates)evidence.push(`100万tokens単価: 入力 ${money(e.unitRates.input)} / cache ${money(e.unitRates.cached)} / 出力 ${money(e.unitRates.output)}`);
      if(e.cacheRate!==undefined)evidence.push(e.cacheRate===null?'cache率未取得':`cache率 ${(e.cacheRate*100).toFixed(1)}%（入力の${((e.cacheCoverage??0)*100).toFixed(0)}%に報告あり）`);
      detail.append(node('p','muted',evidence.join(' / ')),node('p','',r.action),node('p','muted',r.caution));
      const button=node('button','','対象の内訳・会話を確認');button.type='button';button.addEventListener('click',async()=>{Object.assign(filters,r.filters??{});await load();$('model-detail').focus({preventScroll:true});$('model-detail').scrollIntoView({block:'start'});});detail.append(button);fragment.append(detail);
    }
    if(!rows.length)fragment.append(node('p','muted','この範囲では根拠を伴う候補を取得できません。未取得を0費用と判断しないでください。'));
    $('optimization-list').replaceChildren(fragment);
  }
  function render(data){
    current=data;
    $('pricing-actions').hidden=!data.pricingUpdate;
    if(data.connection){$('connection').dataset.state=data.connection.state;$('connection').textContent=`${data.connection.message}${data.connection.lastSuccessAt?` / 最終取得 ${time(data.connection.lastSuccessAt)}`:''}`;}
    if(!data.totals){$('macro-status').textContent=data.status?.reason??'集計元を確認しています';return;}
    modelColors.clear();
    // The usage ranking gives the most-used models the first palette colors.
    for(const {name} of data.models)modelColor(name);
    const s=data.status;
    const phase=s.phase==='ready'?'集計済み':s.phase==='indexing'?'集計中（暫定値）':s.phase==='unavailable'?'集計元の取得に失敗':'集計を準備中';
    const sources=Number.isInteger(s.connectionRegistries)?` / 集計元 親＋個別接続 ${fmt(s.connectionRegistries)}件`:'';
    $('macro-status').textContent=`${phase}${sources} / ${s.phase==='indexing'?'今回照合':'解析済み'} ${fmt(s.phase==='indexing'?(s.scanned??0):(s.indexed??0))} / ${fmt(s.total??0)}件（ローカルLLM ${fmt(s.local?.indexed??0)} / ${fmt(s.local?.total??0)}件） / 記録未取得 ${fmt((s.missing??0)+(s.oversized??0)+(s.failed??0))}件 / 対応外 ${fmt(s.unsupported??0)}件 / 対応IDなし ${fmt(s.unmapped??0)}件${s.malformedLines?` / 不完全行 ${fmt(s.malformedLines)}`:''}${s.updatedAt?` / 更新 ${time(s.updatedAt)}`:''}${s.reason?` / ${s.reason}`:''}`;
    const waiting=!data.totals.requests&&s.phase!=='ready';

    for(const [id,value] of [['macro-total',data.totals.total],['macro-input',data.totals.input],['macro-output',data.totals.output],['macro-requests',data.totals.requests]]){$(id).textContent=waiting?'—':compact(value);$(id).title=waiting?'未取得':fmt(value);}
    $('macro-cache').textContent=`${data.from}〜${data.to}（JST） / ${fmt(data.totals.sessions)}セッション / キャッシュ入力率 ${data.totals.cacheRate===null?'未取得':`${(data.totals.cacheRate*100).toFixed(1)}%`}（報告あり ${fmt(data.totals.cacheKnown)}件）${Date.parse(data.to)-Date.parse(data.from)>=90*86400000?' / グラフは最新90日':''}`;
    costs(data);modelChart(data);chart(data);initialContext(data.initial);composition(data);modelDetail(data);reviewView(data);
    const modelCosts=new Map((data.cost?.models??[]).map(r=>[r.name,r]));
    table('macro-models',data.models,[r=>fmt(r.input+r.output),r=>fmt(r.requests),r=>`${costLabel(modelCosts.get(r.name))}${modelCosts.get(r.name)?.localReports?'（local含む）':''}`],'model');
    $('composition-note').textContent=`Codex記録 ${fmt(data.composition?.sessions??0)} / 選択範囲 ${fmt(data.totals.sessions)}セッション、${fmt(data.composition?.samples??0)}報告。各報告時点の記録テキストを合算した参考tokensの比率です。課金配賦・公式の送信内訳ではありません。未記録の内部指示・ツール定義・画像・暗号化推論は含めません。`;
    channelView(data);dimensionView(data);optimizationView(data);
    table('macro-backends',data.backends??[],[r=>r.input===null?'未取得':fmt(r.input+r.output),r=>fmt(r.sessions),r=>fmt(r.registered)],'backend');
    table('macro-tools',data.tools,[r=>fmt(r.calls),r=>fmt(r.outputChars)],'tool');
    table('macro-commands',data.commands,[r=>fmt(r.calls),r=>fmt(r.sessions)]);
    $('macro-drill').disabled=!data.sessionIds.length;
    const labels={day:'日付',model:'モデル',workspace:'ワークスペース',agent:'エージェント',tool:'ツール利用セッション',skill:'スキル利用セッション',channel:'チャンネル・経路',backend:'バックエンド'};
    const chips=document.createDocumentFragment();
    for(const [key,label] of Object.entries(labels))if(filters[key]){const list=key==='agent'?data.agents:key==='channel'?data.channels:null,value=list?.find(r=>r.name===filters[key])?.label||(key==='day'&&filters.endDay?filters.day+'〜'+filters.endDay:filters[key]);const button=node('button','filter-chip',`${label}: ${value} ×`);button.type='button';button.addEventListener('click',()=>{filters[key]='';if(key==='day')setDay('');void load();});chips.append(button);}
    $('macro-selection').replaceChildren(chips);$('macro-selection').hidden=!Object.keys(labels).some(k=>filters[k]);
  }
  async function load(){
    const call=++sequence;pending?.abort();pending=new AbortController();
    $('macro-view').setAttribute('aria-busy','true');
    $('macro-drill').disabled=true;
    try{const data=await api(`/api/macro?${new URLSearchParams(filters)}`,pending.signal);if(call===sequence)render(data);}
    catch(error){if(call===sequence&&error.name!=='AbortError')$('macro-status').textContent=error.message;}
    finally{if(call===sequence)$('macro-view').removeAttribute('aria-busy');}
  }
  async function pricingRequest(action,body={}){
    const response=await fetch(`${apiBase}/api/pricing-update${action?'/'+action:''}`,{
      ...(action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{}),
      cache:'no-store',signal:AbortSignal.timeout(10000),
    });
    const data=await response.json();
    if(!response.ok)throw new Error(data.error||'料金表を更新できませんでした。');
    return data;
  }
  function pricingChange(title,{before,after},format){
    const section=node('section','pricing-change');
    section.append(node('h3','',title));
    for(const [label,value] of [['現在',before],['変更案',after]]){
      const row=node('p','',`${label} ${value?format(value):'未登録'}`);
      if(value?.source){
        const source=node('a','','出典');
        source.href=value.source;source.target='_blank';source.rel='noopener noreferrer';
        row.append(document.createTextNode(`（${value.date??value.checkedAt}、`),source,document.createTextNode('）'));
      }
      section.append(row);
    }
    return section;
  }
  function renderPricing(data){
    if(!$('pricing-review').open)return;
    const review=data.status==='review';
    pricingReviewId=review?data.id:undefined;
    $('pricing-apply').hidden=!review;
    $('pricing-discard').hidden=!review;
    $('pricing-state').textContent={
      running:'AIが公式の単価と日本銀行の為替レートを調べています。',
      review:'単価は100万トークンあたりの米ドルです。出典と差分を確認して適用してください。',
      unchanged:'確認できた料金と為替に変更はありませんでした。',
      error:data.message,
    }[data.status]??'';
    if(data.unresolved?.length)$('pricing-state').textContent+=' 単価を確認できませんでした。対象は '+data.unresolved.join('、')+' です。';
    if(data.deferred)$('pricing-state').textContent+=' 未登録のうち今回の調査対象外は '+fmt(data.deferred)+' 件です。再調査で順に確認します。';
    if(review){
      const changes=data.models.map(row=>pricingChange(row.after.model,row,rate=>
        `入力 $${rate.input} ／ キャッシュ $${rate.cached} ／ 出力 $${rate.output}`));
      if(data.exchangeRate)changes.push(pricingChange('円換算レート',data.exchangeRate,rate=>`1 USD = ${rate.jpyPerUsd}円`));
      $('pricing-changes').replaceChildren(...changes);
    }else{
      $('pricing-changes').replaceChildren();
    }
    clearTimeout(pricingPoll);
    if(data.status==='running')pricingPoll=setTimeout(()=>void readPricing(),1500);
  }
  async function readPricing(action){
    try{renderPricing(await pricingRequest(action));}
    catch(error){renderPricing({status:'error',message:error.message});}
  }
  $('pricing-update').addEventListener('click',()=>{
    $('pricing-feedback').textContent='';
    $('pricing-review').showModal();
    renderPricing({status:'idle'});
    $('pricing-state').textContent='調査を開始しています。';
    void readPricing('start');
  });
  $('pricing-close').addEventListener('click',()=>$('pricing-review').close());
  $('pricing-review').addEventListener('close',()=>clearTimeout(pricingPoll));
  for(const action of ['apply','discard'])$('pricing-'+action).addEventListener('click',async()=>{
    const controls=[$('pricing-apply'),$('pricing-discard')];
    for(const button of controls)button.disabled=true;
    try{
      await pricingRequest(action,{id:pricingReviewId});
      $('pricing-review').close();
      $('pricing-feedback').textContent=action==='apply'?'料金表を更新しました。':'変更案を破棄しました。';
      if(action==='apply')void load();
    }catch(error){$('pricing-state').textContent=error.message;}
    finally{for(const button of controls)button.disabled=false;}
  });
  $('model-detail-clear').addEventListener('click',()=>{filters.model='';void load();});
  $('view-macro').addEventListener('click',showMacro);
  $('comparison-dimension').addEventListener('change',()=>{if(current)reviewView(current);});
  $('model-metric').addEventListener('change',()=>{if(current)modelChart(current);});
  $('channel-metric').addEventListener('change',()=>{if(current)channelView(current);});
  for(const key of ['agent','workspace','skill'])$(`${key}-metric`).addEventListener('change',()=>{if(current)dimensionView(current);});
  $('macro-metric').addEventListener('change',()=>{if(current)chart(current);});
  $('view-sessions').addEventListener('click',()=>window.openContextSessions(null));
  $('macro-drill').addEventListener('click',()=>window.openContextSessions(current?.sessionIds??[]));
  function setDay(day,end=''){
    filters.day=day;
    filters.endDay=day&&end>=day?end:'';
    $('macro-day').value=day;
    $('macro-end').disabled=!day;
    $('macro-end').min=day;
    $('macro-end').value=filters.endDay;
    $('macro-period').value=day?'':filters.period;
  }
  $('macro-end').addEventListener('change',()=>{
    const end=$('macro-end');
    if(!end.reportValidity()){end.value=filters.endDay;return;}
    filters.endDay=end.value;void load();
  });
  $('macro-period').addEventListener('change',()=>{filters.period=$('macro-period').value;setDay('');void load();});
  $('macro-day').addEventListener('change',()=>{setDay($('macro-day').value,filters.endDay);void load();});
  $('macro-clear').addEventListener('click',()=>{for(const key of Object.keys(filters))if(key!=='period')filters[key]='';setDay('');void load();});
  $('refresh').addEventListener('click',()=>{if(!$('macro-view').hidden)void load();});
  let chartWidth=0;new ResizeObserver(entries=>{const width=Math.round(entries[0].contentRect.width);if(width&&width!==chartWidth){chartWidth=width;if(current?.daily)chart(current);}}).observe($('macro-chart'));
  void load();setInterval(()=>{if(!document.hidden&&!$('macro-view').hidden)void load();},15000);
})();
