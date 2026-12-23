import { randomUUID } from 'node:crypto';
import { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools';
import { NetworkGateway,externalArguments } from './network.js';
import { DEFAULT_SETTINGS,validateSettings } from './settings.js';
import { assert,publicUrl,text } from './validation.js';

// Runs the production gateway against a memory-only sink. Tests never save settings or sources.
export async function testSource(runtime,{binding,timeoutSeconds,kind,input},signal) {
  const settings=structuredClone(DEFAULT_SETTINGS);settings.network={timeoutSeconds,bindings:[binding]};
  validateSettings(settings);assert(['search','read'].includes(kind),'未知测试类型');
  text(input,'测试输入',kind==='search'?2000:8192);if(kind==='read')publicUrl(input);
  const toolName=binding[`${kind}Tool`];
  if(!toolName)return {kind,status:'unsupported',message:kind==='search'?'该来源未配置搜索工具。':'该来源未配置正文读取工具；可使用其他来源的读取工具。'};
  const tool=runtime.get(toolName);
  if(!tool)return {kind,status:'unavailable',message:'未发现全局工具。请检查 DSH 连接；仅会话可见的工具需在对应对话中测试。'};
  const args=externalArguments(binding,kind,input);
  const violations=validateJsonSchemaValue(tool.parameters,args,'');
  if(violations.length)return {kind,status:'invalid-arguments',message:`参数与工具 schema 不匹配：${violations.join('; ').slice(0,1200)}`};
  const store={transaction:fn=>fn(),source:value=>({...value,id:randomUUID(),fetchedAt:new Date().toISOString()})};
  const gateway=new NetworkGateway(runtime,store,{get:()=>settings});
  const exec={callId:randomUUID(),token:Symbol('source-test'),signal};
  try {
    if(kind==='search') {
      const result=await gateway.call(kind,{query:input,reason:'用户在配置页测试来源',localReceipt:gateway.searched(undefined,input)},exec);
      const provider=result.providers[0];
      return {kind,status:provider.needsMapping?'needs-mapping':provider.invalidResults?'invalid-results':result.results.length?'ok':'empty',
        resultCount:result.results.length,invalidResults:provider.invalidResults,truncated:result.truncated,
        message:provider.needsMapping?'工具调用成功，但未提取到结果数组，请检查结果路径和返回格式。':
          provider.invalidResults?'已提取数组，但部分结果缺少有效 HTTP(S) 链接，请检查 URL 字段映射。':
          result.results.length?'搜索结果已成功解析，可参与聚合。':'返回有效空数组；格式匹配，本次搜索没有结果。'};
    }
    const result=await gateway.call(kind,{url:input},exec);
    return {kind,status:'ok',characters:result.source.content.length,truncated:result.contentTruncated,message:'正文已成功提取；测试内容未写入知识库。'};
  } catch(error) {
    return {kind,status:'failed',message:String(error.message).slice(0,1500)};
  }
}
