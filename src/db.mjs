import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { date } from './domain.mjs';
export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), {recursive:true, mode:0o700});
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS channels (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, ref TEXT NOT NULL COLLATE NOCASE UNIQUE,
      account TEXT NOT NULL DEFAULT '', niche TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL, source TEXT NOT NULL DEFAULT 'manual'
    );
    CREATE TABLE IF NOT EXISTS campaigns (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, client TEXT NOT NULL DEFAULT '', budget_cents INTEGER NOT NULL,
      rate_cents INTEGER NOT NULL, min_views INTEGER NOT NULL, status TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS videos (
      id INTEGER PRIMARY KEY, channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL, yt_id TEXT UNIQUE,
      title TEXT NOT NULL, status TEXT NOT NULL, created_at TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '',
      reported_views INTEGER, reward_cents INTEGER, reported_at TEXT, report_source TEXT,
      sync_state TEXT NOT NULL DEFAULT 'Not synced', synced_at TEXT
    );
    CREATE TABLE IF NOT EXISTS metrics (
      id INTEGER PRIMARY KEY, video_id INTEGER NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      views INTEGER, likes INTEGER, comments INTEGER, recorded_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS metrics_video_at ON metrics(video_id, recorded_at);
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY, channel_id INTEGER REFERENCES channels(id) ON DELETE CASCADE,
      campaign_id INTEGER REFERENCES campaigns(id) ON DELETE SET NULL, title TEXT NOT NULL,
      due TEXT, status TEXT NOT NULL DEFAULT 'Open', created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, detail TEXT NOT NULL,
      started_at TEXT NOT NULL, ended_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const x=fn(); db.exec('COMMIT'); return x; }
  catch(e) { db.exec('ROLLBACK'); throw e; }
}
export function seedDemo(db) {
  if (db.prepare("SELECT value FROM settings WHERE key='seeded'").get()) return;
  transaction(db, () => {
    const now=date();
    const channels=[['Northline Studio','@northline-demo','Team A','Business','Active'],['Brightside Clips','@brightside-demo','Team A','Lifestyle','Active'],['Momentum Media','@momentum-demo','Team B','Finance','Active'],['Frame & Focus','@framefocus-demo','Team B','Education','Paused'],['The Daily Cut','@dailycut-demo','Team A','Podcast','Active'],['Studio Atlas','@atlas-demo','Team C','Technology','Active']];
    const add=db.prepare('INSERT INTO channels(name,ref,account,niche,status,created_at,source) VALUES (?,?,?,?,?,?,?)');
    channels.forEach(c=>add.run(...c,now,'demo'));
    const ca=db.prepare('INSERT INTO campaigns(name,client,budget_cents,rate_cents,min_views,status,notes,created_at) VALUES (?,?,?,?,?,?,?,?)');
    ca.run('Founders in Focus','Northstar',200000,120,10000,'Active','Interview highlights',now);
    ca.run('Everyday Better','Oak & Co.',100000,100,5000,'Active','Lifestyle short-form campaign',now);
    ca.run('Future of Work','Studio Seven',150000,150,10000,'Paused','Technology and education',now);
    const v=db.prepare('INSERT INTO videos(channel_id,campaign_id,yt_id,title,status,created_at,reported_views,reward_cents,reported_at,report_source,sync_state,synced_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
    const m=db.prepare('INSERT INTO metrics(video_id,views,likes,comments,recorded_at) VALUES (?,?,?,?,?)');
    const titles=['The first 90 days','What nobody tells founders','A better morning routine','The power of consistency','Money habits that matter','What AI changes at work','Start with one small step','Lessons from a CEO','The 20-minute rule','Think differently','From idea to execution','The future of learning'];
    titles.forEach((t,i)=>{
      const views=[48200,31700,24200,18300,15600,12200,7900,6500,3100,2100,1800,800][i];
      const id=v.run(i%6+1,i%3+1,null,t,i<5?'Approved':i<9?'Submitted':'Published',now,views,Math.round(views/1000*120),now,'demo','Demo',now).lastInsertRowid;
      for(let d=6;d>=0;d--) m.run(id,Math.round(views*(7-d)/7),Math.round(views*.035*(7-d)/7),Math.round(views*.001*(7-d)/7),new Date(Date.now()-d*86400000).toISOString());
    });
    db.prepare('INSERT INTO tasks(channel_id,campaign_id,title,due,status,created_at) VALUES (?,?,?,?,?,?)').run(1,1,'Review next interview clip',now.slice(0,10),'Open',now);
    db.prepare('INSERT INTO tasks(channel_id,campaign_id,title,due,status,created_at) VALUES (?,?,?,?,?,?)').run(2,2,'Confirm published video link',now.slice(0,10),'Open',now);
    db.prepare('INSERT INTO runs(kind,state,detail,started_at,ended_at) VALUES (?,?,?,?,?)').run('Demo sync','Success','Fictional example; no API call made.',now,now);
    db.prepare("INSERT INTO settings(key,value) VALUES ('seeded','1')").run();
  });
}
