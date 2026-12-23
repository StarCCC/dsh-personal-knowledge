import test from 'node:test';
import assert from 'node:assert/strict';
import { testSource } from '../src/source-test.js';

test('来源诊断区分空结果、无效链接、业务错误、未配置读取与成功正文',async()=>{
  let payload={error:0,results:[]};let calls=0;
  const runtime={get:()=>({parameters:{type:'object',additionalProperties:true}}),async execute(input){
    calls++;
    const call=input.calls[0];
    return {results:[{callId:call.id,result:{isError:false,value:payload}}],additionalContexts:[],concluded:false};
  }};
  const request={binding:{id:'probe',searchTool:'mcp__probe',readTool:'mcp__read'},kind:'search',input:'主题',timeoutSeconds:5};
  const signal=new AbortController().signal;
  assert.equal((await testSource(runtime,request,signal)).status,'empty');
  payload={results:[{title:'缺少链接'}]};const invalid=await testSource(runtime,request,signal);assert.equal(invalid.status,'invalid-results');assert.equal(invalid.invalidResults,1);
  payload={content:[{type:'text',text:JSON.stringify({error:{code:429}})}]};assert.equal((await testSource(runtime,request,signal)).status,'failed');
  const read={...request,kind:'read',input:'https://example.com'};
  assert.equal((await testSource(runtime,read,signal)).status,'failed');
  payload={structuredContent:{markdown:'正常正文'}};const found=await testSource(runtime,read,signal);assert.equal(found.status,'ok');assert.equal(found.characters,4);
  const before=calls;assert.equal((await testSource(runtime,{...read,binding:{id:'probe',searchTool:'mcp__probe'}},signal)).status,'unsupported');assert.equal(calls,before);
});
