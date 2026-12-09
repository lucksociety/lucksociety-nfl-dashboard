import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname} from 'node:path';
import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
export class Store {
 constructor(file,key){
  if(!Buffer.isBuffer(key)||key.length!==32)throw Error('A 32-byte local encryption key is required');
  mkdirSync(dirname(file),{recursive:true,mode:0o700});this.db=new DatabaseSync(file);chmodSync(file,0o600);this.key=key;
  this.db.exec(`PRAGMA auto_vacuum=INCREMENTAL; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
   CREATE TABLE IF NOT EXISTS kv(ns TEXT,k TEXT,v TEXT,expires INTEGER,PRIMARY KEY(ns,k));
   CREATE TABLE IF NOT EXISTS jobs(id TEXT PRIMARY KEY,state TEXT,params TEXT,result TEXT,created INTEGER,updated INTEGER,due INTEGER,kind TEXT);
   CREATE TABLE IF NOT EXISTS steps(job TEXT,name TEXT,state TEXT,value TEXT,wake INTEGER,tries INTEGER DEFAULT 0,PRIMARY KEY(job,name));
   CREATE TABLE IF NOT EXISTS marks(k TEXT PRIMARY KEY,v TEXT);`);
 }
 encode(value){const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',this.key,iv);const bytes=Buffer.concat([cipher.update(JSON.stringify({value}),'utf8'),cipher.final()]);return Buffer.concat([iv,cipher.getAuthTag(),bytes]).toString('base64');}
 decode(value){if(value==null)return undefined;const bytes=Buffer.from(value,'base64'),dec=createDecipheriv('aes-256-gcm',this.key,bytes.subarray(0,12));dec.setAuthTag(bytes.subarray(12,28));return JSON.parse(Buffer.concat([dec.update(bytes.subarray(28)),dec.final()]).toString('utf8')).value;}
 transaction(fn){this.db.exec('BEGIN IMMEDIATE');try{const value=fn();this.db.exec('COMMIT');return value;}catch(e){this.db.exec('ROLLBACK');throw e;}}
 kv(ns){const s=this;return {
  async get(k,options){const row=s.db.prepare('SELECT v,expires FROM kv WHERE ns=? AND k=?').get(ns,k);if(!row||row.expires&&row.expires<=Date.now())return null;const value=s.decode(row.v);const type=typeof options==='string'?options:options?.type;return type==='json'?JSON.parse(value):type==='arrayBuffer'?new TextEncoder().encode(value).buffer:value;},
  async put(k,value,options={}){if(typeof value!=='string')throw Error('KV values must be strings');const expires=options.expiration?options.expiration*1000:options.expirationTtl?Date.now()+options.expirationTtl*1000:null;s.db.prepare('INSERT OR REPLACE INTO kv VALUES(?,?,?,?)').run(ns,k,s.encode(value),expires);},
  async delete(k){s.db.prepare('DELETE FROM kv WHERE ns=? AND k=?').run(ns,k);},
  async list({prefix='',cursor='',limit=1000}={}){limit=Math.max(1,Math.min(1000,limit));const rows=s.db.prepare('SELECT k FROM kv WHERE ns=? AND k>=? AND k<? AND k>? AND (expires IS NULL OR expires>?) ORDER BY k LIMIT ?').all(ns,prefix,prefix+'\uffff',cursor,Date.now(),limit+1);const keys=rows.slice(0,limit).map(r=>({name:r.k}));return {keys,list_complete:rows.length<=limit,cursor:rows.length>limit?keys.at(-1).name:''};},
 };}
 maintenance(now=Date.now()){
  this.db.prepare('DELETE FROM kv WHERE expires IS NOT NULL AND expires<?').run(now);
  this.db.prepare("DELETE FROM steps WHERE job IN (SELECT id FROM jobs WHERE state IN ('complete','errored') AND updated<?)").run(now-86400000);
  this.db.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA incremental_vacuum(1000)');
 }
 close(){this.db.close();}
}
export function sqlStorage(file){mkdirSync(dirname(file),{recursive:true,mode:0o700});const db=new DatabaseSync(file);chmodSync(file,0o600);return {sql:{exec(sql,...args){const statement=db.prepare(sql);return /^\s*(SELECT|WITH|PRAGMA)/i.test(sql)?statement.all(...args):(statement.run(...args),[]);}},transactionSync(fn){db.exec('BEGIN IMMEDIATE');try{const result=fn();db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}},close:()=>db.close()};}
