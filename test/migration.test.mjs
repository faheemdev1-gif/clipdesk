import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {testDb} from '../test-support/database.mjs';
import {migrate} from '../scripts/migrate-sqlite.mjs';
test('migrates real SQLite records to PostgreSQL without copying public counters or sessions',async()=>{
 const source=new DatabaseSync(':memory:'),db=testDb();
 try{
  source.exec(`
   CREATE TABLE settings(key TEXT,value TEXT);
   CREATE TABLE channels(id INTEGER,name TEXT,ref TEXT,account TEXT,niche TEXT,status TEXT,created_at TEXT,source TEXT);
   CREATE TABLE campaigns(id INTEGER,name TEXT,client TEXT,budget_cents INTEGER,rate_cents INTEGER,min_views INTEGER,status TEXT,notes TEXT,created_at TEXT);
   CREATE TABLE videos(id INTEGER,channel_id INTEGER,campaign_id INTEGER,yt_id TEXT,title TEXT,status TEXT,created_at TEXT,notes TEXT,reported_views INTEGER,reward_cents INTEGER,reported_at TEXT,report_source TEXT);
   CREATE TABLE tasks(id INTEGER,channel_id INTEGER,campaign_id INTEGER,title TEXT,due TEXT,status TEXT,created_at TEXT);
   INSERT INTO channels VALUES(8,'My Channel','@mychannel','','','Active','2026-12-01T00:00:00Z','manual');
   INSERT INTO campaigns VALUES(3,'Launch','Brand',10000,100,1000,'Active','','2026-12-01T00:00:00Z');
   INSERT INTO videos VALUES(5,8,3,'AbC123dEf45','Clip','Approved','2026-12-01T00:00:00Z','',1200,120,'2026-12-02T00:00:00Z','Imported report');
   INSERT INTO tasks VALUES(4,8,3,'Review','2026-12-26','Open','2026-12-01T00:00:00Z');
  `);
  assert.deepEqual(await migrate(source,db),{channels:1,campaigns:1,videos:1,tasks:1});
  assert.equal((await db.one('SELECT reward_cents FROM videos WHERE id=5')).reward_cents,120);
  assert.equal((await db.all('SELECT * FROM metrics')).length,0);
  assert.equal((await db.all('SELECT * FROM sessions')).length,0);
  const next=await db.insert("INSERT INTO channels(name,ref,created_at) VALUES ('Second','@second','2026-12-01T00:00:00Z')");assert.equal(next,9);
  await assert.rejects(()=>migrate(source,db),/must be empty/);
 }finally{source.close();await db.close();}
});
