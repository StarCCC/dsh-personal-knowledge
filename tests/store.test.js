import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { KnowledgeStore } from '../src/store.js';
import { migrations, openDatabase } from '../src/database.js';
import { fixture,temp,node,edge,plan,seed } from './helpers.js';

test('重装保持知识、来源、学习记录、配置外的数据与 ID；备份可独立打开',t=>{
  const {store,dir}=fixture(t);
  const source=store.source({url:'https://example.com/a',title:'公开资料',content:'原始正文',provider:'test'});
  assert.equal(store.source({url:source.url,title:source.title,content:source.content,provider:'test'}).id,source.id);
  const saved=seed(store,[node('new:a','知识 A',{sourceIds:[source.id],status:'sourced'})]);const id=saved.idMapping['new:a'];
  store.learningRecord({nodeId:id,type:'recall',evidence:'用户原话',assessment:'partial'},'s','call1');
  const backup=store.backup();store.close();
  const reopened=new KnowledgeStore(join(dir,'knowledge.sqlite'));t.after(()=>reopened.close());
  assert.equal(reopened.read(id).sources[0].content,'原始正文');assert.equal(reopened.learningGet(id).records.length,1);
  assert.equal(reopened.history(id).length,1);
  const copy=new DatabaseSync(backup.path,{readOnly:true});assert.equal(copy.prepare('PRAGMA quick_check').get().quick_check,'ok');copy.close();
});
test('跨领域目录、多归属、前置关系、别名查询和深度视图',t=>{
  const {store}=fixture(t);
  const r=seed(store,[node('new:t','编程',{kind:'topic',body:''}),node('new:u','数学',{kind:'topic',body:''}),
    node('new:a','概率',{aliases:['probability']}),node('new:b','概率算法')],{relations:[edge('new:t','new:b'),edge('new:u','new:a'),edge('new:u','new:b'),edge('new:a','new:b','prerequisite')]});
  const a=r.idMapping['new:a'];const b=r.idMapping['new:b'];
  assert.equal(store.search({query:'probability'}).results[0].id,a);
  assert.equal(store.view({depth:1}).outline.every(x=>x.expandable),true);
  assert.equal(store.view({mode:'neighbors',scopeId:b}).relations.length,3);
  assert.equal(store.view({depth:2}).displayedOccurrences,5);
});
test('无效来源、版本冲突、层级循环均原子回滚，待整理材料不丢失',t=>{
  const {store}=fixture(t);const c=store.capture({title:'材料',content:'内容'});const j=store.startJob({});
  for(const bad of [
    plan(c,[node('new:a','A',{sourceIds:['not-a-source'],status:'sourced'})]),
    plan(c,[node('new:a','A',{expectedRevision:99})]),
    plan(c,[node('new:a','A',{kind:'topic'}),node('new:b','B',{kind:'topic'})],{relations:[edge('new:a','new:b'),edge('new:b','new:a')]})
  ]) {
    assert.throws(()=>store.applyPlan(j.id,bad));assert.equal(store.revision(),0);assert.equal(store.objects('topic').length+store.objects('knowledge').length,0);
    assert.equal(store.captures('pending').length,1);assert.equal(store.history().length,0);
  }
});
test('归并保留旧 ID、来源、学习记录、关系与变更前后，重复提交幂等',t=>{
  const {store}=fixture(t);const s1=store.source({url:'https://example.com/1',title:'1',content:'来源1',provider:'test'});
  const s2=store.source({url:'https://example.com/2',title:'2',content:'来源2',provider:'test'});
  const r=seed(store,[node('new:t','主题',{kind:'topic'}),node('new:a','概念 A',{sourceIds:[s1.id]}),node('new:b','A 的别名',{sourceIds:[s2.id]})],
    {relations:[edge('new:t','new:a'),edge('new:t','new:b')]});
  const a=r.idMapping['new:a'];const b=r.idMapping['new:b'];
  store.learningRecord({nodeId:b,type:'self-report',evidence:'用户说了解'},'s','call');
  const issue=store.issue({targetId:b,description:'与 A 重复'},'s');
  const job=store.startJob({});const target=store.read(a);
  const proposal=plan(null,[node(a,'概念 A',{expectedRevision:target.revision,body:'合并后的完整知识',sourceIds:[s1.id,s2.id]})],{merges:[{from:b,to:a,reason:'同义同范围'}],resolvedIssueIds:[issue.id]});
  Object.freeze(proposal);const saved=store.applyPlan(job.id,proposal);
  assert.equal(store.read(b).id,a);assert.equal(store.read(b).sources.length,2);assert.equal(store.get(b).redirectTo,a);
  assert.equal(store.learningGet(a).records.length,1);assert.equal(store.openIssues(a).length,0);assert.equal(store.objects('relation').length,1);
  assert.equal(store.history(a)[0].operations.some(x=>x.id===a&&x.before&&x.after),true);
  assert.equal(store.applyPlan(job.id,proposal).duplicate,true);assert.equal(store.revision(),saved.revision);
});
test('材料去重、每条材料处理决定验证、deferred 保留、重启中断任务可重试',t=>{
  const {store,dir}=fixture(t);const args={title:'A',content:'同一材料'};const c=store.capture(args);
  assert.equal(store.capture(args).id,c.id);assert.equal(store.capture(args).duplicate,true);
  const job=store.startJob({});assert.equal(store.startJob({}).id,job.id);
  assert.throws(()=>store.applyPlan(job.id,plan(null,[])),/每条材料/);
  store.applyPlan(job.id,plan(c,[],{decisions:[{captureId:c.id,disposition:'deferred',nodeIds:[],reason:'缺少证据'}]}));
  assert.equal(store.captures('pending').length,1);assert.equal(store.job(job.id).status,'partial');
  const interrupted=store.startJob({});store.close();
  const next=new KnowledgeStore(join(dir,'knowledge.sqlite'));t.after(()=>next.close());
  assert.equal(next.job(interrupted.id).status,'interrupted');assert.notEqual(next.startJob({}).id,interrupted.id);assert.equal(next.captures('pending').length,1);
});
test('数据目录排他锁、未来格式拒绝写入、未知数据库保护',t=>{
  const {store,dir}=fixture(t);assert.throws(()=>new KnowledgeStore(join(dir,'knowledge.sqlite')),/已由进程/);
  store.close();const raw=new DatabaseSync(join(dir,'knowledge.sqlite'));raw.exec('PRAGMA user_version=999');raw.close();
  const before=readFileSync(join(dir,'knowledge.sqlite'));
  assert.throws(()=>new KnowledgeStore(join(dir,'knowledge.sqlite')),/高于插件支持/);
  assert.deepEqual(readFileSync(join(dir,'knowledge.sqlite')),before);
  const other=join(temp(),'unknown.sqlite');const db=new DatabaseSync(other);db.exec('CREATE TABLE valuable (x TEXT); INSERT INTO valuable VALUES (\'keep\')');db.close();
  assert.throws(()=>new KnowledgeStore(other),/不属于此插件/);
});
test('升级前备份，迁移失败事务回滚，成功升级后旧版拒绝打开',()=>{
  const dir=temp();const path=join(dir,'knowledge.sqlite');let handle=openDatabase(path);handle.db.exec("INSERT INTO metadata VALUES ('keep','yes')");handle.close();
  assert.throws(()=>openDatabase(path,{migrations:[...migrations,{version:2,up(db){db.exec('CREATE TABLE future (x TEXT)');throw new Error('模拟故障');}}]}),/模拟故障/);
  handle=openDatabase(path);assert.equal(handle.db.prepare("SELECT value FROM metadata WHERE key='keep'").get().value,'yes');assert.equal(handle.db.prepare("SELECT name FROM sqlite_master WHERE name='future'").get(),undefined);handle.close();
  assert.equal(readdirSync(join(dir,'backups')).length,1);
  handle=openDatabase(path,{migrations:[...migrations,{version:2,up(db){db.exec('CREATE TABLE future (x TEXT)');}}]});assert.ok(handle.backupPath);handle.close();
  assert.throws(()=>openDatabase(path),/高于插件支持/);
});

test('无节点学习记录保存、明确关联、多节点查询、归并及重装后保留原始证据',t=>{
  const {store,dir}=fixture(t);
  const record=store.learningRecord({concept:'Java GC 可达性',type:'self-report',evidence:'我不理解提前回收',explanation:'待核验的讲解'},'session','receipt');
  assert.equal(record.bindingStatus,'pending');assert.equal(record.nodeId,null);
  assert.equal(store.learningRecord({},'session','receipt').id,record.id);
  const capture=store.capture({title:'GC',content:'可达性材料'});
  store.attachLearningCapture([record.id],capture.id,'session');
  const job=store.startJob({});assert.deepEqual(job.learningIds,[record.id]);
  const draft=plan(capture,[node('new:a','可达性'),node('new:b','对象生命周期')],{
    learningLinks:[{recordId:record.id,nodeIds:['new:a','new:b'],reason:'证据涉及两个概念'}]});
  const preview=store.validatePlan(job.id,draft);assert.equal(preview.valid,true);assert.equal(preview.summary.idMapping,undefined);
  assert.equal(store.revision(),0);assert.equal(store.get(record.id).bindingStatus,'pending');assert.equal(store.history().length,0);
  const saved=store.applyPlan(job.id,draft);const first=saved.idMapping['new:a'];const second=saved.idMapping['new:b'];
  assert.equal(store.learningGet(second).records[0].evidence,record.evidence);assert.equal(store.get(record.id).captureId,capture.id);
  const issue=store.issue({targetId:second,description:'同义归并'},'session');const mergeJob=store.startJob({});
  store.applyPlan(mergeJob.id,plan(null,[node(first,'可达性',{expectedRevision:1})],{merges:[{from:second,to:first,reason:'同义'}],resolvedIssueIds:[issue.id]}));
  assert.equal(store.learningGet(first).records.length,1);assert.equal(store.learningGet(first).records[0].explanation,'待核验的讲解');
  store.close();const reopened=new KnowledgeStore(join(dir,'knowledge.sqlite'));t.after(()=>reopened.close());
  assert.equal(reopened.learningGet(first).records[0].evidence,record.evidence);assert.equal(reopened.pendingLearning().length,0);
});

test('预检准确报告来源位置、拒绝摘要冒充正文、无任何正式写入',t=>{
  const {store}=fixture(t);const c=store.capture({title:'材料',content:'内容'});const j=store.startJob({});
  let draft=plan(c,[node('new:a','A',{status:'sourced',sourceIds:['src_typo']})]);
  let check=store.validatePlan(j.id,draft);assert.equal(check.valid,false);assert.equal(check.errors[0].path,'nodes[0].sourceIds[0]');
  const source=store.source({url:'https://example.com/a',content:'只有搜索摘要',provider:'test',format:'search-result'});
  draft.nodes[0].sourceIds=[source.id];check=store.validatePlan(j.id,draft);assert.equal(check.valid,false);assert.match(check.errors[0].message,/不能仅引用搜索摘要/);
  draft.nodes[0].kind='topic';draft.nodes[0].sourceIds=[];check=store.validatePlan(j.id,draft);assert.match(check.errors[0].message,/导航主题/);
  assert.equal(store.objects('knowledge').length,0);assert.equal(store.revision(),0);assert.equal(store.job(j.id).status,'running');assert.equal(store.captures('pending').length,1);
  assert.match(store.read(source.id).evidenceNotice,/搜索摘要/);
});

test('按字符预算选批次、任务历史分页且旧运行任务不会被最近列表遮蔽',t=>{
  const {store}=fixture(t);
  const a=store.capture({title:'A',content:'甲'.repeat(700)});store.capture({title:'B',content:'乙'.repeat(700)});
  const j=store.startJob({batchSize:8,batchChars:1000});assert.equal(j.captureIds.length,1);
  // Insert synthetic old history in a single transaction, independent of runtime ordering.
  store.transaction(()=>{for(let i=0;i<25;i++)store.db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?)').run(`old-${String(i).padStart(2,'0')}`,'failed','{}',`2030-01-${String(i+1).padStart(2,'0')}`,'2030');});
  assert.equal(store.status().jobs.length,10);assert.equal(store.status().jobCount,26);
  const page1=store.jobs({limit:10});const page2=store.jobs({limit:10,offset:10});assert.equal(page1.some(a=>page2.some(b=>b.id===a.id)),false);
  assert.equal(store.startJob({}).id,j.id);assert.equal(store.jobs({status:'running',limit:1})[0].id,j.id);
  assert.ok(a.id);
});
