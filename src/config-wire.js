import { z } from 'zod';

const codec=(name,schema)=>({mode:'strict',typeSymbol:`dsh-personal-knowledge#${name}`,create:()=>schema});
const result=codec('ConfigurationResult',z.json());
const save=z.strictObject({expectedToken:z.string(),settings:z.json()});
const directory=z.strictObject({expectedToken:z.string(),dataDir:z.string().min(1),mode:z.enum(['copy','open'])});
const testSource=z.strictObject({binding:z.json(),timeoutSeconds:z.number().int().min(5).max(180),kind:z.enum(['search','read']),input:z.string().min(1).max(8192)});
export const CONFIG_REMOTE={package:'dsh-personal-knowledge',descriptors:[
  ['state',null],['save',save],['switchDirectory',directory],['testSource',testSource],
  ['answerLabels',z.strictObject({sessionId:z.string().min(1).max(500),messageIds:z.array(z.string().min(1).max(500)).max(100)})],
].map(([method,schema])=>({id:`dsh-personal-knowledge#knowledgeConfig/${method}`,service:'knowledgeConfig',namespace:'knowledgeConfig',method,
  invocation:{kind:'direct'},parameters:schema?[{name:'request',wire:'request',source:'json',codec:codec(method,schema)}]:[],result}))};
