import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fixture,temp } from './helpers.js';
import { KnowledgeStore } from '../src/store.js';
import { AnswerIndex } from '../src/answers.js';
import { AnswerReferences } from '../src/client/answer-references.js';

test('导航隔离、去重、完整分页与独立存储，重开仍接续编号',t=>{
  const path=join(temp(),'knowledge.sqlite');let store=new KnowledgeStore(path);t.after(()=>store.close());
  let answers=new AnswerIndex(store);const initial=store.revision();
  const text='讲解 A。'.repeat(3000);const question='原问题'.repeat(1000);
  assert.equal(answers.record('one','m1',question,text).number,1);
  assert.equal(answers.record('one','m1','重复事件','替换正文').number,1);
  assert.equal(answers.record('two','m1','B？','讲解 B').number,1);
  assert.equal(answers.record('one','m2','C？','讲解 C').number,2);
  assert.equal(answers.get('three',{number:1}).found,false);
  let result='',offset=0;
  do {const page=answers.get('one',{number:1,offset});result+=page.text;offset=page.nextOffset;}while(offset!==null);
  assert.equal(result,text);assert.equal(answers.get('one',{number:1,part:'question'}).text,question);
  assert.deepEqual(answers.list('one',{query:'C'}).items.map(x=>x.number),[2]);
  const list=answers.list('one',{limit:1});assert.equal(list.total,2);assert.equal(list.nextOffset,1);
  assert.deepEqual(answers.labels('two',['m1','m2']).map(x=>x.number),[1]);
  assert.equal(store.captures().length,0);assert.equal(store.learningGet().total,0);assert.equal(store.revision(),initial);
  store.close();store=new KnowledgeStore(path);answers=new AnswerIndex(store);
  assert.equal(answers.record('one','m3','D？','讲解 D').number,3);assert.equal(answers.get('one',{number:1}).questionLength,question.length);
});

test('非法导航输入不分配编号；存储失败事务回滚',t=>{
  const {store}=fixture(t);const index=new AnswerIndex(store);
  assert.throws(()=>index.record('s','m','q',''),/不能为空/);
  assert.throws(()=>index.get('s',{number:1.5}),/整数/);
  assert.throws(()=>index.list('s',{limit:0}),/整数/);
  const put=store.put.bind(store);store.put=(kind,...args)=>{if(kind==='answer')throw new Error('disk failure');return put(kind,...args);};
  assert.throws(()=>index.record('s','m','q','a'),/disk/);store.put=put;
  assert.equal(index.record('s','m','q','a').number,1);
});

test('可见回答批量查询、换库清缓存、失败降级、卸载忽略迟到结果',async()=>{
  const calls=[];let namespace='first';let failed=false;
  const surface=new AnswerReferences('s',async args=>{calls.push(args);if(failed)throw new Error('offline');return {namespace,items:args.messageIds.filter(id=>namespace==='first'||id==='m1').map((messageId,i)=>({messageId,label:`#${i+1}`}))};});
  const stop1=surface.subscribe('m1',()=>{});const stop2=surface.subscribe('m2',()=>{});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(calls.length,1);assert.deepEqual(calls[0].messageIds,['m1','m2']);
  assert.equal(surface.snapshot('m2'),'#2');namespace='second';await surface.refresh();assert.equal(surface.snapshot('m2'),null);
  failed=true;assert.equal(await surface.refresh(),undefined);assert.equal(surface.snapshot('m1'),null);
  stop1();stop2();assert.equal(surface.timer,null);surface.dispose();
  let resolveFetch;const late=new AnswerReferences('s',()=>new Promise(resolve=>{resolveFetch=resolve;}));
  late.subscribe('m',()=>{});await new Promise(resolve=>setImmediate(resolve));late.dispose();resolveFetch({namespace:'old',items:[{messageId:'m',label:'#99'}]});
  await new Promise(resolve=>setImmediate(resolve));assert.equal(late.snapshot('m'),null);
});
