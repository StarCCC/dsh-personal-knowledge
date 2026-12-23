import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol';
import { CONFIG_REMOTE } from './config-wire.js';

// Strict, explicitly registered descriptors: no source-mode discovery or arbitrary HTTP route.
export class KnowledgeConfigRemote extends TypertRemoteService {
  static inject=['typert'];
  constructor(ctx,{api}) {
    super(ctx,'knowledgeConfig');this.api=api;
    ctx.typert.register({package:CONFIG_REMOTE.package,face:'host',schemas:[],
      model:{services:[],events:[],objects:[]},invocations:CONFIG_REMOTE.descriptors});
  }
  state() {return this.result(()=>this.api.snapshot());}
  answerLabels(request) {return this.result(()=>this.api.answerLabels(request));}
  save(request) {return this.result(()=>this.api.save(request));}
  switchDirectory(request) {return this.result(()=>this.api.switchDirectory(request));}
  async testSource(request) {
    try{return {success:true,state:await this.api.testSource(request)};}
    catch(error){return {success:false,message:String(error.message)};}
  }
  result(operation) {
    try {return {success:true,state:operation()};}
    catch(error){return {success:false,message:String(error.message)};}
  }
}
