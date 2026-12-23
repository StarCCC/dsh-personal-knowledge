import { mkdirSync, mkdtempSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Service } from '@deepseek-ai/cordis';
import { ToolRuntime } from '@deepseek-ai/dsh-tools';
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline';
import { SystemPrompt } from '@deepseek-ai/dsh-system-prompt';
import { KnowledgeStore } from '../src/store.js';

export function temp() { const root=resolve('.tmp/tests');mkdirSync(root,{recursive:true});return mkdtempSync(join(root,'case-')); }
export function fixture(t) { const dir=temp();const store=new KnowledgeStore(join(dir,'knowledge.sqlite'));t.after(()=>store.close());return {dir,store}; }

// SystemPrompt 0.3 reads its committed sections from a Session projection. The
// plugin tests only need the prompt registry and section API, so an in-memory
// empty projection is enough and avoids mounting the whole Session stack.
class EmptyProjections extends Service {
  constructor(ctx) { super(ctx,'sessionProjections'); }
  async register() {
    return { stateOf: () => ({ sections: [], complete: false, needsRebuild: false }) };
  }
}

export async function hostTools(ctx) {
  await ctx.plugin(EmptyProjections);
  await ctx.plugin(SystemPrompt);
  await ctx.plugin(ToolRuntime);
  ctx.tools.setRoot(new NativeToolRegistry('KB test tool registry'));
}

// DSH 0.3 accepts raw model tool-call blocks. Convert one programmatic call to
// that shape and unwrap its result for the existing test assertions.
export async function toolCall(ctx,name,args={},agent=undefined,signal=new AbortController().signal) {
  const callId=randomUUID();
  const batch=await ctx.tools.execute({calls:[{type:'tool-call',id:callId,name,arguments:JSON.stringify(args)}],agent,signal});
  return batch.results.find(row=>row.callId===callId)?.result;
}
export const node=(id,title,extra={})=>({id,expectedRevision:0,kind:'knowledge',title,summary:title,body:`${title}的完整知识。`,aliases:[],sourceIds:[],status:'draft',...extra});
export const edge=(from,to,type='contains',extra={})=>({id:`new:${from}-${to}-${type}`,expectedRevision:0,from,to,type,context:'组织关系',sourceIds:[],remove:false,...extra});
export const plan=(capture,ns,extra={})=>({reason:'测试整理',nodes:ns,relations:[],merges:[],decisions:capture?[{captureId:capture.id,disposition:'incorporated',nodeIds:ns.map(n=>n.id),reason:'整理内容'}]:[],resolvedIssueIds:[],...extra});
export function seed(store,ns,extra={}) {
  const c=store.capture({title:'材料',content:JSON.stringify(ns)});
  const j=store.startJob({model:'test-model',provider:'test'});
  const result=store.applyPlan(j.id,plan(c,ns,extra));return result;
}
