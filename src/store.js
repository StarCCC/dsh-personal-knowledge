import { randomUUID, createHash } from 'node:crypto';
import { join } from 'node:path';
import { openDatabase, backupDatabase, SCHEMA_VERSION } from './database.js';
import { assert, text, list, integer, oneOf, publicUrl, plain } from './validation.js';

const now = () => new Date().toISOString();
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const fold = value => value.normalize('NFKC').toLocaleLowerCase();
const NODE_KINDS = ['topic', 'knowledge'];
const RELATIONS = ['contains', 'prerequisite', 'related', 'contrasts', 'supports'];
const decode = row => row ? { id: row.id, kind: row.kind, revision: row.revision,
  createdAt: row.created_at, updatedAt: row.updated_at, ...JSON.parse(row.data) } : null;

export class KnowledgeStore {
  constructor(path, options) {
    this.handle = openDatabase(path, options); this.db = this.handle.db;
    // No other process can own this database. Running jobs belonged to the previous host.
    for (const job of this.jobs({status:'running'})) {
      this.finishJob(job.id, 'interrupted', { error: 'DSH 在任务完成前停止，材料仍待处理，可重新运行。' });
    }
  }
  close() { this.handle.close(); }
  revision() { return Number(this.db.prepare("SELECT value FROM metadata WHERE key='revision'").get().value); }
  transaction(fn, dryRun = false) {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = fn(); this.db.exec(dryRun ? 'ROLLBACK' : 'COMMIT'); return value; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }
  get(id) { return decode(this.db.prepare('SELECT * FROM objects WHERE id=?').get(id)); }
  objects(kind) { return this.db.prepare('SELECT * FROM objects WHERE kind=? ORDER BY created_at,id').all(kind).map(decode); }
  put(kind, data, id = randomUUID()) {
    const previous = this.get(id);
    assert(!previous || previous.kind === kind, `不能改变对象 ${id} 的类型`);
    const stamp = now();
    this.db.prepare(`INSERT INTO objects VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      data=excluded.data, revision=excluded.revision, updated_at=excluded.updated_at`)
      .run(id, kind, JSON.stringify(data), (previous?.revision ?? 0) + 1, previous?.createdAt ?? stamp, stamp);
    return this.get(id);
  }
  node(id) {
    const seen = new Set(); let item = this.get(id);
    while (item?.redirectTo) {
      assert(!seen.has(item.id), '知识重定向循环'); seen.add(item.id); item = this.get(item.redirectTo);
    }
    assert(item && NODE_KINDS.includes(item.kind), `知识不存在：${id}`); return item;
  }
  source(input) {
    const data = { url: publicUrl(input.url), title: text(input.title || input.url, 'title', 1000),
      content: text(input.content, 'content', 150000), provider: text(input.provider, 'provider', 200),
      format: oneOf(input.format ?? 'page', ['search-result', 'page', 'user-excerpt'], 'format'),
      fetchedAt: now() };
    const fingerprint = hash([data.url, data.content, data.format]);
    const id = `src_${fingerprint.slice(0, 32)}`;
    return this.get(id) ?? this.put('source', { ...data, fingerprint }, id);
  }
  capture(input, sessionId = 'manual') {
    const data = { title: text(input.title, 'title', 1000), content: text(input.content, 'content', 80000),
      origin: oneOf(input.origin ?? 'conversation', ['conversation', 'user-material', 'source', 'explanation'], 'origin'),
      sourceIds: list(input.sourceIds ?? [], 'sourceIds',1000).map(id => this.requireSource(id).id),
      sessionId, messageRef: typeof input.messageRef === 'string' ? input.messageRef.slice(0, 500) : null };
    const fingerprint = hash([data.content, data.origin, [...data.sourceIds].sort()]);
    const existing = this.db.prepare('SELECT * FROM captures WHERE fingerprint=?').get(fingerprint);
    if (existing) return { id: existing.id, status: existing.status, duplicate: true, stored: true };
    const id = randomUUID();
    this.db.prepare('INSERT INTO captures(id,fingerprint,data,created_at) VALUES (?,?,?,?)').run(id, fingerprint, JSON.stringify(data), now());
    return { id, status: 'pending', duplicate: false, stored: true };
  }
  requireSource(id) { const source = this.get(id); assert(source?.kind === 'source', `来源不存在：${id}`); return source; }
  captures(status) {
    return (status ? this.db.prepare('SELECT * FROM captures WHERE status=? ORDER BY created_at,id').all(status)
      : this.db.prepare('SELECT * FROM captures ORDER BY created_at,id').all())
      .map(row => ({ id: row.id, status: row.status, createdAt: row.created_at, processedBy: row.processed_by, ...JSON.parse(row.data) }));
  }
  search({ query, limit = 12, includePending = true }) {
    text(query, 'query', 1000); integer(limit, 'limit', 1, 50);
    const q = fold(query); const terms = [...new Set(q.split(/[\s,，。?？;；]+/u).filter(Boolean))];
    const candidates = [...this.objects('topic'), ...this.objects('knowledge')].filter(n => !n.redirectTo);
    if (includePending) candidates.push(...this.captures('pending').map(c => ({ ...c, kind: 'pending', body: c.content })));
    const ranked = candidates.map(n => {
      const title = fold(`${n.title} ${(n.aliases ?? []).join(' ')}`);
      const body = fold(`${n.summary ?? ''} ${n.body ?? ''}`);
      const score = (title.includes(q) ? 20 : 0) + (body.includes(q) ? 5 : 0) + terms.reduce((s,t) => s + (title.includes(t) ? 4 : 0) + (body.includes(t) ? 1 : 0), 0);
      return { n, score };
    }).filter(x => x.score > 0).sort((a,b) => b.score - a.score || a.n.id.localeCompare(b.n.id));
    return { revision: this.revision(), strategy: 'Unicode-normalized keyword + aliases; not semantic embeddings',
      matched: ranked.length, truncated: ranked.length > limit, results: ranked.slice(0,limit).map(({n,score}) => ({
        id: n.id, kind: n.kind, title: n.title, summary: n.summary || n.body?.slice(0,350), revision: n.revision ?? null,
        score, status: n.status ?? 'draft', sourceIds: n.sourceIds ?? [], issues: this.openIssues(n.id), updatedAt: n.updatedAt ?? n.createdAt,
      })) };
  }
  read(id) {
    const object = this.get(id);
    if (object?.kind === 'source') return {...object,evidenceNotice:object.format==='search-result'?'搜索摘要，未读取网页正文；不能据此声称已核验完整内容。':'来源文本快照；仍需核对具体主张及版本适用范围。'};
    if (!object) { const c = this.captures().find(x => x.id === id); assert(c, `对象不存在：${id}`); return { ...c, kind: 'pending' }; }
    const node = this.node(id);
    const sources=(node.sourceIds ?? []).map(s => this.requireSource(s));
    return { ...node, requestedId: id, sources,
      evidenceSummary:{pages:sources.filter(s=>s.format==='page').length,excerpts:sources.filter(s=>s.format==='user-excerpt').length,
        searchSummaries:sources.filter(s=>s.format==='search-result').length,summaryOnly:!!sources.length&&sources.every(s=>s.format==='search-result')},
      relations: this.objects('relation').filter(r => r.from === node.id || r.to === node.id),
      issues: this.openIssues(node.id) };
  }
  openIssues(id) { return this.objects('issue').filter(i => i.status === 'open' && (!id || this.resolveId(i.targetId) === this.resolveId(id))); }
  resolveId(id) { try { return this.node(id).id; } catch { return id; } }
  issue(input, sessionId) {
    const target = this.node(input.targetId);
    const data = { targetId: input.targetId, description: text(input.description, 'description', 10000),
      sourceIds: list(input.sourceIds ?? [], 'sourceIds').map(id => this.requireSource(id).id), status: 'open', sessionId };
    return this.put('issue', data);
  }
  learningRecord(input, sessionId, receiptId) {
    const id = `learn_${hash([sessionId, receiptId]).slice(0,32)}`;
    const old = this.get(id); if (old) return old;
    const node = input.nodeId ? this.node(input.nodeId) : null;
    const concept=text(input.concept??node?.title??'', 'concept（未指定节点时必填）',1000);
    if(input.captureId)assert(this.db.prepare('SELECT id FROM captures WHERE id=?').get(input.captureId),'学习记录关联的材料不存在');
    return this.put('learning', { nodeId: node?.id??null, nodeRevision: node?.revision??null,
      nodeIds:node?[node.id]:[],bindingStatus:node?'bound':'pending',concept,captureId:input.captureId??null,
      type: oneOf(input.type, ['viewed','self-report','recall','explain','apply','correction'], 'type'),
      assessment: oneOf(input.assessment ?? 'unknown', ['unknown','needs-work','partial','pass'], 'assessment'),
      evidence: text(input.evidence, 'evidence', 15000), explanation:text(input.explanation??'','explanation',15000,true),goal: text(input.goal ?? '', 'goal', 1000, true),
      hintsUsed: Boolean(input.hintsUsed), sessionId, recordedAt: now() }, id);
  }
  attachLearningCapture(recordIds,captureId,sessionId) {
    assert(this.db.prepare('SELECT id FROM captures WHERE id=?').get(captureId),'材料不存在');
    for(const id of recordIds) {
      const record=this.get(id);if(record?.kind!=='learning'||record.sessionId!==sessionId||record.captureId)continue;
      const {id:_id,kind,revision,createdAt,updatedAt,...data}=record;
      this.put('learning',{...data,captureId},id);
    }
  }
  pendingLearning() {return this.objects('learning').filter(r=>r.bindingStatus==='pending');}
  learningGet(nodeId, limit = 30) {
    if (nodeId) this.node(nodeId); integer(limit, 'limit', 1, 100);
    const records = this.objects('learning').filter(r => !nodeId || (r.nodeIds??[r.nodeId]).some(id=>id&&this.resolveId(id)===this.resolveId(nodeId))).reverse();
    return { records: records.slice(0,limit), total: records.length,pending:this.pendingLearning().length, mastery: '根据用户实际证据判断；explanation 是讲解上下文，不是用户作答。无记录不等于不会。评价属于模型判断。' };
  }
  view({ scopeId, depth = 2, mode = 'outline', limit = 80 } = {}) {
    integer(depth, 'depth', 1, 5); integer(limit, 'limit', 1, 200); oneOf(mode, ['outline','neighbors'], 'mode');
    const nodes = [...this.objects('topic'), ...this.objects('knowledge')].filter(n => !n.redirectTo);
    const map = new Map(nodes.map(n => [n.id,n]));
    const edges = this.objects('relation');
    if (scopeId) scopeId = this.node(scopeId).id;
    const summary = n => ({ id: n.id, kind: n.kind, title: n.title, summary: n.summary, status: n.status,
      revision: n.revision, openIssues: this.openIssues(n.id).length });
    if (mode === 'neighbors') {
      assert(scopeId, 'neighbors 需要 scopeId');
      const found = edges.filter(e => e.from === scopeId || e.to === scopeId);
      return { revision: this.revision(), scope: summary(map.get(scopeId)), relations: found.slice(0,limit).map(e => ({...e,
        fromTitle: map.get(e.from)?.title, toTitle: map.get(e.to)?.title})), total: found.length, truncated: found.length > limit };
    }
    const children = new Map();
    for (const e of edges.filter(e => e.type === 'contains')) {
      if (!children.has(e.from)) children.set(e.from, []);
      children.get(e.from).push(e.to);
    }
    const attached = new Set([...children.values()].flat());
    const roots = scopeId ? [map.get(scopeId)] : nodes.filter(n => !attached.has(n.id));
    let count = 0; let truncated = false;
    const walk = (n, remaining, path) => {
      if (!n || count >= limit) { truncated = true; return null; }
      assert(!path.has(n.id), '视图出现循环'); count++;
      const ids = [...new Set(children.get(n.id) ?? [])].sort((a,b) => map.get(a).title.localeCompare(map.get(b).title));
      const next = new Set([...path,n.id]);
      return { ...summary(n), childCount: ids.length, children: remaining > 0 ? ids.map(id => walk(map.get(id), remaining-1,next)).filter(Boolean) : [],
        expandable: ids.length > 0 && remaining === 0 };
    };
    const outline = roots.sort((a,b) => a.title.localeCompare(b.title)).map(n => walk(n,depth-1,new Set())).filter(Boolean);
    const lines = [];
    function render(ns, level = 0) { for (const n of ns) { lines.push(`${'  '.repeat(level)}- ${n.title} [${n.id}]${n.openIssues ? '（待核验）' : ''}${n.expandable ? `（下含 ${n.childCount} 项）` : ''}`); render(n.children,level+1); } }
    render(outline);
    return { revision: this.revision(), scopeId: scopeId ?? null, depth, outline, markdown: lines.join('\n') || '知识库暂无正式知识；可以先提交资料到待整理区。',
      uniqueNodeCount: nodes.length, displayedOccurrences: count, pendingMaterials: this.captures('pending').length, truncated };
  }
  job(id) {
    const row = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id);
    assert(row, `任务不存在：${id}`); return { id: row.id, status: row.status, createdAt: row.created_at, updatedAt: row.updated_at, ...JSON.parse(row.data) };
  }
  jobs({limit=100,offset=0,status}={}) {
    integer(limit,'limit',1,1000);integer(offset,'offset',0,Number.MAX_SAFE_INTEGER);
    const rows=status?this.db.prepare('SELECT * FROM jobs WHERE status=? ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').all(status,limit,offset)
      :this.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?').all(limit,offset);
    return rows.map(r=>({id:r.id,status:r.status,createdAt:r.created_at,updatedAt:r.updated_at,...JSON.parse(r.data)}));
  }
  startJob({ batchSize = 12, batchChars=12000, model, provider, ...configuration }, {retryOf,proposalId}={}) {
    integer(batchSize, 'batchSize', 1, 30);
    return this.transaction(() => {
      const active = this.jobs({status:'running',limit:1})[0]; if (active) return { ...active, reused: true };
      let candidates=this.captures('pending');
      if(retryOf){const previous=this.job(retryOf);candidates.sort((a,b)=>Number(previous.captureIds.includes(b.id))-Number(previous.captureIds.includes(a.id)));}
      const batch=[];let characters=0;
      for(const capture of candidates.slice(0,batchSize)) {
        if(batch.length&&characters+capture.content.length>batchChars)break;
        batch.push(capture);characters+=capture.content.length;
      }
      const issueIds = this.openIssues().slice(0,20).map(x => x.id);
      const learningIds=this.pendingLearning().slice(0,30).map(r=>r.id);
      if (!batch.length && !issueIds.length&&!learningIds.length) return { status: 'empty', message: '没有待整理材料、未解决问题或待关联学习记录。' };
      const id = randomUUID(); const stamp = now();
      const data = { captureIds: batch.map(c => c.id), issueIds,learningIds, baseRevision: this.revision(), model, provider,
        configuration:{...configuration,batchSize,batchChars,model,provider},...(retryOf?{retryOf}:{}),...(proposalId?{repairProposalId:proposalId}:{}) };
      this.db.prepare('INSERT INTO jobs VALUES (?,?,?,?,?)').run(id,'running',JSON.stringify(data),stamp,stamp);
      return this.job(id);
    });
  }
  finishJob(id, status, extra = {}) {
    const old = this.job(id); const { id: _id, status: _status, createdAt, updatedAt, ...data } = old;
    this.db.prepare('UPDATE jobs SET status=?,data=?,updated_at=? WHERE id=?').run(status, JSON.stringify({...data,...extra}), now(),id);
    return this.job(id);
  }
  batch(id) {
    const job = this.job(id);
    return { job, captures: this.captures().filter(c => job.captureIds.includes(c.id)), issues: job.issueIds.map(i => this.get(i)),
      learningRecords:(job.learningIds??[]).map(id=>this.get(id)),
      repairProposal:job.repairProposalId?this.get(job.repairProposalId):null };
  }
  validatePlan(jobId,plan) {
    try {
      const {changeId:_changeId,idMapping:_mapping,...summary}=this.applyPlan(jobId,plan,{dryRun:true});
      const warnings=(plan.nodes??[]).filter(n=>/不是.{0,100}而是|既不是|常见误解的纠正/u.test(n.body??''))
        .map(n=>({nodeId:n.id,message:'检查是否残留对话纠错措辞；正文直接表达正确结论，必要的实质比较可保留。'}));
      return {valid:true,summary,warnings};
    }catch(error){const message=String(error.message);return {valid:false,errors:[{path:message.match(/^([^：]+\[[0-9]+\][^：]*)：/u)?.[1]??'plan',message}],hint:'修复后重新预检；使用 kb_read 或 kb_inbox_batch 返回的准确来源 ID，不自动猜测或降级掩盖错误。'};}
  }
  applyPlan(jobId, plan, {dryRun=false}={}) {
    plain(plan, 'plan'); text(plan.reason, 'reason', 10000);
    plan = structuredClone(plan);
    const existing = this.db.prepare('SELECT * FROM changes WHERE job_id=?').get(jobId);
    if (existing) return { changeId: existing.id, duplicate: true, ...JSON.parse(existing.data).summary };
    return this.transaction(() => {
      const job = this.job(jobId); assert(job.status === 'running', '任务不在运行状态');
      assert(job.baseRevision === this.revision(), '知识库版本已变化，请重新执行维护');
      const nodes = list(plan.nodes ?? [], 'nodes', 80);
      const relations = list(plan.relations ?? [], 'relations', 160);
      const merges = list(plan.merges ?? [], 'merges', 20);
      const decisions = list(plan.decisions ?? [], 'decisions', 30);
      const issueIds = list(plan.resolvedIssueIds ?? [], 'resolvedIssueIds', 20);
      const learningLinks=list(plan.learningLinks??[],'learningLinks',30);
      const mapping = new Map(); const changed = new Map();
      const remember = id => { if (!changed.has(id)) changed.set(id, this.get(id)); };
      const resolve = id => mapping.get(id) ?? id;
      const checkRevision = (id, expected) => {
        integer(expected, 'expectedRevision', 0, Number.MAX_SAFE_INTEGER);
        assert((this.get(id)?.revision ?? 0) === expected, `版本冲突：${id}`);
      };
      for (const n of nodes) {
        text(n.id, 'node.id', 100); assert(!mapping.has(n.id), '重复 node.id');
        mapping.set(n.id, n.id.startsWith('new:') ? randomUUID() : n.id);
      }
      for (const [index,n] of nodes.entries()) {
        const id = resolve(n.id); checkRevision(id,n.expectedRevision);
        for(const [sourceIndex,sourceId] of (n.sourceIds??[]).entries())assert(this.get(sourceId)?.kind==='source',`nodes[${index}].sourceIds[${sourceIndex}]：来源不存在：${sourceId}；请从实际工具结果复制 ID`);
        if (!n.id.startsWith('new:')) assert(this.get(id), '新增节点 ID 必须以 new: 开头');
        const kind = oneOf(n.kind, NODE_KINDS,'kind');
        const data = { title: text(n.title,'title',500), summary: text(n.summary ?? '', 'summary',3000,true),
          body: text(n.body ?? '', 'body',60000,kind === 'topic'), aliases: list(n.aliases ?? [],'aliases',30).map(a => text(a,'alias',200)),
          sourceIds: [...new Set(list(n.sourceIds ?? [],'sourceIds').map(s => this.requireSource(s).id))],
          status: oneOf(n.status, ['draft','sourced','disputed'], 'status') };
        assert(data.status !== 'sourced' || data.sourceIds.length, `nodes[${index}].sourceIds：sourced 节点必须引用实际来源；导航主题请使用 draft`);
        assert(kind!=='knowledge'||data.status!=='sourced'||data.sourceIds.some(s=>this.requireSource(s).format!=='search-result'),
          `nodes[${index}].sourceIds：sourced 知识不能仅引用搜索摘要；读取支持结论的正文，无法核验则保留 draft 并说明缺口`);
        assert(!this.get(id)?.redirectTo, '已归并节点不可直接改写，应修订目标节点');
        remember(id); this.put(kind,data,id);
      }
      for (const r of relations) {
        const id = r.id?.startsWith('new:') || !r.id ? randomUUID() : r.id;
        checkRevision(id,r.expectedRevision ?? 0);
        if (r.remove) { assert(this.get(id)?.kind === 'relation','删除关系不存在'); remember(id); this.db.prepare('DELETE FROM objects WHERE id=?').run(id); continue; }
        const from = this.node(resolve(r.from)); const to = this.node(resolve(r.to));
        const type = oneOf(r.type, RELATIONS,'relation.type');
        assert(from.id !== to.id, '关系不能指向自身');
        assert(type !== 'contains' || from.kind === 'topic', 'contains 的起点必须是主题');
        const dupe = this.objects('relation').find(e => e.id !== id && e.from === from.id && e.to === to.id && e.type === type);
        assert(!dupe, `关系已存在，请更新 ${dupe?.id}`);
        remember(id); this.put('relation',{ from:from.id,to:to.id,type,
          context:text(r.context ?? '', 'context',3000,true),sourceIds:list(r.sourceIds ?? [],'sourceIds').map(s => this.requireSource(s).id) },id);
      }
      for (const m of merges) {
        const from = this.node(resolve(m.from)); const to = this.node(resolve(m.to));
        assert(from.id !== to.id && from.kind === to.kind, '归并需要两个不同且同类型的节点');
        text(m.reason,'merge.reason',5000);
        // A merge must explicitly preserve/rewrite the retained content in this very change.
        assert(changed.has(to.id), '归并前必须在 nodes 中提供目标节点的完整合并内容');
        assert((from.sourceIds ?? []).every(id => to.sourceIds.includes(id)), '归并不可丢失被合并节点的来源');
        remember(from.id);
        const {id:_id,kind,revision,createdAt,updatedAt,...data}=from;
        this.put(kind,{...data,redirectTo:to.id,mergeReason:m.reason},from.id);
        for (const edge of this.objects('relation').filter(e => e.from === from.id || e.to === from.id)) {
          remember(edge.id); const edgeData={from:edge.from===from.id?to.id:edge.from,to:edge.to===from.id?to.id:edge.to,type:edge.type,context:edge.context,sourceIds:edge.sourceIds};
          const duplicate = this.objects('relation').find(e => e.id!==edge.id && e.from===edgeData.from && e.to===edgeData.to && e.type===edgeData.type);
          if (edgeData.from===edgeData.to || duplicate) {
            if (duplicate) {
              remember(duplicate.id);
              this.put('relation',{from:duplicate.from,to:duplicate.to,type:duplicate.type,
                context:[duplicate.context,edge.context].filter(Boolean).join('\n'),sourceIds:[...new Set([...duplicate.sourceIds,...edge.sourceIds])]},duplicate.id);
            }
            this.db.prepare('DELETE FROM objects WHERE id=?').run(edge.id);
          } else this.put('relation',edgeData,edge.id);
        }
      }
      this.validateHierarchy();
      assert(decisions.length === job.captureIds.length && new Set(decisions.map(d=>d.captureId)).size === decisions.length,'每条材料必须有且只有一个处理决定');
      for (const d of decisions) {
        assert(job.captureIds.includes(d.captureId),'不能处理本批次之外的材料');
        oneOf(d.disposition,['incorporated','duplicate','deferred','irrelevant'],'disposition'); text(d.reason,'decision.reason',5000);
        d.nodeIds = list(d.nodeIds ?? [],'nodeIds').map(id => this.node(resolve(id)).id);
        assert(!['incorporated','duplicate'].includes(d.disposition) || d.nodeIds.length,'入库/重复决定必须指向具体知识');
        if (d.disposition !== 'deferred') this.db.prepare('UPDATE captures SET status=?,processed_by=? WHERE id=?').run(d.disposition,jobId,d.captureId);
      }
      for (const id of issueIds) {
        assert(job.issueIds.includes(id),'不能解决本批次之外的问题');
        const issue=this.get(id); assert(changed.has(this.resolveId(issue.targetId)), '解决问题需要同时修改其目标知识');
        remember(id); const {id:_id,kind,revision,createdAt,updatedAt,...data}=issue;
        this.put('issue',{...data,status:'resolved',resolvedBy:jobId},id);
      }
      const linked=new Set();
      for(const [index,link] of learningLinks.entries()) {
        assert((job.learningIds??[]).includes(link.recordId)&&!linked.has(link.recordId),`learningLinks[${index}].recordId：必须是本批次未重复的学习记录`);
        linked.add(link.recordId);const record=this.get(link.recordId);
        assert(record?.kind==='learning'&&record.bindingStatus==='pending','学习记录已经关联，请重新读取');
        const nodeIds=[...new Set(list(link.nodeIds,'learningLinks.nodeIds',20).map(id=>this.node(resolve(id)).id))];
        assert(nodeIds.length,'学习关联至少需要一个确切节点');text(link.reason,'learningLinks.reason',3000);
        remember(record.id);const {id:_id,kind,revision,createdAt,updatedAt,...data}=record;
        this.put('learning',{...data,nodeId:nodeIds[0],nodeRevision:this.node(nodeIds[0]).revision,nodeIds,
          nodeRevisions:Object.fromEntries(nodeIds.map(id=>[id,this.node(id).revision])),bindingStatus:'bound',bindingReason:link.reason,boundBy:jobId,boundAt:now()},record.id);
      }
      const changeId=randomUUID(); const revision=this.revision()+1;
      const summary={revision,created:nodes.filter(n=>n.expectedRevision===0).length,updated:nodes.filter(n=>n.expectedRevision>0).length,
        merged:merges.length,relations:relations.length,resolvedIssues:issueIds.length,linkedLearning:learningLinks.length,
        processed:decisions.filter(d=>d.disposition!=='deferred').length,deferred:decisions.filter(d=>d.disposition==='deferred').length};
      const change={reason:plan.reason,summary,model:job.model,provider:job.provider,baseRevision:job.baseRevision,
        decisions,merges,learningLinks,operations:[...changed].map(([id,before])=>({id,before,after:this.get(id)})),idMapping:Object.fromEntries(mapping)};
      this.db.prepare('INSERT INTO changes VALUES (?,?,?,?)').run(changeId,jobId,JSON.stringify(change),now());
      this.db.prepare("UPDATE metadata SET value=? WHERE key='revision'").run(String(revision));
      this.finishJob(jobId, summary.deferred || issueIds.length < job.issueIds.length || learningLinks.length<(job.learningIds??[]).length ? 'partial' : 'succeeded', {changeId,summary});
      return {changeId,...summary,idMapping:change.idMapping};
    },dryRun);
  }
  validateHierarchy() {
    const graph=new Map();
    for (const e of this.objects('relation')) {
      this.node(e.from); this.node(e.to);
      if(e.type!=='contains') continue;
      assert(this.node(e.from).kind==='topic','层级起点必须是主题');
      graph.set(e.from,[...(graph.get(e.from)??[]),e.to]);
    }
    const visited=new Set(); const active=new Set();
    const visit=id=>{assert(!active.has(id),'主题层级不能成环');if(visited.has(id))return;active.add(id);for(const c of graph.get(id)??[])visit(c);active.delete(id);visited.add(id);};
    for(const id of graph.keys())visit(id);
  }
  history(id, limit=20) {
    integer(limit,'limit',1,100);
    const all=this.db.prepare('SELECT * FROM changes ORDER BY created_at DESC').all().map(r=>({id:r.id,jobId:r.job_id,createdAt:r.created_at,...JSON.parse(r.data)}));
    return all.filter(c=>!id||c.id===id||c.operations.some(o=>o.id===id)).slice(0,limit);
  }
  status() {
    const counts=Object.fromEntries(this.db.prepare('SELECT kind,count(*) AS n FROM objects GROUP BY kind').all().map(r=>[r.kind,r.n]));
    return {schemaVersion:SCHEMA_VERSION,dataFile:this.handle.path,revision:this.revision(),counts,
      pending:this.captures('pending').length,pendingLearning:this.pendingLearning().length,openIssues:this.openIssues().length,jobs:this.jobs({limit:10}),
      jobCount:this.db.prepare('SELECT count(*) AS n FROM jobs').get().n,
      mergedNodes:[...this.objects('knowledge'),...this.objects('topic')].filter(n=>n.redirectTo).length};
  }
  backup() { return {path:backupDatabase(this.db,join(this.handle.path.replace(/[^\\/]+$/,''),'backups',`manual-${Date.now()}-${randomUUID().slice(0,8)}.sqlite`))}; }
}
