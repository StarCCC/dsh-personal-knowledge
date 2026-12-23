import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, realpathSync, unlinkSync } from 'node:fs';
import { resolve, join, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import { KnowledgeStore } from './store.js';
import { Settings, validateSettings } from './settings.js';
import { backupDatabase } from './database.js';
import { assert, oneOf } from './validation.js';

// The anchor stays where 0.1.0 kept its data. A small pointer survives package reinstall.
export class DataLocation {
  constructor(anchor) {
    mkdirSync(anchor,{recursive:true});this.anchor=realpathSync(anchor);this.pointer=join(this.anchor,'location.json');
    let directory=this.anchor;
    if(existsSync(this.pointer)) {
      const saved=JSON.parse(readFileSync(this.pointer,'utf8'));
      assert(saved.version===1&&isAbsolute(saved.dataDir),'无法识别 location.json，未创建替代知识库');
      directory=saved.dataDir;
      assert(existsSync(join(directory,'knowledge.sqlite'))&&existsSync(join(directory,'settings.json')),'已选数据目录不可用；请恢复目录或 location.json，不会自动创建空库');
    }
    this.current=this.open(directory);
  }
  open(directory) {
    mkdirSync(directory,{recursive:true});directory=realpathSync(directory);
    if(existsSync(join(directory,'settings.json')))validateSettings(JSON.parse(readFileSync(join(directory,'settings.json'),'utf8')));
    const store=new KnowledgeStore(join(directory,'knowledge.sqlite'));
    try {return {directory,store,settings:new Settings(directory)};}catch(error){store.close();throw error;}
  }
  switch(directory,mode) {
    assert(isAbsolute(directory),'数据目录必须是绝对路径');oneOf(mode,['copy','open'],'directoryMode');
    directory=resolve(directory);mkdirSync(directory,{recursive:true});directory=realpathSync(directory);
    if(directory===this.current.directory)return this.current;
    const db=join(directory,'knowledge.sqlite');const settingsFile=join(directory,'settings.json');let next;
    try {
      if(mode==='copy') {
        assert(!existsSync(db)&&!existsSync(settingsFile)&&!existsSync(`${db}.lock`),'目标已有知识库、配置或锁；复制不会覆盖。请使用打开已有知识库，或选择其他目录。');
        // VACUUM INTO is a consistent snapshot; never move/delete the current data.
        backupDatabase(this.current.store.db,db);
        writeFileSync(settingsFile,JSON.stringify(this.current.settings.get(),null,2)+'\n',{flag:'wx'});
      } else assert(existsSync(db)&&existsSync(settingsFile),'打开已有知识库需要 knowledge.sqlite 和 settings.json；不会新建空库。');
      next=this.open(directory);
      assert(next.store.db.prepare('PRAGMA quick_check').get().quick_check==='ok','目标数据库完整性检查失败');
      const temporary=`${this.pointer}.${randomUUID()}.tmp`;
      try {
        writeFileSync(temporary,JSON.stringify({version:1,dataDir:directory},null,2)+'\n',{flag:'wx'});
        renameSync(temporary,this.pointer);
      } finally {if(existsSync(temporary))unlinkSync(temporary);}
    } catch(error) {
      // Preserve any completed copy. Never delete a target another process may have opened.
      next?.store.close();
      throw error;
    }
    const previous=this.current;this.current=next;
    previous.store.close();return next;
  }
}
