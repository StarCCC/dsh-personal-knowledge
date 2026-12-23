import * as React from 'react';

// One batched refresh per visible session, never a timer per answer bubble.
export class AnswerReferences {
  constructor(sessionId,fetchLabels) {
    this.sessionId=sessionId;this.fetchLabels=fetchLabels;this.listeners=new Map();this.values=new Map();this.generation=0;
  }
  snapshot=messageId=>this.values.get(messageId)??null;
  subscribe=(messageId,listener)=>{
    if(this.closed)return()=>{};
    if(!this.listeners.has(messageId))this.listeners.set(messageId,new Set());
    this.listeners.get(messageId).add(listener);this.queue();
    if(!this.timer) {
      this.timer=setInterval(()=>this.queue(),15000);this.timer.unref?.();
      // The message may render just before its host event is persisted.
      this.retry=setTimeout(()=>this.queue(),350);this.retry.unref?.();
    }
    return()=>{
      const listeners=this.listeners.get(messageId);listeners?.delete(listener);
      if(!listeners?.size){this.listeners.delete(messageId);this.values.delete(messageId);}
      if(!this.listeners.size){clearInterval(this.timer);clearTimeout(this.retry);this.timer=null;this.generation++;}
    };
  };
  queue() {
    if(this.queued||this.closed||!this.listeners.size)return;
    this.queued=true;queueMicrotask(()=>{this.queued=false;void this.refresh();});
  }
  async refresh(ids=[...this.listeners.keys()]) {
    if(this.closed||!ids.length)return;
    const generation=++this.generation;
    try {
      const batches=[];
      for(let i=0;i<ids.length;i+=100)batches.push(await this.fetchLabels({sessionId:this.sessionId,messageIds:ids.slice(i,i+100)}));
      if(this.closed||generation!==this.generation)return;
      const namespace=batches[0].namespace;
      if(batches.some(batch=>batch.namespace!==namespace)) {this.invalidate();return;}
      if(this.namespace!==namespace){this.values.clear();this.namespace=namespace;}
      const found=new Map(batches.flatMap(batch=>batch.items).map(item=>[item.messageId,item.label]));
      for(const id of ids)if(this.listeners.has(id))this.values.set(id,found.get(id)??null);
      this.emit();return found;
    } catch {
      if(!this.closed&&generation===this.generation){this.values.clear();this.emit();}
      // Navigation is optional: a failed lookup must not break the answer UI.
    }
  }
  emit(){for(const listeners of this.listeners.values())for(const listener of listeners)listener();}
  invalidate(){this.generation++;this.values.clear();this.emit();this.queue();}
  dispose(){this.closed=true;this.generation++;clearInterval(this.timer);clearTimeout(this.retry);this.values.clear();this.listeners.clear();}
}

export function AnswerReference({messageId,references,t=key=>key}) {
  const subscribe=React.useCallback(listener=>references.subscribe(messageId,listener),[references,messageId]);
  const snapshot=React.useCallback(()=>references.snapshot(messageId),[references,messageId]);
  const label=React.useSyncExternalStore(subscribe,snapshot,snapshot);
  const [status,setStatus]=React.useState('');
  React.useEffect(()=>setStatus(''),[label,messageId]);
  if(!label)return null;
  return React.createElement('button',{type:'button',title:t('referenceHint'),style:{fontSize:'12px',cursor:'pointer',padding:'2px 6px'},onClick:async()=>{
    // Re-read before copying: another page/tool may have switched the data directory.
    const latest=(await references.refresh([messageId]))?.get(messageId);
    if(!latest)return;
    try {await window.navigator.clipboard.writeText(latest);setStatus('referenceCopied');}
    catch {setStatus('referenceManual');}
  }},`${label} · ${t(status||'referenceCopy')}`);
}
