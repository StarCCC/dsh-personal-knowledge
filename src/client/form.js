export function toDraft(settings) {
  const draft=structuredClone(settings);
  draft.maintenance={reasoningEffort:'',maxRetries:2,batchChars:12000,...draft.maintenance};
  draft.network.bindings=draft.network.bindings.map(b=>({...b,searchArgs:JSON.stringify(b.searchArgs??{},null,2),readArgs:JSON.stringify(b.readArgs??{},null,2)}));
  return draft;
}
export function fromDraft(draft) {
  const settings=structuredClone(draft);
  for(const key of ['batchSize','timeoutSeconds','maxToolCalls','maxTokens','maxRetries','batchChars'])settings.maintenance[key]=Number(settings.maintenance[key]);
  settings.maintenance.reasoningEffort=settings.maintenance.reasoningEffort.trim();
  settings.network.timeoutSeconds=Number(settings.network.timeoutSeconds);
  settings.maintenance.provider=settings.maintenance.provider.trim();settings.maintenance.model=settings.maintenance.model.trim();
  settings.network.bindings=settings.network.bindings.map(b=>{
    const result={};
    for(const [key,value] of Object.entries(b)) {
      if(key==='searchArgs'||key==='readArgs') {
        const parsed=JSON.parse(value||'{}');
        if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw new Error(`${b.id||'MCP'}: ${key} must be a JSON object`);
        if(Object.keys(parsed).length)result[key]=parsed;
      } else if(typeof value==='string'&&value.trim()) result[key]=value.trim();
    }
    return result;
  });
  return settings;
}
