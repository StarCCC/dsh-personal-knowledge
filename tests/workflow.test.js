import test from 'node:test';
import assert from 'node:assert/strict';
import { Maintenance,PLAN_SCHEMA,OUTPUT_SCHEMA } from '../src/workflow.js';
import { Settings } from '../src/settings.js';
import { validateJsonSchemaValue,assertObjectJsonSchema } from '@deepseek-ai/dsh-tools';
import { fixture,node,plan } from './helpers.js';

function setup(t,startActivation) {
  const f=fixture(t);const settings=new Settings(f.dir);const next=settings.get();next.maintenance.provider='test';next.maintenance.model='separate-model';settings.update(next);
  const workers=new Map();const maintenance=new Maintenance({subagents:{startActivation}},f.store,settings,workers);
  return {...f,settings,workers,maintenance,exec:{agent:{id:'parent'},signal:new AbortController().signal}};
}
test('独立模型路由、结构化结果提交和后台任务完成',async t=>{
  let resolve;let received;const f=setup(t,async spec=>{received=spec;return {childId:spec.childId,result:new Promise(r=>resolve=r),dispose:async()=>{}};});
  const c=f.store.capture({title:'材料',content:'知识'});const started=await f.maintenance.start(f.exec);
  assert.equal(received.agentOptions.model,'separate-model');assert.equal(received.delivery,'caller');assert.ok(f.workers.has(received.childId));
  const output=plan(c,[node('new:a','知识 A')]);assert.deepEqual(validateJsonSchemaValue(PLAN_SCHEMA,output),[]);
  const done=f.maintenance.tasks.get(started.id).done;resolve({stopReason:'completed',structured:output});await done;
  assert.equal(f.store.job(started.id).status,'succeeded');assert.equal(f.store.objects('knowledge').length,1);assert.equal(f.workers.size,0);
});
test('启动失败、模型失败、无效计划不改写知识和待整理材料',async t=>{
  for(const outcome of ['startup','model','invalid']) {
    const f=setup(t,async spec=>{
      if(outcome==='startup')throw new Error('提供方不可用');
      return {childId:spec.childId,result:Promise.resolve(outcome==='model'?{stopReason:'error',diagnostic:'模型失败'}:{stopReason:'completed',structured:{reason:'无效',decisions:[]}}),dispose:async()=>{}};
    });
    f.store.capture({title:'材料',content:outcome});const started=await f.maintenance.start(f.exec);
    if(f.maintenance.tasks.get(started.id))await f.maintenance.tasks.get(started.id).done;
    assert.equal(f.store.job(started.id).status,'failed');assert.equal(f.store.captures('pending').length,1);assert.equal(f.store.revision(),0);
  }
});
test('取消迟到的有效模型结果也不能提交',async t=>{
  let resolve;let proposal;const f=setup(t,async spec=>({childId:spec.childId,result:new Promise(r=>resolve=r),dispose:async()=>resolve({stopReason:'completed',structured:proposal})}));
  const c=f.store.capture({title:'材料',content:'知识'});proposal=plan(c,[node('new:a','知识')]);
  const started=await f.maintenance.start(f.exec);await f.maintenance.cancel(started.id);
  assert.equal(f.store.job(started.id).status,'cancelled');assert.equal(f.store.revision(),0);assert.equal(f.store.captures('pending').length,1);
});
test('卸载在启动中发生时，等待任务收束再关闭数据库',async t=>{
  const f=setup(t,spec=>new Promise((_resolve,reject)=>spec.signal.addEventListener('abort',()=>reject(new Error('启动取消')),{once:true})));
  f.store.capture({title:'材料',content:'知识'});
  const starting=f.maintenance.start(f.exec);await f.maintenance.close();
  const outcome=await starting;assert.equal(outcome.status,'cancelled');assert.equal(f.maintenance.tasks.size,0);assert.equal(f.store.captures('pending').length,1);
});

test('业务失败反馈给修复子模型，共用预算，明确传递推理强度并保留每次方案',async t=>{
  const specs=[];let f;let c;
  f=setup(t,async spec=>{
    specs.push(spec);const n=specs.length;
    if(n===2){const batch=f.store.batch(f.workers.get(spec.childId).jobId);assert.equal(batch.repairProposal.validation.valid,false);assert.match(batch.repairProposal.validation.errors[0].message,/sourceIds/);}
    return {result:Promise.resolve({stopReason:'completed',structured:plan(c,[node('new:a','A',n===1?{sourceIds:['typo'],status:'sourced'}:{})])}),dispose:async()=>{}};
  });
  const settings=f.settings.get();settings.maintenance.reasoningEffort='low';f.settings.update(settings);
  c=f.store.capture({title:'A',content:'材料'});const started=await f.maintenance.start(f.exec);await f.maintenance.tasks.get(started.id)?.done;
  const job=f.store.job(started.id);assert.equal(job.status,'succeeded');assert.equal(job.attempts.length,2);assert.equal(job.configuration.reasoningEffort,'low');
  assert.ok(specs.every(s=>s.agentOptions.reasoningEffort==='low'));assert.equal(f.store.objects('proposal').length,2);assert.equal(f.store.history().length,1);assert.equal(f.workers.size,0);
});

test('max-tokens 自动缩批不提高 Token 上限，未选入重试批次的材料继续保留',async t=>{
  let calls=0;let f;
  f=setup(t,async spec=>{
    calls++;const batch=f.store.batch(f.workers.get(spec.childId).jobId);
    if(calls===1)return {result:Promise.resolve({stopReason:'max-tokens'}),dispose:async()=>{}};
    assert.equal(batch.captures.length,1);assert.equal(spec.agentOptions.maxTokens,12000);
    return {result:Promise.resolve({stopReason:'completed',structured:plan(batch.captures[0],[node('new:a','A')])}),dispose:async()=>{}};
  });
  f.store.capture({title:'A',content:'A'});f.store.capture({title:'B',content:'B'});
  const started=await f.maintenance.start(f.exec);await f.maintenance.tasks.get(started.id)?.done;
  assert.equal(f.store.job(started.id).status,'succeeded');assert.equal(f.store.captures('pending').length,1);assert.equal(calls,2);
});

test('预检方案 ID 可完成提交，schema 支持计划和 ID 且满足对象根约束',async t=>{
  let f;
  f=setup(t,async spec=>{
    const jobId=f.workers.get(spec.childId).jobId;const batch=f.store.batch(jobId);
    const proposed=plan(batch.captures[0],[node('new:a','A')]);
    const saved=f.store.put('proposal',{jobId,plan:proposed});
    return {result:Promise.resolve({stopReason:'completed',structured:{result:{proposalId:saved.id}}}),dispose:async()=>{}};
  });
  f.store.capture({title:'A',content:'A'});const started=await f.maintenance.start(f.exec);await f.maintenance.tasks.get(started.id)?.done;
  assert.equal(f.store.job(started.id).status,'succeeded');
  assert.doesNotThrow(()=>assertObjectJsonSchema(OUTPUT_SCHEMA));
  assert.deepEqual(validateJsonSchemaValue(OUTPUT_SCHEMA,{result:{proposalId:'id'}}),[]);
  assert.deepEqual(validateJsonSchemaValue(OUTPUT_SCHEMA,{result:plan(null,[])}),[]);
  assert.notEqual(validateJsonSchemaValue(OUTPUT_SCHEMA,{other:'id'}).length,0);
  await assert.rejects(f.maintenance.start(f.exec,{retryOf:started.id}),/仅可重试/);
});

test('重复失败最多三次，跨任务方案拒绝提交，重试期间取消不写入迟到结果',async t=>{
  let count=0;let first;
  first=setup(t,async()=>{count++;return {result:Promise.resolve({stopReason:'completed',structured:{result:{proposalId:'foreign'}}}),dispose:async()=>{}};});
  first.store.capture({title:'A',content:'A'});
  const fake=first.store.put('proposal',{jobId:'other-job',plan:plan(null,[])});
  first.maintenance.ctx.subagents.startActivation=async()=>{count++;return {result:Promise.resolve({stopReason:'completed',structured:{result:{proposalId:fake.id}}}),dispose:async()=>{}};};
  let started=await first.maintenance.start(first.exec);await first.maintenance.tasks.get(started.id)?.done;
  assert.equal(first.store.job(started.id).status,'failed');assert.equal(first.store.revision(),0);assert.match(first.store.job(started.id).error,/当前整理任务/);
  count=0;first.maintenance.ctx.subagents.startActivation=async()=>{count++;return {result:Promise.resolve({stopReason:'max-tokens'}),dispose:async()=>{}};};
  started=await first.maintenance.start(first.exec);await first.maintenance.tasks.get(started.id)?.done;
  assert.equal(count,3);assert.equal(first.store.job(started.id).status,'failed');assert.equal(first.store.captures('pending').length,1);

  let secondReady;const secondStarted=new Promise(r=>secondReady=r);let resolve;let n=0;let capture;
  const f=setup(t,async spec=>{
    n++;
    if(n===1)return {result:Promise.resolve({stopReason:'max-tokens'}),dispose:async()=>{}};
    const activation={result:new Promise(r=>resolve=r),dispose:async()=>resolve({stopReason:'completed',structured:plan(capture,[node('new:a','A')])})};
    spec.signal.addEventListener('abort',()=>void activation.dispose(),{once:true});secondReady();return activation;
  });
  capture=f.store.capture({title:'A',content:'A'});started=await f.maintenance.start(f.exec);await secondStarted;
  await f.maintenance.cancel(started.id);assert.equal(f.store.job(started.id).status,'cancelled');assert.equal(f.store.revision(),0);assert.equal(f.workers.size,0);
});

test('失败方案在库已变化后重新交给模型，未采用方案不被直接套用',async t=>{
  let f;let calls=0;
  f=setup(t,async spec=>{
    calls++;const batch=f.store.batch(f.workers.get(spec.childId).jobId);
    if(calls===1)return {result:Promise.resolve({stopReason:'completed',structured:plan(batch.captures[0],[node('new:bad','A',{sourceIds:['bad']})])}),dispose:async()=>{}};
    assert.ok(batch.repairProposal);assert.equal(batch.job.baseRevision,1);
    const existing=f.store.objects('knowledge')[0];
    return {result:Promise.resolve({stopReason:'completed',structured:plan(null,[],{decisions:[{captureId:batch.captures[0].id,disposition:'duplicate',nodeIds:[existing.id],reason:'已有节点'}]})}),dispose:async()=>{}};
  });
  const settings=f.settings.get();settings.maintenance.maxRetries=0;f.settings.update(settings);
  const capture=f.store.capture({title:'A',content:'A'});const failed=await f.maintenance.start(f.exec);await f.maintenance.tasks.get(failed.id)?.done;
  assert.equal(f.store.job(failed.id).status,'failed');
  const manual=f.store.startJob({});f.store.applyPlan(manual.id,plan(capture,[node('new:a','A')],{decisions:[{captureId:capture.id,disposition:'deferred',nodeIds:[],reason:'稍后核验'}]}));
  const retried=await f.maintenance.start(f.exec,{retryOf:failed.id});await f.maintenance.tasks.get(retried.id)?.done;
  assert.equal(f.store.job(retried.id).status,'succeeded');assert.equal(f.store.objects('knowledge').length,1);assert.equal(f.store.job(retried.id).retryOf,failed.id);
});
