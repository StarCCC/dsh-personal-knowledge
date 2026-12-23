import { DatabaseSync } from 'node:sqlite';
import { homedir } from 'node:os';
import { join,resolve } from 'node:path';
import { existsSync } from 'node:fs';

const args=process.argv.slice(2);
if(args.includes('--help')) {
  console.log('node scripts/inspect.mjs [数据目录] [--full]\n只读检查，不迁移、不更改数据。建议关闭 DSH 后运行。--full 包含正文、来源和学习记录。');
  process.exit(0);
}
const directory=resolve(args.find(x=>!x.startsWith('--'))||join(homedir(),'.dsh-kb'));
const file=join(directory,'knowledge.sqlite');
if(!existsSync(file))throw new Error(`数据文件不存在：${file}`);
const db=new DatabaseSync(file,{readOnly:true});
try {
  db.exec('BEGIN');
  const schemaVersion=db.prepare('PRAGMA user_version').get().user_version;
  if(schemaVersion!==1)throw new Error(`检查脚本支持格式 v1，当前为 v${schemaVersion}。请使用匹配版本的检查脚本。`);
  const objects=db.prepare('SELECT * FROM objects').all().map(r=>({id:r.id,kind:r.kind,revision:r.revision,createdAt:r.created_at,updatedAt:r.updated_at,...JSON.parse(r.data)}));
  const allNodes=objects.filter(n=>['topic','knowledge'].includes(n.kind));const nodes=allNodes.filter(n=>!n.redirectTo);
  const relations=objects.filter(n=>n.kind==='relation');const live=new Map(nodes.map(n=>[n.id,n]));
  const parents=new Map();const graph=new Map();const errors=[];
  for(const edge of relations) {
    if(!live.has(edge.from)||!live.has(edge.to))errors.push({type:'dangling-relation',id:edge.id});
    if(edge.type==='contains') {parents.set(edge.to,(parents.get(edge.to)??0)+1);graph.set(edge.from,[...(graph.get(edge.from)??[]),edge.to]);}
  }
  const visited=new Set();const active=new Set();
  function visit(id) {if(active.has(id)){errors.push({type:'hierarchy-cycle',id});return;}if(visited.has(id))return;active.add(id);for(const child of graph.get(id)??[])visit(child);active.delete(id);visited.add(id);}
  for(const id of graph.keys())visit(id);
  const sources=new Set(objects.filter(x=>x.kind==='source').map(x=>x.id));
  for(const n of nodes)for(const id of n.sourceIds??[])if(!sources.has(id))errors.push({type:'missing-source',nodeId:n.id,sourceId:id});
  const captures=db.prepare('SELECT * FROM captures ORDER BY created_at').all().map(r=>({id:r.id,status:r.status,createdAt:r.created_at,processedBy:r.processed_by,...JSON.parse(r.data)}));
  const jobs=db.prepare('SELECT * FROM jobs ORDER BY created_at').all().map(r=>({id:r.id,status:r.status,...JSON.parse(r.data)}));
  const changes=db.prepare('SELECT * FROM changes ORDER BY created_at').all().map(r=>({id:r.id,jobId:r.job_id,createdAt:r.created_at,...JSON.parse(r.data)}));
  const titleGroups=new Map();
  for(const n of nodes) {const key=n.title.normalize('NFKC').toLowerCase();titleGroups.set(key,[...(titleGroups.get(key)??[]),n.id]);}
  const histogram=(items,key)=>Object.fromEntries([...new Set(items.map(x=>x[key]))].map(k=>[k,items.filter(x=>x[key]===k).length]));
  const output={reportVersion:1,schemaVersion,file,checkedAt:new Date().toISOString(),
    integrity:db.prepare('PRAGMA quick_check').get().quick_check,structuralErrors:errors,
    counts:{activeKnowledge:nodes.filter(n=>n.kind==='knowledge').length,topics:nodes.filter(n=>n.kind==='topic').length,
      redirectedNodes:allNodes.length-nodes.length,sources:sources.size,relations:relations.length,captures:captures.length,changes:changes.length,learningRecords:objects.filter(x=>x.kind==='learning').length},
    captureStatus:histogram(captures,'status'),jobStatus:histogram(jobs,'status'),relationTypes:histogram(relations,'type'),
    organization:{rootIds:nodes.filter(n=>!parents.has(n.id)).map(n=>n.id),multipleParentIds:[...parents].filter(([,count])=>count>1).map(([id])=>id),
      knowledgeWithoutTopic:nodes.filter(n=>n.kind==='knowledge'&&!parents.has(n.id)).map(n=>n.id),
      sameTitleCandidates:[...titleGroups].filter(([,ids])=>ids.length>1).map(([title,ids])=>({title,ids})),
      note:'同名、无主题和节点数量仅供人工评估，不直接代表质量问题；必须结合正文、关系依据和变更前后判断。'},
    nodes:nodes.map(({id,kind,title,summary,status,revision,sourceIds})=>({id,kind,title,summary,status,revision,sourceIds})),
    relations,jobs,changes:changes.map(({operations,...rest})=>({...rest,changedObjectIds:operations.map(o=>o.id)})),
    ...(args.includes('--full')?{objects,captures,fullChanges:changes}:{}),
  };
  db.exec('COMMIT');console.log(JSON.stringify(output,null,2));
} finally {db.close();}
