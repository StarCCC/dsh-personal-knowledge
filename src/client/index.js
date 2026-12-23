import * as React from 'react';
import { CONFIG_REMOTE } from '../config-wire.js';
import { ConfigurationPage } from './page.js';
import { zh,en } from './locales.js';
import { AnswerReferences,AnswerReference } from './answer-references.js';

export const inject=['slots','locale','remote'];
export async function apply(ctx) {
  ctx.effect(()=>ctx.locale.register('personalKnowledge',{zh,en}));
  await ctx.remote.$mount(CONFIG_REMOTE);
  let models=async()=>({ok:false,error:{message:'Model catalog unavailable'}});
  ctx.inject(['remote.models'],child=>{
    models=()=>child.remote.models.catalog();
    child.effect(()=>()=>{models=async()=>({ok:false,error:{message:'Model catalog unavailable'}});});
  });
  ctx.inject(['remote.knowledgeConfig'],child=>{
    const call=async(method,args)=>{
      const response=await child.remote.knowledgeConfig[method](...(args===undefined?[]:[args]));
      if(!response.ok)throw new Error(response.error.message||response.error.code);
      if(!response.value.success)throw new Error(response.value.message);
      return response.value.state;
    };
    const api={state:()=>call('state'),save:args=>call('save',args),switchDirectory:args=>call('switchDirectory',args),testSource:args=>call('testSource',args),models:()=>models()};
    const surfaces=new Map();
    const surface=sessionId=>{
      if(!surfaces.has(sessionId))surfaces.set(sessionId,new AnswerReferences(sessionId,args=>call('answerLabels',args)));
      // Slot inject faces may be cached by DSH: retain the lightweight controller
      // until unload; its listeners, labels and timers are released on unmount.
      return surfaces.get(sessionId);
    };
    child.effect(()=>()=>{for(const value of surfaces.values())value.dispose();surfaces.clear();});
    child.on('connection/reset',()=>{for(const value of surfaces.values())value.invalidate();});
    const switchDirectory=api.switchDirectory;
    api.switchDirectory=async args=>{const result=await switchDirectory(args);for(const value of surfaces.values())value.invalidate();return result;};
    const Page=props=>React.createElement(ConfigurationPage,{...props,api,locale:child.locale});
    for(const [name,key] of [['plugins.bundle.config','dsh-personal-knowledge'],['plugins.row.config','dsh-personal-knowledge#personal-knowledge']]) {
      child.slots.inject(name,()=>child.slots.register({name,key,locale:'personalKnowledge'},Page));
    }
    child.slots.inject('conversation.chat.assistant-actions',()=>child.slots.register({
      name:'conversation.chat.assistant-actions',id:'personal-knowledge-answer',order:20,locale:'personalKnowledge',
      inject:sessionId=>({references:surface(sessionId)}),
    },AnswerReference));
  });
}
