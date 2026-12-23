import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,existsSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Context } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import TypertRegistry from '@deepseek-ai/dsh-typert-registry';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import { RemoteAccessService } from '@deepseek-ai/dsh-api-remote-access';
import * as plugin from '../src/dsh.js';
import { DataLocation } from '../src/location.js';
import { validateSettings,DEFAULT_SETTINGS } from '../src/settings.js';
import { temp,node,seed,hostTools,toolCall } from './helpers.js';

async function host(t) {
  const ctx=new Context();await hostTools(ctx);
  await ctx.plugin(TypertRegistry);await ctx.plugin(RemoteAccessService);await ctx.plugin(TypertGatewayService,{});
  const dataDir=temp();let handle;
  const fiber=await ctx.plugin({...plugin,apply(c,config){handle=plugin.apply(c,config);}},{dataDir});
  const agent={id:randomUUID(),options:{}};
  const peer={id:'test-owner',ctx,principal:{kind:'owner'},signal:new AbortController().signal,interactions:'none'};
  const rpc=(method,request,who=peer)=>ctx.typertGateway.invoke({namespace:'knowledgeConfig',method,args:request===undefined?{}:{request},peer:who});
  const call=(name,args={})=>toolCall(ctx,name,args,agent);
  t.after(()=>ctx.fiber.dispose());return {ctx,handle,dataDir,fiber,rpc,call,peer};
}

test('旧版完整设置无需新字段；推理强度和恢复预算按配置保存并拒绝非法范围',()=>{
  const legacy=structuredClone(DEFAULT_SETTINGS);
  delete legacy.maintenance.reasoningEffort;delete legacy.maintenance.maxRetries;delete legacy.maintenance.batchChars;
  assert.deepEqual(validateSettings(legacy),legacy);
  const current=structuredClone(DEFAULT_SETTINGS);current.maintenance.reasoningEffort='low';current.maintenance.maxRetries=0;
  assert.equal(validateSettings(current).maintenance.reasoningEffort,'low');
  current.maintenance.maxRetries=99;assert.throws(()=>validateSettings(current),/maxRetries/);
  current.maintenance.maxRetries=1;current.maintenance.batchChars=0;assert.throws(()=>validateSettings(current),/batchChars/);
});
test('真实 DSH 0.3 Gateway：读取配置、页面保存、工具读取即时一致；旧页面拒绝覆盖',async t=>{
  const h=await host(t);const before=await h.rpc('state');assert.equal(before.success,true);
  const settings=structuredClone(before.state.settings);settings.maintenance.provider='provider-a';settings.maintenance.model='model-a';
  const saved=await h.rpc('save',{settings,expectedToken:before.state.token});assert.equal(saved.success,true,JSON.stringify(saved));
  assert.equal((await h.call('kb_status')).value.settings.maintenance.model,'model-a');
  assert.equal(JSON.parse(readFileSync(join(h.dataDir,'settings.json'))).maintenance.model,'model-a');
  assert.ok(existsSync(saved.state.backup));
  const stale=await h.rpc('save',{settings,expectedToken:before.state.token});assert.equal(stale.success,false);assert.match(stale.message,/另一页面/);
  const next=structuredClone(settings);next.maintenance.model='model-b';
  assert.equal((await h.call('kb_configure',{settings:next})).isError,false);
  assert.equal((await h.rpc('state')).state.settings.maintenance.model,'model-b');
  await h.fiber.dispose();assert.equal(h.ctx.typert.local.get('knowledgeConfig/state'),undefined);
  await assert.rejects(()=>h.rpc('state'),/withdrawn|unavailable/);
});
test('配置参数和访问权限由 Gateway 验证；无效设置不改文件',async t=>{
  const h=await host(t);const before=await h.rpc('state');const bytes=readFileSync(join(h.dataDir,'settings.json'));
  await assert.rejects(()=>h.rpc('save',{expectedToken:1,settings:{}}));
  const bad=structuredClone(before.state.settings);bad.maintenance.batchSize=0;
  const answer=await h.rpc('save',{expectedToken:before.state.token,settings:bad});assert.equal(answer.success,false);assert.match(answer.message,/batchSize/);
  assert.deepEqual(readFileSync(join(h.dataDir,'settings.json')),bytes);
  await assert.rejects(()=>h.rpc('state',undefined,{...h.peer,principal:{kind:'untrusted'}}),/denied/);
  await assert.rejects(()=>h.rpc('answerLabels',{sessionId:'s',messageIds:['m']},{...h.peer,principal:{kind:'untrusted'}}),/denied/);
  await assert.rejects(()=>h.rpc('answerLabels',{sessionId:'s',messageIds:Array(101).fill('m')}));
});

test('配置工具缺少存储版本时仍能保存完整业务设置，文件自动保留 version=1',async t=>{
  const h=await host(t);const settings=h.handle.settings.get();delete settings.version;
  settings.maintenance.model='tool-without-storage-version';
  const result=await h.call('kb_configure',{settings});
  assert.equal(result.isError,false,JSON.stringify(result));
  assert.equal(h.handle.settings.get().version,1);
  assert.equal(JSON.parse(readFileSync(join(h.dataDir,'settings.json'),'utf8')).maintenance.model,'tool-without-storage-version');
});

test('来源测试经认证 Gateway 使用草稿：检查参数、解析结果且不改配置或知识',async t=>{
  const h=await host(t);let calls=0;
  h.ctx.tools.register(defineTool({name:'mcp__probe__search',description:'probe',parameters:{query:{type:'string',required:true}},
    output:{schema:{type:'json'},render:(_a,v)=>[{type:'text',text:JSON.stringify(v)}]},execute:async()=>{calls++;return {content:[{type:'text',text:JSON.stringify({organic:[{link:'https://example.com',title:'公开资料',snippet:'摘要'}]})}]};}}));
  const before=(await h.rpc('state')).state;const bytes=readFileSync(join(h.dataDir,'settings.json'));const counts=h.handle.store.status().counts;
  const request={binding:{id:'probe',searchTool:'mcp__probe__search',resultsPath:'organic',urlKey:'link'},kind:'search',input:'公开主题',timeoutSeconds:5};
  const result=await h.rpc('testSource',request);assert.equal(result.success,true,JSON.stringify(result));assert.equal(result.state.status,'ok');assert.equal(result.state.resultCount,1);
  const mismatch=await h.rpc('testSource',{...request,binding:{...request.binding,searchQueryKey:'q'}});assert.equal(mismatch.state.status,'invalid-arguments');assert.equal(calls,1);
  const missing=await h.rpc('testSource',{...request,binding:{id:'missing',searchTool:'mcp__missing'}});assert.equal(missing.state.status,'unavailable');
  const unmapped=await h.rpc('testSource',{...request,binding:{id:'probe',searchTool:'mcp__probe__search'}});assert.equal(unmapped.state.status,'needs-mapping');
  const denied=await h.rpc('testSource',{...request,binding:{id:'bad',searchTool:'bash'}});assert.equal(denied.success,false);
  await assert.rejects(()=>h.rpc('testSource',request,{...h.peer,principal:{kind:'untrusted'}}),/denied/);
  assert.deepEqual(readFileSync(join(h.dataDir,'settings.json')),bytes);assert.deepEqual(h.handle.store.status().counts,counts);assert.equal((await h.rpc('state')).state.token,before.token);
});

test('来源测试期间拒绝保存，卸载取消测试；迟到返回不写数据',async t=>{
  const h=await host(t);let entered,release;const ready=new Promise(resolve=>{entered=resolve;});
  h.ctx.tools.register(defineTool({name:'mcp__probe__read',description:'probe',parameters:{url:{type:'string',required:true}},
    output:{schema:{type:'json'},render:(_a,v)=>[{type:'text',text:JSON.stringify(v)}]},execute:async()=>{entered();await new Promise(resolve=>{release=resolve;});return {content:[{type:'text',text:'迟到正文'}]};}}));
  const before=(await h.rpc('state')).state;
  const pending=h.rpc('testSource',{binding:{id:'probe',readTool:'mcp__probe__read'},kind:'read',input:'https://example.com',timeoutSeconds:5});
  await ready;assert.equal((await h.rpc('state')).state.busy,true);
  assert.equal((await h.rpc('save',{expectedToken:before.token,settings:before.settings})).success,false);
  await h.fiber.dispose();const result=await pending;assert.equal(result.state.status,'failed');release();
});

test('配置工具显式 schema 保留 version 和 MCP 嵌套参数，坏类型/未来版本/不完整对象不改文件',async t=>{
  const h=await host(t);const schema=h.ctx.tools.getAll().find(t=>t.name==='kb_configure').parameters.properties.settings;
  assert.equal(schema.type,'object');assert.equal(schema.required.includes('version'),false);
  assert.ok(schema.required.includes('maintenance'));assert.ok(schema.required.includes('network'));
  const settings=h.handle.settings.get();settings.network.bindings=[{id:'minimax',searchTool:'mcp__minimax__web_search',resultsPath:'organic',urlKey:'link',searchArgs:{version:'provider-owned',options:{depth:2}}}];
  assert.equal((await h.call('kb_configure',{settings})).isError,false);
  assert.deepEqual(h.handle.settings.get(),settings);
  const bytes=readFileSync(join(h.dataDir,'settings.json'));
  for(const invalid of [JSON.stringify(settings),{...settings,version:2},{...settings,version:'1'},{...settings,version:null},{maintenance:settings.maintenance}]) {
    assert.equal((await h.call('kb_configure',{settings:invalid})).isError,true);
    assert.deepEqual(readFileSync(join(h.dataDir,'settings.json')),bytes);
  }
  const missing=structuredClone(settings);delete missing.version;
  assert.throws(()=>validateSettings(missing),/version/);
  const state=(await h.rpc('state')).state;
  assert.equal((await h.rpc('save',{settings:missing,expectedToken:state.token})).success,false);
  assert.deepEqual(readFileSync(join(h.dataDir,'settings.json')),bytes);
});
test('复制目录即时切换：来源、知识、学习证据保留，重装后沿用新目录',async t=>{
  const h=await host(t);const source=h.handle.store.source({url:'https://example.com',title:'来源',content:'实际来源',provider:'test'});
  const saved=seed(h.handle.store,[node('new:a','知识',{sourceIds:[source.id]})]);const id=saved.idMapping['new:a'];
  h.handle.store.learningRecord({nodeId:id,type:'recall',evidence:'原回答'},'s','c');
  const before=await h.rpc('state');const target=temp();
  const changed=await h.rpc('switchDirectory',{dataDir:target,mode:'copy',expectedToken:before.state.token});assert.equal(changed.success,true,JSON.stringify(changed));
  assert.equal((await h.call('kb_read',{id})).value.sources[0].content,'实际来源');assert.equal(h.handle.store.learningGet(id).records.length,1);
  assert.equal(h.handle.store.history(id).length,1);assert.equal((await h.call('kb_status')).value.dataFile,join(target,'knowledge.sqlite'));
  assert.ok(existsSync(join(h.dataDir,'knowledge.sqlite')));assert.equal(JSON.parse(readFileSync(join(h.dataDir,'location.json'))).dataDir,target);
  await h.fiber.dispose();await h.ctx.plugin(plugin,{dataDir:h.dataDir});
  assert.equal((await h.call('kb_status')).value.dataFile,join(target,'knowledge.sqlite'));assert.equal((await h.call('kb_read',{id})).value.title,'知识');
});
test('打开已有目录采用该目录配置；拒绝覆盖、未来格式与缺失目录，当前库继续可用',async t=>{
  const h=await host(t);const other=temp();const data=new DataLocation(other);const settings=data.current.settings.get();settings.maintenance.model='other-model';data.current.settings.update(settings);
  data.current.store.capture({title:'另一知识库',content:'另一库的资料'});data.current.store.close();
  const initial=(await h.rpc('state')).state;
  const refuse=await h.rpc('switchDirectory',{dataDir:other,mode:'copy',expectedToken:initial.token});assert.equal(refuse.success,false);assert.match(refuse.message,/不会覆盖/);
  const opened=await h.rpc('switchDirectory',{dataDir:other,mode:'open',expectedToken:initial.token});assert.equal(opened.success,true);assert.equal(opened.state.settings.maintenance.model,'other-model');
  const future=temp();const futureStore=new DataLocation(future);futureStore.current.store.db.exec('PRAGMA user_version=999');futureStore.current.store.close();
  const failed=await h.rpc('switchDirectory',{dataDir:future,mode:'open',expectedToken:opened.state.token});assert.equal(failed.success,false);assert.match(failed.message,/高于插件支持/);
  const missing=await h.rpc('switchDirectory',{dataDir:temp(),mode:'open',expectedToken:opened.state.token});assert.equal(missing.success,false);
  assert.equal((await h.rpc('state')).state.dataDir,other);assert.equal((await h.call('kb_search',{query:'另一库'})).value.results.length,1);
});
test('整理期间拒绝保存和切换；任务结束后立即可保存',async t=>{
  const h=await host(t);h.handle.store.capture({title:'材料',content:'尚待整理'});const job=h.handle.store.startJob({});
  const state=(await h.rpc('state')).state;const next=structuredClone(state.settings);next.maintenance.model='new';
  assert.equal((await h.rpc('save',{settings:next,expectedToken:state.token})).success,false);
  assert.equal((await h.rpc('switchDirectory',{dataDir:temp(),mode:'copy',expectedToken:state.token})).success,false);
  h.handle.store.finishJob(job.id,'cancelled');assert.equal((await h.rpc('save',{settings:next,expectedToken:state.token})).success,true);
});
test('MCP 调用进行中不能切目录，保存新绑定后的下一次调用使用新服务',async t=>{
  const h=await host(t);let release,entered;
  const ready=new Promise(resolve=>{entered=resolve;});
  for(const [name,body] of [['mcp__one__read',async()=>{entered();await new Promise(resolve=>{release=resolve;});return {content:[{type:'text',text:'one'}]};}],['mcp__two__read',async()=>({content:[{type:'text',text:'two'}]})]]) {
    h.ctx.tools.register(defineTool({name,description:'MCP test',parameters:{},output:{schema:{type:'json'},render:(_a,v)=>[{type:'text',text:JSON.stringify(v)}]},execute:body}));
  }
  const settings=h.handle.settings.get();settings.network.bindings=[{id:'read',readTool:'mcp__one__read'}];await h.call('kb_configure',{settings});
  const pending=h.call('kb_web_read',{url:'https://example.com'});await ready;
  const state=(await h.rpc('state')).state;assert.equal(state.busy,true);
  assert.equal((await h.rpc('switchDirectory',{dataDir:temp(),mode:'copy',expectedToken:state.token})).success,false);
  release();assert.equal((await pending).isError,false);
  settings.network.bindings[0].readTool='mcp__two__read';assert.equal((await h.rpc('save',{settings,expectedToken:state.token})).success,true);
  assert.equal((await h.call('kb_web_read',{url:'https://example.com'})).value.source.content,'two');
});
test('已选路径消失时不会退回默认目录或创建空库',()=>{
  const anchor=temp();const data=new DataLocation(anchor);const target=temp();data.switch(target,'copy');data.current.store.close();
  // A stale pointer can arise when a removable disk is unavailable.
  const fsPath=join(anchor,'location.json');
  const original=JSON.parse(readFileSync(fsPath));
  const pointer={...original,dataDir:join(target,'missing')};
  // This edits only the isolated fixture's pointer, never a user's data.
  return import('node:fs').then(({writeFileSync})=>{writeFileSync(fsPath,JSON.stringify(pointer));assert.throws(()=>new DataLocation(anchor),/不会自动创建空库/);assert.equal(existsSync(pointer.dataDir),false);});
});
