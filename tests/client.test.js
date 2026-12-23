import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { JSDOM } from 'jsdom';
import * as React from 'react';
import { Context,Service } from '@deepseek-ai/cordis';
import { defineTool } from '@deepseek-ai/dsh-tools';
import TypertRegistry from '@deepseek-ai/dsh-typert-registry';
import { TypertGatewayService } from '@deepseek-ai/dsh-api-gateway';
import * as ClientRemote from '@deepseek-ai/dsh-api-gateway/client';
import { RemoteAccessService } from '@deepseek-ai/dsh-api-remote-access';
import * as plugin from '../src/dsh.js';
import { fromDraft,toDraft } from '../src/client/form.js';
import { DEFAULT_SETTINGS } from '../src/settings.js';
import { temp,hostTools } from './helpers.js';
import { ConfigurationPage } from '../src/client/page.js';
import { zh } from '../src/client/locales.js';

test('浏览器构建产物：注册两个配置入口，真实 React 表单经 DSH 0.3 Client Remote/Gateway 保存与切换',async t=>{
  const host=new Context();await hostTools(host);
  await host.plugin(TypertRegistry);await host.plugin(RemoteAccessService);await host.plugin(TypertGatewayService,{});
  let handle;await host.plugin({...plugin,apply(c,config){handle=plugin.apply(c,config);}},{dataDir:temp()});
  for(const [name,parameters,body] of [
    ['mcp__web__fetch',{url:{type:'string',required:true}},{data:{markdown:'用于配置页测试的真实正文结构'}}],
    ['mcp__web__search',{query:{type:'string',required:true}},{results:[{url:'https://example.com',title:'测试结果',snippet:'摘要'}]}],
  ])host.tools.register(defineTool({name,description:'UI probe',parameters,output:{schema:{type:'json'},render:(_a,v)=>[{type:'text',text:JSON.stringify(v)}]},execute:async()=>({content:[{type:'text',text:JSON.stringify(body)}]})}));
  const peer={id:'browser-owner',ctx:host,principal:{kind:'owner'},signal:new AbortController().signal,interactions:'none'};
  const client=new Context();const registrations=[];
  class Connection extends Service {
    constructor(ctx){super(ctx,'connection');this.interactions='none';this.isLoopback=true;this.generation={getSnapshot:()=>undefined,subscribe:()=>()=>{}};
      this.rpc={open:()=>undefined,call:async(_path,endpoint,payload,signal)=>{
        const [namespace,method]=endpoint.split('/');
        try{return {ok:true,value:await host.typertGateway.invoke({namespace,method,args:payload.args,peer,signal})};}
        catch(error){return {ok:false,error:{code:error.code||'gateway/internal',message:error.message}};}
      }};
    }
  }
  class Slots extends Service {
    constructor(ctx){super(ctx,'slots');}
    inject(_name,fn){return this.ctx.effect(fn);}
    register(options,component){const row={options,component};registrations.push(row);return ()=>{registrations.splice(registrations.indexOf(row),1);};}
  }
  class Locale extends Service {
    constructor(ctx){super(ctx,'locale');this.dict={};this.snapshot={active:'zh',revision:0};this.listeners=new Set();}
    register(ns,dict){this.dict[ns]=dict;return()=>{delete this.dict[ns];};}
    bind(ns){return key=>this.dict[ns]?.[this.snapshot.active]?.[key]||key;}
    getSnapshot(){return this.snapshot;}
    subscribe(fn){this.listeners.add(fn);return()=>this.listeners.delete(fn);}
  }
  await client.plugin(TypertRegistry);await client.plugin(Connection);await client.plugin(Slots);await client.plugin(Locale);await client.plugin(ClientRemote);
  const dom=new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>',{url:'https://localhost/'});
  globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.HTMLElement=dom.window.HTMLElement;
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  let artifact;dom.window.__ModuleLoader__={load(def){assert.equal(def.id,'dsh-personal-knowledge');artifact=def.factory(name=>{assert.equal(name,'react');return React;});}};
  runInThisContext(readFileSync('dist/client.js','utf8'),{filename:'dist/client.js'});
  const fiber=await client.plugin(artifact);
  assert.deepEqual(registrations.filter(r=>r.options.name.startsWith('plugins.')).map(r=>[r.options.name,r.options.key]),[
    ['plugins.bundle.config','dsh-personal-knowledge'],['plugins.row.config','dsh-personal-knowledge#personal-knowledge'],
  ]);
  const {createRoot}=await import('react-dom/client');const root=createRoot(document.getElementById('root'));
  t.after(async()=>{await React.act(async()=>root.unmount());await client.fiber.dispose();await host.fiber.dispose();dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
  await React.act(async()=>root.render(React.createElement(registrations[0].component,{view:'page'})));
  assert.equal(document.querySelectorAll('section').length,3);
  assert.equal(document.querySelector('form').parentElement.className,'kb-config');
  assert.ok(document.body.textContent.includes('整理模型'));assert.ok(document.body.textContent.includes('外部知识来源'));assert.ok(document.body.textContent.includes('当前使用'));
  const input=label=>[...document.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent===label)?.querySelector('input,textarea');
  const click=async label=>{const button=[...document.querySelectorAll('button')].find(b=>b.textContent===label);assert.ok(button,label);assert.equal(button.disabled,false,label);await React.act(async()=>button.click());};
  const change=async(label,value)=>{const element=input(label);assert.ok(element,label);await React.act(async()=>{
    const prototype=element.tagName==='TEXTAREA'?dom.window.HTMLTextAreaElement.prototype:dom.window.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype,'value').set.call(element,value);element.dispatchEvent(new dom.window.Event('input',{bubbles:true}));
  });};
  await change('提供方 ID','configured-provider');await change('模型 ID','maintenance-42');
  await click('添加 MCP 来源');await change('来源名称（唯一）','web');await change('正文读取工具','mcp__web__fetch');
  await change('搜索工具','mcp__web__search');await change('正文路径','data.markdown');
  const countsBeforeTest=handle.store.status().counts;
  assert.equal([...document.querySelectorAll('button')].find(b=>b.textContent==='测试正文').disabled,true);
  await change('测试正文 URL','https://example.com');await click('测试正文');
  assert.ok(document.body.textContent.includes('正文已成功提取'));assert.ok(document.body.textContent.includes('提取正文字符数'));
  assert.equal(handle.settings.get().network.bindings.length,0);assert.equal(input('模型 ID').value,'maintenance-42');
  await change('测试搜索词','公开主题');await click('测试搜索');assert.ok(document.body.textContent.includes('有效结果数: 1'));
  assert.deepEqual(handle.store.status().counts,countsBeforeTest);
  await change('搜索词参数名','wrong');assert.equal(document.body.textContent.includes('有效结果数: 1'),false);
  await click('测试搜索');assert.ok(document.body.textContent.includes('参数与工具 schema 不匹配'));
  await change('搜索词参数名','query');
  await click('保存并立即生效');assert.equal(handle.settings.get().maintenance.model,'maintenance-42');assert.equal(handle.settings.get().network.bindings[0].readTool,'mcp__web__fetch');
  assert.ok(document.body.textContent.includes('已保存并生效'));
  await click('添加 DSH 内置联网');await click('保存并立即生效');
  assert.equal(handle.settings.get().network.bindings[1].searchTool,'web_search');
  assert.equal(handle.settings.get().network.bindings[1].readTool,'web_fetch');
  // An out-of-date page retains its draft when a tool changed the same configuration.
  await change('模型 ID','my-unsaved-draft');const external=handle.settings.get();external.maintenance.model='changed-elsewhere';handle.settings.update(external);
  await click('保存并立即生效');assert.ok(document.querySelector('[role="alert"]')?.textContent.includes('另一页面'));
  assert.equal(input('模型 ID').value,'my-unsaved-draft');assert.equal(handle.settings.get().maintenance.model,'changed-elsewhere');
  await click('重新读取（放弃未保存设置）');assert.equal(input('模型 ID').value,'changed-elsewhere');
  const target=temp();await change('目标目录（绝对路径）',target);assert.equal(document.querySelector('form').contains(input('目标目录（绝对路径）')),false);
  await click('应用目录切换');assert.equal(handle.configuration.snapshot().dataDir,target);assert.ok(document.body.textContent.includes('数据目录已切换'));
  const reference=registrations.find(row=>row.options.name==='conversation.chat.assistant-actions');assert.ok(reference);
  handle.answers.record('learning','a1','讲 A','A 的完整讲解');handle.answers.record('learning','a2','讲 B','B 的讲解');
  const props={...reference.options.inject('learning'),messageId:'a2',t:client.locale.bind('personalKnowledge')};
  let copied;Object.defineProperty(dom.window.navigator,'clipboard',{value:{writeText:async text=>{copied=text;}}});
  await React.act(async()=>{root.render(React.createElement(reference.component,props));});
  assert.ok(document.body.textContent.includes('#02 · 复制引用'));
  await click('#02 · 复制引用');assert.equal(copied,'#02');assert.ok(document.body.textContent.includes('已复制'));
  await React.act(async()=>root.render(React.createElement(reference.component,{...props,messageId:'not-recorded'})));
  assert.equal(document.body.textContent,'');
  await React.act(async()=>root.unmount());await fiber.dispose();assert.equal(registrations.length,0);
});

test('MCP 表单保留高级字段、数值转换、拒绝无效 JSON 与非对象参数',()=>{
  const settings=structuredClone(DEFAULT_SETTINGS);settings.network.bindings=[{id:'a',searchTool:'mcp__a__search',searchArgs:{count:5},resultsPath:'structuredContent.results',snippetKey:'description'}];
  const draft=toDraft(settings);draft.maintenance.batchSize='12';draft.network.bindings[0].searchArgs='{"count":8}';
  const result=fromDraft(draft);assert.equal(result.maintenance.batchSize,12);assert.equal(result.network.bindings[0].searchArgs.count,8);assert.equal(result.network.bindings[0].snippetKey,'description');
  draft.network.bindings[0].searchArgs='bad';assert.throws(()=>fromDraft(draft));draft.network.bindings[0].searchArgs='[]';assert.throws(()=>fromDraft(draft),/JSON object/);
});

test('模型选择保持显示：保存、刷新列表顺序、重新读取后按 provider/model 回显；手填仍可用',async t=>{
  const dom=new JSDOM('<div id="root"></div>');globalThis.window=dom.window;globalThis.document=dom.window.document;globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  let state={settings:structuredClone(DEFAULT_SETTINGS),token:'a',mcpTools:[],externalTools:[],subagentsAvailable:true};
  let reversed=false;
  const api={state:async()=>structuredClone(state),save:async request=>{state={...state,settings:request.settings};return structuredClone(state);},
    models:async()=>({ok:true,value:{groups:[{id:'provider',name:'Provider',models:(reversed?[{id:'b',name:'Beta'},{id:'a',name:'Alpha'}]:[{id:'a',name:'Alpha'},{id:'b',name:'Beta'}]).map(m=>({...m,reasoning:{efforts:[{id:'low',name:'低'},{id:'high',name:'高'}]}}))}]}})};
  const locale={subscribe:()=>()=>{},getSnapshot:()=>0,bind:()=>key=>zh[key]||key};
  const {createRoot}=await import('react-dom/client');const root=createRoot(document.getElementById('root'));
  t.after(async()=>{await React.act(async()=>root.unmount());dom.window.close();delete globalThis.IS_REACT_ACT_ENVIRONMENT;});
  await React.act(async()=>root.render(React.createElement(ConfigurationPage,{api,locale})));
  const select=()=>document.querySelector('select');const key=JSON.stringify(['provider','b']);
  await React.act(async()=>{select().value=key;select().dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  assert.equal(select().value,key);assert.match(select().selectedOptions[0].textContent,/Beta/);
  const effort=()=>[...document.querySelectorAll('label')].find(l=>l.querySelector('span')?.textContent==='整理推理强度').querySelector('select');
  assert.equal(effort().options.length,3);
  await React.act(async()=>{effort().value='low';effort().dispatchEvent(new dom.window.Event('change',{bubbles:true}));});
  const click=async text=>React.act(async()=>[...document.querySelectorAll('button')].find(b=>b.textContent===text).click());
  await click('保存并立即生效');assert.equal(state.settings.maintenance.model,'b');assert.equal(select().value,key);assert.equal(state.settings.maintenance.reasoningEffort,'low');
  reversed=true;await click('刷新模型与工具列表');assert.equal(select().value,key);assert.match(select().selectedOptions[0].textContent,/Beta/);
  await click('重新读取（放弃未保存设置）');assert.equal(select().value,key);assert.equal(effort().value,'low');
  await React.act(async()=>{select().value='';select().dispatchEvent(new dom.window.Event('change',{bubbles:true}));});assert.equal(select().value,'');
  state.settings.maintenance.model='custom-model';await click('重新读取（放弃未保存设置）');assert.equal(select().value,'');
  assert.ok([...document.querySelectorAll('input')].some(i=>i.value==='custom-model'));
});
