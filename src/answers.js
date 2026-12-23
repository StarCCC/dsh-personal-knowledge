import { createHash } from 'node:crypto';
import { assert } from './validation.js';

const key=(...parts)=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
export const answerLabel=number=>`#${String(number).padStart(2,'0')}`;
const integer=(value,min,max,name)=>assert(Number.isSafeInteger(value)&&value>=min&&value<=max,`${name} 必须为 ${min}..${max} 的整数`);
const identity=value=>assert(typeof value==='string'&&value.length>0&&value.length<=500,'无效会话或消息 ID');

// Navigation snapshots are separate object kinds, never formal knowledge or learning evidence.
export class AnswerIndex {
  constructor(store) {
    this.store=store;
    store.db.exec(`CREATE INDEX IF NOT EXISTS answers_session_number ON objects(json_extract(data,'$.sessionId'),json_extract(data,'$.number')) WHERE kind='answer';`);
  }
  record(sessionId,messageId,question,answer) {
    identity(sessionId);identity(messageId);
    for(const text of [question,answer])assert(typeof text==='string'&&text.length<=2000000,'回答导航文字最多 200 万字符，不会截断保存');
    assert(answer.trim(),'回答不能为空');
    const id=`answer_${key(sessionId,messageId)}`;
    return this.store.transaction(()=>{
      const existing=this.store.get(id);if(existing)return existing;
      const sequenceId=`answer-sequence_${key(sessionId)}`;
      const number=(this.store.get(sequenceId)?.number??0)+1;
      integer(number,1,Number.MAX_SAFE_INTEGER,'number');
      this.store.put('answer-sequence',{sessionId,number},sequenceId);
      return this.store.put('answer',{sessionId,messageId,number,question,answer},id);
    });
  }
  get(sessionId,{number,part='answer',offset=0,length=6000}) {
    identity(sessionId);integer(number,1,Number.MAX_SAFE_INTEGER,'number');integer(offset,0,2000000,'offset');integer(length,1,12000,'length');
    assert(['answer','question'].includes(part),'part 必须为 answer 或 question');
    const row=this.store.db.prepare("SELECT id FROM objects WHERE kind='answer' AND json_extract(data,'$.sessionId')=? AND json_extract(data,'$.number')=?").get(sessionId,number);
    if(!row)return {found:false,number,message:'本会话未记录此编号；请引用原文或描述主题，不要猜测对应回答。'};
    const item=this.store.get(row.id);const text=item[part];
    const end=Math.min(text.length,offset+length);
    return {found:true,number,label:answerLabel(number),messageId:item.messageId,recordedAt:item.createdAt,
      dataRole:'conversation-not-verified',question:item.question.slice(0,2000),questionLength:item.question.length,
      answerLength:item.answer.length,part,offset,text:text.slice(offset,end),totalLength:text.length,
      nextOffset:end<text.length?end:null};
  }
  list(sessionId,{query='',limit=20,offset=0}={}) {
    identity(sessionId);integer(limit,1,50,'limit');integer(offset,0,Number.MAX_SAFE_INTEGER,'offset');
    assert(typeof query==='string'&&query.length<=500,'query 最多 500 字符');
    const where="kind='answer' AND json_extract(data,'$.sessionId')=? AND (?='' OR instr(lower(json_extract(data,'$.question') || char(10) || json_extract(data,'$.answer')),lower(?))>0)";
    const args=[sessionId,query,query];
    const total=this.store.db.prepare(`SELECT count(*) AS total FROM objects WHERE ${where}`).get(...args).total;
    const rows=this.store.db.prepare(`SELECT id FROM objects WHERE ${where} ORDER BY json_extract(data,'$.number') LIMIT ? OFFSET ?`).all(...args,limit,offset);
    return {total,offset,nextOffset:offset+rows.length<total?offset+rows.length:null,items:rows.map(row=>{
      const item=this.store.get(row.id);return {number:item.number,label:answerLabel(item.number),question:item.question.slice(0,300),preview:item.answer.slice(0,300)};
    })};
  }
  labels(sessionId,messageIds) {
    identity(sessionId);assert(Array.isArray(messageIds)&&messageIds.length<=100,'最多查询 100 条消息');
    return messageIds.flatMap(messageId=>{
      identity(messageId);const item=this.store.get(`answer_${key(sessionId,messageId)}`);
      return item?[{messageId,number:item.number,label:answerLabel(item.number)}]:[];
    });
  }
}
