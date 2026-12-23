import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Context,Service } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import * as plugin from '../src/dsh.js';
import { temp,node,seed,plan,hostTools,toolCall } from './helpers.js';
import WebRuntime from '@deepseek-ai/dsh-web';
import * as WebTools from '@deepseek-ai/dsh-tool-web';

async function host(t) {
  const ctx=new Context();await hostTools(ctx);
  let handle;const dataDir=temp();
  const fiber=await ctx.plugin({...plugin,apply(c,config){handle=plugin.apply(c,config);}},{dataDir});
  const agent={id:randomUUID(),options:{provider:'test',model:'chat-model'},model:{current:()=>({provider:'test'})},
    session:{requestContext:()=>({provider:'test'})}};
  const call=(name,args={},who=agent)=>toolCall(ctx,name,args,who);
  t.after(()=>ctx.fiber.dispose());return {ctx,fiber,handle,agent,call,dataDir};
}
function external(ctx,name,execute) {
  return ctx.tools.register(defineTool({name,description:'测试外部工具',parameters:{},output:{schema:{type:'json'},render:(_a,v)=>[{type:'text',text:JSON.stringify(v)}]},execute}));
}

test('回答导航经真实工具通道读取；不依赖捕获，模式与会话隔离',async t=>{
  const h=await host(t);const sess={id:h.agent.id};
  const user=text=>h.ctx.emit('session/event',sess,{type:'user/message',seq:1,data:{id:'u',source:{kind:'user'},content:[{type:'text',text}]}});
  const answer=(id,text,extra={})=>h.ctx.emit('session/event',sess,{type:'assistant/message',seq:2,data:{message:{id,content:[{type:'text',text}]},...extra}});
  await h.call('kb_session',{mode:'learn',autoCapture:false});user('讲 A');answer('a','A 正文');
  user('讲 B');answer('b','B 正文');answer('b','重复');answer('interrupted','未完成',{interrupted:true});
  assert.equal(h.handle.store.captures().length,0);
  const original=await h.call('kb_answer_get',{number:1});assert.equal(original.isError,false,JSON.stringify(original));assert.equal(original.value.text,'A 正文');assert.equal(original.value.question,'讲 A');
  assert.equal((await h.call('kb_answer_list')).value.total,2);
  assert.equal((await h.call('kb_answer_get',{number:1},{id:'foreign',options:{}})).value.found,false);
  await h.call('kb_session',{mode:'review'});answer('c','C 正文');assert.equal((await h.call('kb_answer_get',{number:3})).value.text,'C 正文');
  await h.call('kb_session',{mode:'learn',answerReferences:false});answer('d','不登记');
  await h.call('kb_session',{mode:'off'});answer('e','不登记');await h.call('kb_search',{query:'reactivate'});answer('f','仍不登记');
  assert.equal((await h.call('kb_answer_list')).value.total,3);
  await h.call('kb_session',{mode:'learn',answerReferences:true});answer('g','继续编号');assert.equal((await h.call('kb_answer_get',{number:4})).value.text,'继续编号');
  h.handle.store.put('session',{mode:'worker'},`session_${h.agent.id}`);answer('worker','内部输出');assert.equal(h.handle.answers.list(h.agent.id).total,4);
});
test('DSH 0.3 注册、schema、规范输出、卸载再装接续同目录',async t=>{
  const h=await host(t);assert.equal(h.ctx.tools.getAll().filter(x=>x.name.startsWith('kb_')).length,20);
  const bad=await h.call('kb_capture',{title:1,content:'正文'});assert.equal(bad.isError,true);
  const saved=await h.call('kb_capture',{title:'中文材料',content:'正文'});assert.equal(saved.isError,false,JSON.stringify(saved));
  const id=saved.value.id;await h.fiber.dispose();assert.equal(h.ctx.tools.getAll().some(x=>x.name==='kb_read'),false);
  await h.ctx.plugin(plugin,{dataDir:h.dataDir});const read=await h.call('kb_read',{id});assert.equal(read.isError,false,JSON.stringify(read));assert.equal(read.value.content,'正文');
  const status=await h.call('kb_status');assert.equal(status.isError,false,JSON.stringify(status));assert.equal(status.value.subagentsAvailable,false);
});
test('MCP 网关要求本地检索、原始工具受限、搜索部分成功、正文来源入库',async t=>{
  const h=await host(t);
  external(h.ctx,'mcp__broken__search',async()=>{throw new Error('离线');});
  external(h.ctx,'mcp__web__search',async args=>({content:[],structuredContent:{results:[{url:'https://example.com/topic',title:'主题',snippet:`检索 ${args.query}`} ]}}));
  external(h.ctx,'mcp__web__fetch',async args=>({content:[{type:'text',text:`正文 ${args.url}`}]}));
  external(h.ctx,'bash',async()=>({bad:true}));
  const settings=h.handle.settings.get();settings.network.bindings=[{id:'broken',searchTool:'mcp__broken__search'},{id:'web',searchTool:'mcp__web__search',readTool:'mcp__web__fetch'}];
  assert.equal((await h.call('kb_configure',{settings})).isError,false);
  assert.equal((await h.call('kb_session',{mode:'learn'})).isError,false);
  assert.equal((await h.call('bash')).isError,true);assert.equal((await h.call('mcp__web__search',{query:'x'})).isError,true);
  assert.equal((await h.call('kb_web_search',{query:'概率',reason:'需查新',localReceipt:'fake'})).isError,true);
  const local=await h.call('kb_search',{query:'概率'});assert.equal(local.isError,false,JSON.stringify(local));
  const web=await h.call('kb_web_search',{query:'概率',reason:'本地缺少',localReceipt:local.value.localReceipt});
  assert.equal(web.isError,false,JSON.stringify(web));assert.equal(web.value.failures.length,1);assert.equal(web.value.results.length,1);
  const page=await h.call('kb_web_read',{url:web.value.results[0].url});assert.equal(page.isError,false,JSON.stringify(page));assert.equal(page.value.source.format,'page');
  const foreign=await h.call('kb_web_search',{query:'概率',reason:'本地缺少',localReceipt:local.value.localReceipt},{id:'other',options:{}});assert.equal(foreign.isError,true);
  await h.call('kb_session',{mode:'review'});assert.equal((await h.call('kb_web_read',{url:'https://example.com'})).isError,true);
  await h.call('kb_session',{mode:'off'});assert.equal((await h.call('bash')).isError,false);
});

test('真实 DSH 0.3 内置 web 工具与 MCP 混合聚合；正文 HTML 使用宿主转换；复习及直接调用仍受限',async t=>{
  const h=await host(t);
  class FakeAgents extends Service {
    constructor(ctx){super(ctx,'agents');this.byId=new Map();}
    list(){return [...this.byId.values()];}
    get(id){return this.byId.get(id);}
  }
  await h.ctx.plugin(FakeAgents);h.ctx.agents.byId.set(h.agent.id,h.agent);
  await h.ctx.plugin(WebRuntime,{});
  const queries=[];
  h.ctx.web.registerSearchProvider({id:'deepseek-fixture',available:()=>true,search:async request=>{
    queries.push(request.query);return {sources:[{url:'https://example.com/shared',title:'内置来源',snippet:'内置摘要',publishedAt:'2026-10-28'},{url:'https://example.com/dsh-only',title:'DSH 独有'}],truncated:false};
  }});
  h.ctx.web.registerFetchProvider({id:'fetch-fixture',available:()=>true,fetch:async request=>({url:request.url,statusCode:200,body:{kind:'html',content:'<h1>正文标题</h1><p>真实段落</p><script>unsafe_code()</script>'},truncated:false})});
  await h.ctx.plugin(WebTools,{});
  for(let i=0;i<100&&!h.ctx.tools.get('web_search',h.agent);i++)await new Promise(resolve=>setTimeout(resolve,10));
  assert.ok(h.ctx.tools.get('web_search',h.agent));
  external(h.ctx,'mcp__mixed__search',async()=>({results:[{url:'https://example.com/shared#section',title:'MCP 来源',snippet:'不同摘要'},{url:'https://example.com/mcp-only',title:'MCP 独有',snippet:'独有摘要'}]}));
  const settings=h.handle.settings.get();settings.network.bindings=[{id:'builtin',searchTool:'web_search',readTool:'web_fetch'},{id:'mcp',searchTool:'mcp__mixed__search'}];
  assert.equal((await h.call('kb_configure',{settings})).isError,false);
  assert.ok((await h.call('kb_status')).value.externalTools.some(t=>t.name==='web_search'));
  await h.call('kb_session',{mode:'learn'});assert.equal((await h.call('web_search',{queries:['绕过']})).isError,true);
  const local=await h.call('kb_search',{query:'概念'});
  const web=await h.call('kb_web_search',{query:'概念',reason:'本地缺少',localReceipt:local.value.localReceipt});
  assert.equal(web.isError,false,JSON.stringify(web));assert.deepEqual(queries,['概念'],JSON.stringify(web.value));assert.equal(web.value.results.length,3);
  assert.deepEqual(web.value.results[0].providerIds,['builtin','mcp']);assert.deepEqual(web.value.results[0].observations.map(o=>o.snippet),['内置摘要','不同摘要']);
  assert.equal(web.value.sourceIds.length,4);
  const page=await h.call('kb_web_read',{url:'https://example.com/shared'});assert.equal(page.isError,false,JSON.stringify(page));
  assert.match(page.value.source.content,/# 正文标题/);assert.doesNotMatch(page.value.source.content,/unsafe_code|<h1>/);
  await h.call('kb_session',{mode:'review'});assert.equal((await h.call('kb_web_search',{query:'概念',reason:'查新',localReceipt:local.value.localReceipt})).isError,true);
  assert.equal((await h.call('web_fetch',{url:'https://example.com/shared'})).isError,true);
});
test('复习只读正式知识、学习证据记录、纠错即时标记、实际目录输出',async t=>{
  const h=await host(t);const result=seed(h.handle.store,[node('new:a','知识 A')]);const id=result.idMapping['new:a'];
  const pending=h.handle.store.capture({title:'待整理知识',content:'知识 A 的未知候选'});
  await h.call('kb_session',{mode:'review'});
  assert.equal((await h.call('kb_read',{id:pending.id})).isError,true);
  const search=await h.call('kb_search',{query:'知识',includePending:true});assert.equal(search.value.results.some(x=>x.kind==='pending'),false);
  const learned=await h.call('kb_learning_record',{nodeId:id,type:'recall',evidence:'用户说出了要点，但需要提示',assessment:'partial',hintsUsed:true});assert.equal(learned.isError,false,JSON.stringify(learned));
  await h.call('kb_issue',{targetId:id,description:'一个边界条件需要核实'});
  const view=await h.call('kb_view');assert.equal(view.isError,false,JSON.stringify(view));assert.match(view.value.markdown,/待核验/);
  assert.equal((await h.call('kb_read',{id})).value.issues.length,1);
});
test('最终问答自动捕获：排除工具调用、推理、取消消息和复习',async t=>{
  const h=await host(t);const sess={id:h.agent.id};
  h.ctx.emit('session/event',sess,{type:'user/message',seq:1,data:{id:'u1',source:{kind:'user'},content:[{type:'text',text:'什么是概率？'}]}});
  await h.call('kb_session',{mode:'learn'});await h.call('kb_search',{query:'概率'});
  const event=(content,extra={})=>h.ctx.emit('session/event',sess,{type:'assistant/message',seq:2,data:{message:{id:'a1',content},...extra}});
  event([{type:'text',text:'查一下'},{type:'tool-call',name:'kb_search'}]);assert.equal(h.handle.store.captures().length,0);
  event([{type:'text',text:'未完成'}],{interrupted:true});assert.equal(h.handle.store.captures().length,0);
  event([{type:'reasoning',text:'隐藏思考'},{type:'text',text:'概率描述事件发生的可能性。'}]);
  assert.equal(h.handle.store.captures().length,1);const content=h.handle.store.captures()[0].content;assert.match(content,/什么是概率/);assert.doesNotMatch(content,/隐藏思考/);
  await h.call('kb_session',{mode:'review'});event([{type:'text',text:'复习回答'}]);assert.equal(h.handle.store.captures().length,1);
});
test('整理子模型的工具权限不受其指令改变',async t=>{
  const h=await host(t);const child={id:'worker',options:{}};
  h.handle.store.put('session',{mode:'worker',jobId:'j'},'session_worker');
  h.handle.workers.set('worker',{jobId:'j',calls:0,maxCalls:10});
  for(const name of ['kb_configure','kb_capture','kb_session','kb_maintenance_run'])assert.equal((await h.call(name,{},child)).isError,true,name);
  assert.equal((await h.call('kb_search',{query:'A'},child)).isError,false);
  h.handle.workers.delete('worker');assert.equal((await h.call('kb_search',{query:'A'},child)).isError,true);
});
test('真实 Cordis 可选服务注入后，从整理工具到结构化提交完整走通',async t=>{
  const h=await host(t);const capture=h.handle.store.capture({title:'测试材料',content:'一个可学习的概念'});
  let route;
  class FakeSubagents extends Service {
    constructor(ctx) {super(ctx,'subagents');}
    async startActivation(spec) {
      route=spec.agentOptions;
      const child={id:spec.childId,options:route};
      const batch=await h.call('kb_inbox_batch',{},child);assert.equal(batch.isError,false,JSON.stringify(batch));assert.equal(batch.value.captures[0].id,capture.id);
      assert.equal((await h.call('kb_capture',{title:'禁止',content:'禁止'},child)).isError,true);
      const proposed=plan(capture,[node('new:a','概念',{sourceIds:['bad'],status:'sourced'})]);
      const bad=await h.call('kb_maintenance_validate',{plan:proposed},child);
      assert.equal(bad.isError,false,JSON.stringify(bad));assert.equal(bad.value.valid,false);assert.equal(bad.value.errors[0].path,'nodes[0].sourceIds[0]');
      proposed.nodes[0].sourceIds=[];proposed.nodes[0].status='draft';
      const checked=await h.call('kb_maintenance_validate',{plan:proposed},child);assert.equal(checked.isError,false,JSON.stringify(checked));assert.equal(checked.value.valid,true);
      assert.equal(h.handle.store.objects('knowledge').length,0);
      return {childId:spec.childId,result:Promise.resolve({stopReason:'completed',structured:{result:{proposalId:checked.value.proposalId}}}),dispose:async()=>{}};
    }
  }
  await h.ctx.plugin(FakeSubagents);
  const settings=h.handle.settings.get();settings.maintenance.provider='test';settings.maintenance.model='maintenance-model';
  assert.equal((await h.call('kb_configure',{settings})).isError,false);
  const status=await h.call('kb_status');assert.equal(status.value.subagentsAvailable,true);
  const started=await h.call('kb_maintenance_run');assert.equal(started.isError,false,JSON.stringify(started));
  const task=h.handle.maintenance.tasks.get(started.value.id);if(task)await task.done;
  assert.equal(route.model,'maintenance-model');assert.equal(h.handle.store.job(started.value.id).status,'succeeded');
  assert.equal(h.handle.store.objects('knowledge').length,1);
});

test('真实工具通道保存无节点学习证据，自动捕获后关联本轮材料',async t=>{
  const h=await host(t);const sess={id:h.agent.id};
  h.ctx.emit('session/event',sess,{type:'user/message',seq:1,data:{id:'u1',source:{kind:'user'},content:[{type:'text',text:'我对 GC 没印象'}]}});
  const record=await h.call('kb_learning_record',{concept:'Java GC',type:'self-report',evidence:'我对 GC 没印象',explanation:'模型的讲解放这里'});
  assert.equal(record.isError,false,JSON.stringify(record));assert.equal(record.value.bindingStatus,'pending');
  h.ctx.emit('session/event',sess,{type:'assistant/message',seq:2,data:{message:{id:'a1',content:[{type:'text',text:'我们从可达性开始。'}]}}});
  const captures=h.handle.store.captures();assert.equal(captures.length,1);
  const stored=h.handle.store.get(record.value.id);assert.equal(stored.captureId,captures[0].id);assert.equal(stored.evidence,'我对 GC 没印象');
  assert.equal((await h.call('kb_maintenance_validate',{plan:plan(null,[])})).isError,true);
});
