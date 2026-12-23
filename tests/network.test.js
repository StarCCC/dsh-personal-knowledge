import test from 'node:test';
import assert from 'node:assert/strict';
import { NetworkGateway } from '../src/network.js';
import { Settings,DEFAULT_SETTINGS,validateSettings } from '../src/settings.js';
import { fixture } from './helpers.js';

function setup(t,bindings,execute,timeoutSeconds=60) {
  const {store,dir}=fixture(t);const settings=new Settings(dir);const config=settings.get();config.network.bindings=bindings;config.network.timeoutSeconds=timeoutSeconds;
  // Adapter for the pre-0.3 test stubs: DSH 0.3 batches raw model tool calls
  // with JSON-string arguments and returns one {callId,result} row per call.
  const runtime={get:()=>true,async execute(input) {
    const results=[];
    for(const call of input.calls) {
      const result=await execute({name:call.name,arguments:JSON.parse(call.arguments),agent:input.agent,callId:call.id});
      results.push({callId:call.id,result});
    }
    return {results,additionalContexts:[],concluded:false};
  }};
  const gateway=new NetworkGateway(runtime,store,{get:()=>structuredClone(config)});
  const controller=new AbortController();const exec={agent:{id:'test'},token:Symbol('call'),signal:controller.signal};
  const args={query:'主题',reason:'核验',localReceipt:gateway.searched('test','主题')};
  return {store,gateway,exec,args,controller};
}
const result=results=>({isError:false,value:{results}});
const hit=(url,snippet='摘要')=>({url:`https://example.com/${url}`,title:url,snippet});

test('多源全部调用、上限 3 并发、稳定交错合并、保留不同摘要和部分失败；可点名单源',async t=>{
  const calls=[];let concurrent=0,peak=0;
  const h=setup(t,['a','b','c','d'].map(id=>({id,searchTool:`mcp__${id}__search`})),async call=>{
    calls.push(call.name);peak=Math.max(peak,++concurrent);
    await new Promise(resolve=>setTimeout(resolve,call.name.includes('__a__')?25:5));concurrent--;
    if(call.name.includes('__c__'))throw new Error('离线');
    return result(call.name.includes('__a__')?[hit('same#one','解释 A'),hit('a')]:call.name.includes('__b__')?[hit('same#two','解释 B'),hit('b')]:[hit('d')]);
  });
  const found=await h.gateway.call('search',h.args,h.exec);assert.equal(calls.length,4);assert.equal(peak,3);
  assert.deepEqual(found.results.map(r=>new URL(r.url).pathname),['/same','/d','/a','/b']);
  assert.deepEqual(found.results[0].observations.map(o=>o.snippet),['解释 A','解释 B']);assert.equal(found.partial,true);assert.equal(found.failures[0].providerId,'c');
  assert.equal(h.gateway.permits.size,0);assert.equal(found.sourceIds.length,5);
  const one=await h.gateway.call('search',{...h.args,providerId:'b'},h.exec);assert.deepEqual(one.providerIds,['b']);assert.equal(calls.length,5);
});

test('相同工具的并发绑定不会提前撤销许可；全部失败明确报错',async t=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});let firstFinished;
  const first=new Promise(resolve=>{firstFinished=resolve;});
  const h=setup(t,[{id:'one',searchTool:'mcp__same',searchArgs:{slot:1}},{id:'two',searchTool:'mcp__same',searchArgs:{slot:2}}],async call=>{
    if(call.arguments.slot===1){firstFinished();return result([hit('one')]);}
    await gate;assert.equal(h.gateway.permitted({agent:call.agent,name:call.name}),true);return result([hit('two')]);
  });
  const pending=h.gateway.call('search',h.args,h.exec);await first;await new Promise(resolve=>setImmediate(resolve));release();await pending;
  assert.equal(h.gateway.permits.size,0);
  h.gateway.runtime.execute=async()=>{throw new Error('失败');};await assert.rejects(()=>h.gateway.call('search',h.args,h.exec),/均失败/);
});

test('不响应取消的来源超时后仍返回成功源；取消整个查询不写入迟到结果',async t=>{
  const h=setup(t,[{id:'slow',searchTool:'mcp__slow'},{id:'ok',searchTool:'mcp__ok'}],async call=>{
    if(call.name==='mcp__slow'){await new Promise(resolve=>setTimeout(resolve,60));return result([hit('late')]);}
    return result([hit('ok')]);
  },0.015);
  const found=await h.gateway.call('search',h.args,h.exec);assert.equal(found.partial,true);assert.equal(found.results[0].title,'ok');
  await new Promise(resolve=>setTimeout(resolve,70));assert.equal(h.store.objects('source').length,1);assert.equal(h.gateway.permits.size,0);
  const pending=h.gateway.call('search',h.args,h.exec);h.controller.abort(new Error('用户取消'));
  await assert.rejects(()=>pending,/用户取消/);await new Promise(resolve=>setTimeout(resolve,70));assert.equal(h.store.objects('source').length,1);
});

test('纯文本、空结果、非法 URL 不伪造来源；结果和文本预算有上限并标记截断',async t=>{
  const h=setup(t,[{id:'raw',searchTool:'mcp__raw'},{id:'empty',searchTool:'mcp__empty'},{id:'invalid',searchTool:'mcp__invalid'}],async call=>call.name==='mcp__raw'?{value:{content:[{type:'text',text:'原始材料'.repeat(5000)}]}}:result(call.name==='mcp__empty'?[]:[{url:'file:///x',title:'坏链接'}]));
  const raw=await h.gateway.call('search',h.args,h.exec);assert.equal(raw.results.length,0);assert.equal(raw.unstructured[0].rawText.length,3000);assert.equal(raw.truncated,true);assert.equal(h.store.objects('source').length,0);
  const large=setup(t,Array.from({length:12},(_,i)=>({id:`p${i}`,searchTool:`mcp__p${i}`})),async call=>result(Array.from({length:25},(_,i)=>hit(`${call.name}-${i}`,'大'.repeat(1500)))));
  const many=await large.gateway.call('search',large.args,large.exec);assert.equal(many.results.length,60);assert.equal(many.truncated,true);
  assert.equal(many.results.slice(0,12).every(r=>r.url.endsWith('-0')),true);
  assert.ok(many.results.flatMap(r=>r.observations).reduce((n,o)=>n+o.snippet.length,0)<=24000);
  const sourceIds=large.store.objects('source').map(s=>s.id);assert.ok(sourceIds.length>100);
  assert.equal(large.store.capture({title:'多源材料',content:'汇总结果',sourceIds}).stored,true);
});

test('旧配置原样兼容；只新增固定内置工具白名单，不允许任意工具成为来源',()=>{
  const settings=structuredClone(DEFAULT_SETTINGS);settings.network.bindings=[{id:'old',searchTool:'mcp__old'}];assert.deepEqual(validateSettings(settings),settings);
  settings.network.bindings.push({id:'builtin',searchTool:'web_search',readTool:'web_fetch'});assert.deepEqual(validateSettings(settings),settings);
  settings.network.bindings[1].searchTool='bash';assert.throws(()=>validateSettings(settings),/仅支持/);
  settings.network.bindings[1].searchTool='web_fetch';assert.throws(()=>validateSettings(settings),/仅支持/);
});

test('MiniMax 文本块 JSON：解析后应用 organic/link 映射，摘要入库并与其他来源合并',async t=>{
  const payload={organic:[{title:'MiniMax 搜索结果',link:'https://example.com/shared',snippet:'公开知识摘要',date:'2026-10-29'}],related_searches:[],base_resp:{status_code:0,status_msg:'success'}};
  const h=setup(t,[{id:'minimax',searchTool:'mcp__minimax__web_search',searchQueryKey:'query',resultsPath:'organic',urlKey:'link',titleKey:'title',snippetKey:'snippet'},
    {id:'other',searchTool:'mcp__other'}],async call=>{
      assert.equal(call.arguments.query,'主题');
      return call.name==='mcp__minimax__web_search'?{value:{content:[{type:'text',text:JSON.stringify(payload)}]}}:result([hit('shared','另一来源摘要')]);
    });
  const found=await h.gateway.call('search',h.args,h.exec);assert.equal(found.results.length,1);assert.equal(found.unstructured.length,0);
  assert.deepEqual(found.results[0].providerIds,['minimax','other']);assert.equal(found.results[0].observations[0].snippet,'公开知识摘要');
  assert.equal(h.store.read(found.results[0].sourceId).content,'公开知识摘要');
  payload.organic=[];const empty=await h.gateway.call('search',{...h.args,providerId:'minimax'},h.exec);
  assert.equal(empty.results.length,0);assert.equal(empty.providers[0].needsMapping,false);
});

test('MCP 多文本块和带说明的 JSON 代码块可聚合；结构化与文本副本不重复',async t=>{
  const block=value=>({type:'text',text:JSON.stringify(value)});
  let payload={content:[block({data:{hits:[hit('one')]}}),{type:'text',text:'检索结果：\n```json\n'+JSON.stringify({data:{hits:[hit('two')]}})+'\n```'}]};
  const h=setup(t,[{id:'a',searchTool:'mcp__a',resultsPath:'data.hits'}],async()=>({value:payload}));
  const found=await h.gateway.call('search',h.args,h.exec);
  assert.deepEqual(found.results.map(r=>r.title),['one','two']);assert.equal(found.unstructured.length,0);
  payload={structuredContent:{data:{hits:[hit('one')]}},content:[block({data:{hits:[hit('one')]}})]};
  const duplicate=await h.gateway.call('search',h.args,h.exec);assert.equal(duplicate.results[0].observations.length,1);
});

test('正文先解码再应用路径；错误信封不入库且可转用下一读取来源',async t=>{
  let payload={content:[{type:'text',text:'```json\n'+JSON.stringify({data:{markdown:'真实正文'}})+'\n```'}]};
  const h=setup(t,[{id:'a',readTool:'mcp__a',contentPath:'data.markdown'}],async()=>({value:payload}));
  const read=await h.gateway.call('read',{url:'https://example.com'},h.exec);assert.equal(read.source.content,'真实正文');
  payload={content:[{type:'text',text:JSON.stringify({data:{markdown:'第一段'}})},{type:'text',text:JSON.stringify({data:{markdown:'第二段'}})}]};
  assert.equal((await h.gateway.call('read',{url:'https://example.com'},h.exec)).source.content,'第一段\n第二段');
  for(const value of [{error:{code:429,message:'Quota exceeded'}},{base_resp:{status_code:1008,status_msg:'No credits'}},{success:false,message:'Denied'}]) {
    payload={content:[{type:'text',text:JSON.stringify(value)}]};
    await assert.rejects(()=>h.gateway.call('read',{url:'https://example.com/error'},h.exec),/外部来源均失败/);
  }
  assert.equal(h.store.objects('source').length,2);
  const fallback=setup(t,[{id:'bad',readTool:'mcp__bad'},{id:'ok',readTool:'mcp__ok'}],async call=>({value:{content:[{type:'text',text:call.name==='mcp__bad'?'Quota exceeded':'有效正文'}]}}));
  const recovered=await fallback.gateway.call('read',{url:'https://example.com'},fallback.exec);assert.equal(recovered.providerId,'ok');assert.equal(recovered.failures.length,1);
});

test('搜索错误和格式不匹配区分；正文 JSON 不再被整体当作文章',async t=>{
  let payload={content:[{type:'text',text:JSON.stringify({error:'Unauthorized'})}]};
  const h=setup(t,[{id:'a',searchTool:'mcp__a',readTool:'mcp__a'}],async()=>({value:payload}));
  await assert.rejects(()=>h.gateway.call('search',h.args,h.exec),/外部来源均失败/);
  payload={content:[{type:'text',text:JSON.stringify({data:{unknown:'some metadata'}})}]};
  await assert.rejects(()=>h.gateway.call('read',{url:'https://example.com'},h.exec),/正文|contentPath/);
  const unmapped=await h.gateway.call('search',h.args,h.exec);assert.equal(unmapped.providers[0].needsMapping,true);
  payload={content:[{type:'text',text:'本文讨论 quota exceeded 错误的处理方法。'}]};
  assert.equal((await h.gateway.call('read',{url:'https://example.com/article'},h.exec)).source.content,'本文讨论 quota exceeded 错误的处理方法。');
});
