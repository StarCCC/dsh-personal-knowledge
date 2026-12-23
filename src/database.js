import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, openSync, closeSync, writeFileSync, readFileSync, unlinkSync, existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

export const SCHEMA_VERSION = 1;
const APPLICATION_ID = 0x4b423031;
export const migrations = [{ version: 1, up(db) {
  db.exec(`
    CREATE TABLE metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO metadata VALUES ('revision', '0');
    CREATE TABLE objects (id TEXT PRIMARY KEY, kind TEXT NOT NULL, data TEXT NOT NULL,
      revision INTEGER NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE INDEX objects_kind ON objects(kind);
    CREATE TABLE captures (id TEXT PRIMARY KEY, fingerprint TEXT UNIQUE NOT NULL, data TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL, processed_by TEXT);
    CREATE TABLE jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, data TEXT NOT NULL,
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE changes (id TEXT PRIMARY KEY, job_id TEXT UNIQUE, data TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX captures_status ON captures(status, created_at);
  `);
} }];

function acquireLock(path) {
  const token = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, 'wx');
      try { writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: new Date().toISOString() })); }
      finally { closeSync(fd); }
      return () => {
        try { if (JSON.parse(readFileSync(path, 'utf8')).token === token) unlinkSync(path); }
        catch (e) { if (e.code !== 'ENOENT') throw e; }
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let owner;
      try { owner = JSON.parse(readFileSync(path, 'utf8')); }
      catch { throw new Error(`数据目录锁无法识别，请先关闭所有 DSH，再检查 ${path}`); }
      if (!Number.isInteger(owner.pid) || owner.pid <= 0) throw new Error(`无效数据锁：${path}`);
      let alive = true;
      try { process.kill(owner.pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
      if (alive) throw new Error(`知识库已由进程 ${owner.pid} 打开。请不要同时运行两个 DSH 使用同一目录。`);
      // A dead owner cannot be writing. An unparseable/live lock is never removed.
      try { if (JSON.parse(readFileSync(path, 'utf8')).token === owner.token) unlinkSync(path); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  throw new Error('数据目录正在被另一进程打开，请重试');
}

export function openDatabase(file, options = {}) {
  const steps = options.migrations ?? migrations;
  const target = steps.at(-1)?.version ?? 0;
  if (steps.some((step, i) => step.version !== i + 1)) throw new Error('迁移版本必须连续，从 1 开始');
  const absolute = resolve(file);
  mkdirSync(dirname(absolute), { recursive: true });
  const path = join(realpathSync(dirname(absolute)), absolute.split(/[\\/]/).at(-1));
  const unlock = acquireLock(`${path}.lock`);
  let db;
  let backupPath;
  try {
    db = new DatabaseSync(path);
    db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=FULL;');
    const version = Number(db.prepare('PRAGMA user_version').get().user_version);
    const app = Number(db.prepare('PRAGMA application_id').get().application_id);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
    if (version > target) throw new Error(`数据格式 v${version} 高于插件支持的 v${target}，已停止写入。请安装较新插件。`);
    if ((version === 0 && tables.length) || (version > 0 && app !== APPLICATION_ID)) {
      throw new Error('已有数据库不属于此插件，拒绝初始化或覆盖');
    }
    if (version > 0) {
      for (const name of ['metadata', 'objects', 'captures', 'jobs', 'changes']) {
        if (!tables.some(row => row.name === name)) throw new Error(`数据库结构与版本不符，缺少 ${name}`);
      }
    }
    if (version < target) {
      if (version > 0) {
        const folder = options.backupDirectory ?? join(dirname(path), 'backups');
        mkdirSync(folder, { recursive: true });
        backupPath = join(folder, `before-v${version}-to-v${target}-${Date.now()}-${randomUUID().slice(0, 8)}.sqlite`);
        db.prepare('VACUUM INTO ?').run(backupPath);
        const check = new DatabaseSync(backupPath, { readOnly: true });
        try {
          if (check.prepare('PRAGMA quick_check').get().quick_check !== 'ok') throw new Error('迁移备份校验失败');
        } finally { check.close(); }
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const step of steps.filter(s => s.version > version)) step.up(db);
        db.exec(`PRAGMA application_id=${APPLICATION_ID}; PRAGMA user_version=${target}; COMMIT;`);
      } catch (e) { db.exec('ROLLBACK'); throw e; }
    }
    // Additive indexes preserve v1 data and remain readable by older releases.
    db.exec('CREATE INDEX IF NOT EXISTS jobs_created ON jobs(created_at DESC,id DESC); CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status,created_at DESC,id DESC);');
    let closed = false;
    return { db, path, backupPath, close() {
      if (closed) return;
      db.close(); closed = true; unlock();
    } };
  } catch (e) {
    try { db?.close(); } finally { unlock(); }
    throw e;
  }
}

export function backupDatabase(db, file) {
  if (existsSync(file)) throw new Error('备份目标已存在，拒绝覆盖');
  mkdirSync(dirname(file), { recursive: true });
  db.prepare('VACUUM INTO ?').run(resolve(file));
  return resolve(file);
}
