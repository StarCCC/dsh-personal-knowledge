import { existsSync, readFileSync, writeFileSync, renameSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert, plain, text, integer, list, keys } from './validation.js';

export const DEFAULT_SETTINGS = {
  version: 1,
  maintenance: { provider: '', model: '', batchSize: 8, timeoutSeconds: 600, maxToolCalls: 60, maxTokens: 12000,
    reasoningEffort: '', maxRetries: 2, batchChars: 12000 },
  network: { timeoutSeconds: 60, bindings: [] },
};

// The Agent edits business settings. Disk format versioning remains plugin-owned.
const stringField=description=>({type:'string',description});
const requiredInteger=description=>({type:'integer',required:true,description});
export const SETTINGS_INPUT_SCHEMA={type:'object',additionalProperties:false,
  description:'完整设置对象，不是 JSON 字符串或局部补丁。先 kb_status 读取现有设置并保留未改字段。version 可省略，由插件补齐。',
  properties:{
    version:{type:'integer',const:1,description:'可省略的存储格式版本；省略时插件补为 1，显式传值只能是数字 1。'},
    maintenance:{type:'object',additionalProperties:false,required:true,properties:{
      provider:{...stringField('整理模型提供方精确 ID'),required:true},
      model:{...stringField('整理模型精确 ID'),required:true},
      batchSize:requiredInteger('每批材料数，1..30'),timeoutSeconds:requiredInteger('整理超时秒数，30..3600'),
      maxToolCalls:requiredInteger('工具调用上限，5..200'),maxTokens:requiredInteger('单次输出 Token 上限，1024..64000'),
      reasoningEffort:stringField('整理模型推理强度精确 ID；空值沿用 DSH 路由默认/继承行为，可明确指定模型支持的 low/high/off 等'),
      maxRetries:{type:'integer',description:'整个任务最多额外尝试次数，0..2；默认 2；总超时和工具预算不重置'},
      batchChars:{type:'integer',description:'每批材料正文字符预算，1000..80000；默认 12000；超长单篇仍单独处理'},
    }},
    network:{type:'object',additionalProperties:false,required:true,properties:{
      timeoutSeconds:requiredInteger('每个外部来源超时秒数，5..180'),
      bindings:{type:'array',required:true,description:'完整来源列表，最多 12 个；空数组表示不配置外部来源。',items:{type:'object',additionalProperties:false,properties:{
        id:{...stringField('唯一来源名称'),required:true},
        searchTool:stringField('mcp_ 搜索工具名或 web_search；与 readTool 至少提供一个'),
        readTool:stringField('mcp_ 正文读取工具名或 web_fetch'),
        searchQueryKey:stringField('MCP 查询参数字段，默认 query'),readUrlKey:stringField('MCP URL 参数字段，默认 url'),
        resultsPath:stringField('结果数组路径；也作用于文本块解码后的 JSON，MiniMax 使用 organic'),
        urlKey:stringField('URL 字段，默认 url；MiniMax 使用 link'),titleKey:stringField('标题字段，默认 title'),
        snippetKey:stringField('摘要字段，默认 snippet'),contentPath:stringField('MCP 正文路径'),
        searchArgs:{type:'object',additionalProperties:true,description:'搜索固定参数对象，保留实际 MCP schema 要求的字段'},
        readArgs:{type:'object',additionalProperties:true,description:'读取固定参数对象'},
      }}},
    }},
  }};

export function normalizeToolSettings(input) {
  plain(input,'settings');
  return validateSettings({...input,version:input.version===undefined?1:input.version});
}

export function validateSettings(input) {
  plain(input, 'settings'); keys(input, ['version','maintenance','network'], 'settings');
  assert(input.version === 1, '仅支持 settings.version=1');
  const m = input.maintenance; plain(m, 'maintenance');
  keys(m, ['provider','model','batchSize','timeoutSeconds','maxToolCalls','maxTokens','reasoningEffort','maxRetries','batchChars'], 'maintenance');
  text(m.provider, 'provider', 200, true); text(m.model, 'model', 200, true);
  integer(m.batchSize, 'batchSize',1,30); integer(m.timeoutSeconds,'timeoutSeconds',30,3600);
  integer(m.maxToolCalls,'maxToolCalls',5,200); integer(m.maxTokens,'maxTokens',1024,64000);
  if(m.reasoningEffort!==undefined)text(m.reasoningEffort,'reasoningEffort',80,true);
  if(m.maxRetries!==undefined)integer(m.maxRetries,'maxRetries',0,2);
  if(m.batchChars!==undefined)integer(m.batchChars,'batchChars',1000,80000);
  const n=input.network; plain(n,'network'); keys(n,['timeoutSeconds','bindings'],'network');
  integer(n.timeoutSeconds,'network.timeoutSeconds',5,180);
  const ids=new Set();
  for(const b of list(n.bindings,'bindings',12)) {
    plain(b,'binding'); keys(b,['id','searchTool','searchQueryKey','searchArgs','resultsPath','urlKey','titleKey','snippetKey','readTool','readUrlKey','readArgs','contentPath'],'binding');
    text(b.id,'binding.id',100); assert(!ids.has(b.id),'来源 binding.id 重复'); ids.add(b.id);
    assert(b.searchTool || b.readTool, '每个来源至少配置 searchTool 或 readTool');
    for(const key of ['searchTool','readTool']) if(b[key]) {
      text(b[key],key,200); assert(b[key].startsWith('mcp_')||b[key]===(key==='searchTool'?'web_search':'web_fetch'),`${key} 仅支持 mcp_ 工具或 DSH 内置 ${key==='searchTool'?'web_search':'web_fetch'}`);
    }
    for(const key of ['searchQueryKey','readUrlKey','resultsPath','urlKey','titleKey','snippetKey','contentPath']) if(b[key]!==undefined) {
      text(b[key],key,300,true);
      assert(!b[key].split('.').some(p=>['__proto__','constructor','prototype'].includes(p)),`${key} 含非法字段`);
    }
    for(const key of ['searchArgs','readArgs']) if(b[key]!==undefined) {
      plain(b[key],key); assert(JSON.stringify(b[key]).length<20000,`${key} 过长`);
    }
  }
  return structuredClone(input);
}

export class Settings {
  constructor(directory) {
    this.file=join(directory,'settings.json');
    if(!existsSync(this.file)) writeFileSync(this.file,JSON.stringify(DEFAULT_SETTINGS,null,2)+'\n',{flag:'wx'});
    this.value=validateSettings(JSON.parse(readFileSync(this.file,'utf8')));
  }
  get() { return structuredClone(this.value); }
  update(value) {
    const next=validateSettings(value);
    const backup=`${this.file}.${Date.now()}-${randomUUID().slice(0,8)}.bak`;
    copyFileSync(this.file,backup);
    const temporary=`${this.file}.${randomUUID()}.tmp`;
    writeFileSync(temporary,JSON.stringify(next,null,2)+'\n',{flag:'wx'});
    renameSync(temporary,this.file); this.value=next;
    return {settings:this.get(),backup};
  }
}
