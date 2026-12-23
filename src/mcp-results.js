import { assert } from './validation.js';

export const at=(object,path)=>path?path.split('.').reduce((o,k)=>o?.[k],object):object;
const blocks=value=>Array.isArray(value)?value:Array.isArray(value?.content)?value.content:[];
export const textOf=value=>typeof value==='string'?value:
  Array.isArray(value)||Array.isArray(value?.content)?blocks(value).filter(c=>c?.type==='text'&&typeof c.text==='string').map(c=>c.text).join('\n'):JSON.stringify(value);

function parseText(text) {
  try {return [JSON.parse(text)];}catch{}
  // Only explicitly fenced JSON, never guess a JSON substring inside prose.
  const values=[];
  for(const match of text.matchAll(/```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```/gi)) {
    try{values.push(JSON.parse(match[1]));}catch{}
  }
  return values;
}

function envelopeError(value) {
  if(!value||typeof value!=='object'||Array.isArray(value))return false;
  return value.isError===true||value.success===false||value.ok===false||
    (value.error!=null&&value.error!==false&&value.error!==0&&value.error!=='')||
    ['error','failed','failure'].includes(value.status)||
    (typeof value.statusCode==='number'&&value.statusCode>=400)||
    (value.base_resp?.status_code!=null&&Number(value.base_resp.status_code)!==0);
}
function textError(value) {
  return typeof value==='string'&&value.length<1000&&/^(?:error\s*[:：]|(?:HTTP\s*)?(?:401|403|429|5\d\d)\b|(?:quota exceeded|rate limit exceeded|unauthorized|forbidden|insufficient (?:quota|credits)|access denied|请求失败|额度不足|限流)(?:[\s.:：！!]|$))/i.test(value.trim());
}

export function decodeMcp(value) {
  const texts=typeof value==='string'?[value]:blocks(value).filter(c=>c?.type==='text'&&typeof c.text==='string').map(c=>c.text);
  const parsed=texts.flatMap(parseText);
  // Some servers split one JSON document into several text blocks.
  if(!parsed.length&&texts.length>1)parsed.push(...parseText(texts.join('\n')));
  const direct=[value,value?.structuredContent].filter(v=>v&&typeof v==='object');
  const roots=[...direct,...parsed];
  assert(!roots.some(envelopeError)&&!texts.some(textError)&&!parsed.some(textError),
    '外部服务返回错误信封或明确错误文本（可能是鉴权、限流或额度问题）；未保存为知识来源。');
  return {direct,parsed,texts,roots};
}

export function searchItems(value,binding) {
  const decoded=decodeMcp(value);
  const select=root=>binding.resultsPath?at(root,binding.resultsPath):root?.results??(Array.isArray(root)&&!root.some(v=>v?.type==='text')?root:undefined);
  // structuredContent and content often duplicate the same result; prefer structured data.
  for(const root of decoded.direct) {const data=select(root);if(Array.isArray(data))return data;}
  const arrays=decoded.parsed.map(select).filter(Array.isArray);
  return arrays.length?arrays.flat():undefined;
}

export function pageBody(value,binding) {
  const decoded=decodeMcp(value);
  if(binding.contentPath) {
    for(const root of decoded.direct) {
      const selected=at(root,binding.contentPath);
      if(selected===undefined)continue;
      // A path can point to text blocks, a JSON text envelope, or the final body.
      const body=pageBody(selected,{});if(body.trim())return body;
    }
    const selected=decoded.parsed.map(root=>at(root,binding.contentPath)).filter(v=>v!==undefined);
    if(selected.length)return selected.map(value=>pageBody(value,{})).join('\n');
    throw new Error('未找到有效正文，请检查 contentPath（路径也作用于文本解码后的 JSON）');
  }
  const conventionalBody=root=>{
    for(const key of ['markdown','text','content'])if(typeof root?.[key]==='string') {
      const nested=parseText(root[key]);
      if(nested.length)continue;
      assert(!textError(root[key]),'外部服务返回错误文本，未保存正文');
      if(root[key].trim())return root[key];
    }
  };
  for(const root of decoded.direct) {const body=conventionalBody(root);if(body)return body;}
  if(decoded.parsed.length) {
    const strings=decoded.parsed.map(v=>typeof v==='string'?v:conventionalBody(v));
    if(strings.every(v=>typeof v==='string'&&v.trim()))return strings.join('\n');
    throw new Error('正文返回 JSON，但未找到正文文本；请配置 contentPath，不会把整个 JSON 当作文章');
  }
  const body=decoded.texts.join('\n');
  assert(body.trim(),'来源未返回可读取的文本正文；请检查 contentPath，图片和资源链接不自动读取');
  return body;
}
