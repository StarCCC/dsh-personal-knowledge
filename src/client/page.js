import * as React from 'react';
import { toDraft,fromDraft } from './form.js';
const h=React.createElement;
const css=`
.kb-config{max-width:900px;min-width:0;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}
.kb-config section{padding:20px 0;border-bottom:1px solid var(--dsw-alias-border-l3)}
.kb-config h3{font-size:14px;margin:0 0 8px;font-weight:600}.kb-config p{margin:6px 0 12px}.kb-config .kb-hint{color:var(--dsw-alias-label-tertiary);font-size:12px}
.kb-config .kb-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(220px,100%),1fr));gap:12px;margin-top:12px}
.kb-config label{display:flex;flex-direction:column;gap:5px;min-width:0}.kb-config input,.kb-config select,.kb-config textarea{box-sizing:border-box;width:100%;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-4);border:1px solid var(--dsw-alias-border-l4);border-radius:7px;padding:8px 10px;min-width:0}
.kb-config textarea{font-family:monospace;resize:vertical}.kb-config input:focus-visible,.kb-config select:focus-visible,.kb-config textarea:focus-visible,.kb-config button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.kb-config button{font:inherit;border:1px solid var(--dsw-alias-border-l4);border-radius:7px;padding:7px 12px;color:inherit;background:transparent;cursor:pointer}.kb-config button:hover{background:var(--dsw-alias-bg-layer-4)}.kb-config button:disabled{opacity:.5;cursor:not-allowed}.kb-config .kb-primary{color:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary)}
.kb-config .kb-actions{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0}.kb-config .kb-binding{border:1px solid var(--dsw-alias-border-l3);border-radius:9px;padding:14px;margin:12px 0}.kb-config details{margin-top:12px}.kb-config summary{cursor:pointer;color:var(--dsw-alias-label-secondary)}.kb-config pre{max-height:260px;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px}.kb-config code{overflow-wrap:anywhere}.kb-config .kb-error{color:var(--dsw-alias-state-error-primary)}.kb-config .kb-notice{border-left:3px solid var(--dsw-alias-brand-primary);padding-left:10px;margin:12px 0}.kb-config fieldset{border:0;padding:0;margin:0;min-width:0}
`;

export function ConfigurationPage({api,locale,view='page'}) {
  React.useSyncExternalStore(fn=>locale.subscribe(fn),()=>locale.getSnapshot(),()=>locale.getSnapshot());
  const t=locale.bind('personalKnowledge');const uid=React.useId();
  const [snapshot,setSnapshot]=React.useState(null);const [draft,setDraft]=React.useState(null);
  const [dirty,setDirty]=React.useState(false);const [busy,setBusy]=React.useState(false);
  const [error,setError]=React.useState('');const [notice,setNotice]=React.useState('');
  const [directory,setDirectory]=React.useState('');const [mode,setMode]=React.useState('copy');
  const [models,setModels]=React.useState([]);const [catalogError,setCatalogError]=React.useState('');
  const [manualModel,setManualModel]=React.useState(false);
  const [testQuery,setTestQuery]=React.useState('');const [testUrl,setTestUrl]=React.useState('');
  const [testReports,setTestReports]=React.useState({});
  const alive=React.useRef(false);const generation=React.useRef(0);
  function accept(state){setSnapshot(state);setDraft(toDraft(state.settings));setDirty(false);setDirectory('');setManualModel(false);setTestReports({});}
  async function operation(fn,onSuccess) {
    setBusy(true);setError('');setNotice('');const current=++generation.current;
    try {const state=await fn();if(alive.current&&current===generation.current)onSuccess(state);}
    catch(e){if(alive.current&&current===generation.current)setError(e.message||String(e));}
    finally{if(alive.current&&current===generation.current)setBusy(false);}
  }
  async function catalog(){
    try {const result=await api.models();if(!alive.current)return;if(!result.ok)throw new Error();
      setModels(result.value.groups.flatMap(g=>g.models.map(m=>({provider:g.id,model:m.id,label:`${g.name} / ${m.name}`,reasoning:m.reasoning}))));
      setCatalogError(result.value.failures?.length?'catalogPartial':'');
    }catch{if(alive.current)setCatalogError('catalogFailed');}
  }
  React.useEffect(()=>{alive.current=true;if(view==='page'){void operation(api.state,accept);void catalog();}return()=>{alive.current=false;generation.current++;};},[api,view]);
  if(view==='summary')return h('span',null,t('summary'));
  const edit=fn=>{setDraft(value=>{const next=structuredClone(value);fn(next);return next;});setDirty(true);setNotice('');setTestReports({});};
  const field=(key,value,onChange,props={})=>h('label',{key},h('span',null,t(key)),h('input',{value:value??'',onChange:e=>onChange(e.target.value),...props}));
  const button=(label,onClick,props={})=>h('button',{type:'button',onClick,disabled:busy,...props},t(label));
  const reload=()=>operation(api.state,accept);
  const messages=h(React.Fragment,null,error&&h('p',{role:'alert',className:'kb-error'},error),notice&&h('p',{role:'status',className:'kb-notice'},notice));
  if(!snapshot||!draft)return h('div',{className:'kb-config'},h('style',null,css),messages,h('p',null,t('loading')),button('retry',reload));
  const updateBinding=(index,key,value)=>edit(d=>{d.network.bindings[index][key]=value;});
  const reorder=(index,delta)=>edit(d=>{const list=d.network.bindings;[list[index],list[index+delta]]=[list[index+delta],list[index]];});
  const save=e=>{e.preventDefault();void operation(()=>api.save({expectedToken:snapshot.token,settings:fromDraft(draft)}),state=>{accept(state);setNotice(t('saved'));});};
  const switchDirectory=()=>operation(()=>api.switchDirectory({expectedToken:snapshot.token,dataDir:directory.trim(),mode}),state=>{accept(state);setNotice(t('switched'));});
  const modelKey=m=>JSON.stringify([m.provider,m.model]);
  const selectedModel=!manualModel&&models.some(m=>modelKey(m)===modelKey(draft.maintenance))?modelKey(draft.maintenance):'';
  const efforts=models.find(m=>modelKey(m)===modelKey(draft.maintenance))?.reasoning?.efforts??[];
  const testBinding=(index,kind)=>operation(()=>{
    // Validate only this source's draft, independent of unsaved changes elsewhere.
    const single=fromDraft({...draft,network:{...draft.network,bindings:[draft.network.bindings[index]]}});
    return api.testSource({binding:single.network.bindings[0],timeoutSeconds:single.network.timeoutSeconds,kind,input:(kind==='search'?testQuery:testUrl).trim()});
  },report=>setTestReports(previous=>({...previous,[`${index}:${kind}`]:report})));
  const reportView=(index,kind)=>{
    const report=testReports[`${index}:${kind}`];if(!report)return null;
    return h('div',{role:'status',className:'kb-notice'},h('strong',null,t(kind==='search'?'testSearch':'testRead')),h('p',null,report.message),
      report.resultCount!==undefined&&h('p',null,t('testResultCount'),': ',report.resultCount,'; ',t('testInvalidCount'),': ',report.invalidResults),
      report.characters!==undefined&&h('p',null,t('testCharacters'),': ',report.characters),
      report.truncated&&h('p',null,t('testTruncated')));
  };
  const settingsForm=h('form',{onSubmit:save},h('fieldset',{disabled:busy},
    h('section',null,h('h3',null,t('model')),h('p',{className:'kb-hint'},t('modelHint')),
      h('label',null,t('chooseModel'),h('select',{value:selectedModel,onChange:e=>{setManualModel(!e.target.value);if(!e.target.value)return;const row=models.find(m=>modelKey(m)===e.target.value);if(row)edit(d=>{d.maintenance.provider=row.provider;d.maintenance.model=row.model;});}},
        h('option',{value:''},t('manual')),models.map(m=>h('option',{key:modelKey(m),value:modelKey(m)},m.label)))),
      h('div',{className:'kb-grid'},field('provider',draft.maintenance.provider,v=>{setManualModel(true);edit(d=>{d.maintenance.provider=v;});}),field('modelId',draft.maintenance.model,v=>{setManualModel(true);edit(d=>{d.maintenance.model=v;});})),
      h('label',null,h('span',null,t('reasoningEffort')),efforts.length?h('select',{
        value:draft.maintenance.reasoningEffort,onChange:e=>edit(d=>{d.maintenance.reasoningEffort=e.target.value;})},
        h('option',{value:''},t('reasoningDefault')),
        draft.maintenance.reasoningEffort&&!efforts.some(e=>e.id===draft.maintenance.reasoningEffort)&&h('option',{value:draft.maintenance.reasoningEffort},`${draft.maintenance.reasoningEffort} (${t('reasoningUnsupported')})`),
        efforts.map(e=>h('option',{key:e.id,value:e.id},e.name||e.id)))
        :h('input',{value:draft.maintenance.reasoningEffort,placeholder:t('reasoningDefault'),onChange:e=>edit(d=>{d.maintenance.reasoningEffort=e.target.value;})})),
      h('p',{className:'kb-hint'},t('reasoningHint')),
      catalogError&&h('p',{className:'kb-hint'},t(catalogError)),!snapshot.subagentsAvailable&&h('p',{className:'kb-hint'},t('noSubagents')),
      h('details',null,h('summary',null,t('limits')),h('div',{className:'kb-grid'},[
        ['batch','batchSize',1,30],['jobTimeout','timeoutSeconds',30,3600],['maxCalls','maxToolCalls',5,200],['maxTokens','maxTokens',1024,64000],
        ['maxRetries','maxRetries',0,2],['batchChars','batchChars',1000,80000],
      ].map(([label,key,min,max])=>field(label,draft.maintenance[key],v=>edit(d=>{d.maintenance[key]=v;}),{type:'number',min,max,required:true}))))),
    h('section',null,h('h3',null,t('network')),h('p',{className:'kb-hint'},t('networkHint')),
      !snapshot.mcpTools.length&&h('p',{className:'kb-hint'},t('noTools')),
      h('datalist',{id:`${uid}-tools`},(snapshot.externalTools??snapshot.mcpTools).map(tool=>h('option',{key:tool.name,value:tool.name},tool.description))),
      field('networkTimeout',draft.network.timeoutSeconds,v=>edit(d=>{d.network.timeoutSeconds=v;}),{type:'number',min:5,max:180,required:true}),
      h('details',null,h('summary',null,t('testInputs')),h('p',{className:'kb-hint'},t('testHint')),
        h('div',{className:'kb-grid'},field('testQuery',testQuery,v=>{setTestQuery(v);setTestReports({});}),field('testUrl',testUrl,v=>{setTestUrl(v);setTestReports({});},{placeholder:'https://example.com/article'}))),
      draft.network.bindings.map((binding,index)=>h('div',{className:'kb-binding',key:index},
        h('div',{className:'kb-grid'},field('bindingId',binding.id,v=>updateBinding(index,'id',v),{required:true}),
          field('searchTool',binding.searchTool,v=>updateBinding(index,'searchTool',v),{list:`${uid}-tools`,placeholder:t('toolPlaceholder')}),
          field('readTool',binding.readTool,v=>updateBinding(index,'readTool',v),{list:`${uid}-tools`,placeholder:t('toolPlaceholder')})),
        (binding.searchTool==='web_search'||binding.readTool==='web_fetch')&&h('p',{className:'kb-hint'},t('builtinHint')),
        h('details',null,h('summary',null,t('advanced')),h('div',{className:'kb-grid'},[
          ['searchQueryKey','query'],['readUrlKey','url'],['resultsPath','structuredContent.results'],['urlKey','url'],['titleKey','title'],['snippetKey','snippet'],['contentPath','content'],
        ].map(([key,placeholder])=>field(key,binding[key],v=>updateBinding(index,key,v),{placeholder}))),
          h('div',{className:'kb-grid'},['searchArgs','readArgs'].map(key=>h('label',{key},h('span',null,t(key)),h('textarea',{rows:3,value:binding[key]??'{}',onChange:e=>updateBinding(index,key,e.target.value)}))))),
        h('div',{className:'kb-actions'},button('testSearch',()=>testBinding(index,'search'),{disabled:busy||!binding.searchTool||!testQuery.trim()}),
          button('testRead',()=>testBinding(index,'read'),{disabled:busy||!binding.readTool||!testUrl.trim()})),
        !binding.readTool&&h('p',{className:'kb-hint'},t('testNoReader')),
        reportView(index,'search'),reportView(index,'read'),
        h('div',{className:'kb-actions'},button('up',()=>reorder(index,-1),{disabled:busy||index===0}),button('down',()=>reorder(index,1),{disabled:busy||index===draft.network.bindings.length-1}),
          button('remove',()=>edit(d=>{d.network.bindings.splice(index,1);}))))),
      button('add',()=>edit(d=>{d.network.bindings.push({id:`service-${Date.now()}`,searchTool:'',readTool:'',searchArgs:'{}',readArgs:'{}'});}),{disabled:busy||draft.network.bindings.length>=12}),
      button('addBuiltin',()=>edit(d=>{d.network.bindings.push({id:`dsh-web-${Date.now()}`,searchTool:'web_search',readTool:'web_fetch',searchArgs:'{}',readArgs:'{}'});}),{disabled:busy||draft.network.bindings.length>=12||draft.network.bindings.some(b=>b.searchTool==='web_search')}),
      h('details',null,h('summary',null,t('toolSchemas')),h('pre',null,JSON.stringify(snapshot.externalTools??snapshot.mcpTools,null,2)))),
    h('div',{className:'kb-actions'},h('button',{className:'kb-primary',type:'submit',disabled:busy||!dirty},t(busy?'saving':'save')))
  ));
  return h('div',{className:'kb-config'},h('style',null,css),h('p',{className:'kb-hint'},t('keepOpen')),messages,
    snapshot.busy&&h('p',{className:'kb-hint'},t('busy')),
    h('div',{className:'kb-actions'},button('reload',reload),button('refreshCatalog',()=>{void catalog();void operation(api.state,state=>setSnapshot(previous=>({...previous,mcpTools:state.mcpTools,externalTools:state.externalTools,busy:state.busy})));})),
    settingsForm,h('section',null,h('h3',null,t('data')),h('p',null,t('current'),': ',h('code',null,snapshot.dataDir)),
      h('p',{className:'kb-hint'},t('anchor'),': ',h('code',null,snapshot.anchorDir)),
      h('fieldset',{disabled:busy},field('newDirectory',directory,setDirectory,{placeholder:'D:\\PersonalKnowledge'}),
        h('label',null,t('mode'),h('select',{value:mode,onChange:e=>setMode(e.target.value)},h('option',{value:'copy'},t('copy')),h('option',{value:'open'},t('open'))),
        h('p',{className:'kb-hint'},t(mode==='copy'?'copyHint':'openHint')),
        dirty&&h('p',{className:'kb-hint'},t('dirtyDirectory')),
        h('div',{className:'kb-actions'},button('switch',switchDirectory,{className:'kb-primary',disabled:busy||dirty||!directory.trim()}))))));
}
