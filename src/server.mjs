import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { openDb, seedDemo, transaction } from './db.mjs';
import { createYouTube, purgePublicData } from './youtube.mjs';
import { fail, str, int, money, enumVal, videoId, channelRef, date, canonicalUrl, statuses, channelsStatuses, csvParse, csvCell } from './domain.mjs';
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const sha=x=>createHash('sha256').update(x).digest('hex');
const match=(a,b)=>timingSafeEqual(Buffer.from(sha(a)),Buffer.from(sha(b)));
const envBool=(v,d=false)=>v===undefined?d:v==='true';
export function loadConfig(env=process.env) {
  const demo=envBool(env.DEMO_MODE);
  const c={host:env.HOST||'127.0.0.1',port:Number(env.PORT||3000),dbPath:env.DB_PATH||resolve(ROOT,'data/clipdesk.sqlite'),demo,
    username:env.ADMIN_USERNAME||'admin',password:env.ADMIN_PASSWORD||'',secureCookie:envBool(env.SECURE_COOKIE),origin:env.APP_ORIGIN||'',apiKey:env.YOUTUBE_API_KEY||'',interval:Number(env.SYNC_INTERVAL_MINUTES||30)};
  if(c.password.length<12 || (!demo && c.password==='change-this-to-a-long-unique-password')) throw Error('Set ADMIN_PASSWORD to a unique password of at least 12 characters.');
  if(!Number.isInteger(c.port)||c.port<0||c.port>65535||!Number.isFinite(c.interval)||c.interval<5) throw Error('Invalid PORT or SYNC_INTERVAL_MINUTES (minimum 5).');
  if(c.origin && new URL(c.origin).origin !== c.origin) throw Error('APP_ORIGIN must be an origin with no trailing slash.');
  return c;
}
export function createApp(config, fetchImpl=fetch) {
  const db=openDb(config.dbPath), yt=createYouTube(config.apiKey,fetchImpl);
  if(config.demo) seedDemo(db);
  else if(db.prepare("SELECT value FROM settings WHERE key='seeded'").get()) { db.close(); throw Error('Demo database cannot be used in live mode. Choose a new DB_PATH.'); }
  db.prepare("UPDATE runs SET state='Interrupted',ended_at=?,detail='Server restarted before completion.' WHERE state='Running'").run(date());
  let busy=false, timer=null;
  const attempts=new Map();
  const idOf=(v)=>{const n=int(v,'ID'); if(!n) fail(400,'Invalid ID'); return n;};
  const get=(table,id)=>{const x=db.prepare(`SELECT * FROM ${table} WHERE id=?`).get(idOf(id));if(!x)fail(404,'Record not found'); return x;};
  const optionalId=(table,v)=>v===null||v===''||v===undefined?null:get(table,v).id;
  function channelPayload(b) {return [str(b.name,'Name',120),channelRef(b.ref),str(b.account??'','Account label',120,false),str(b.niche??'','Niche',120,false),enumVal(b.status||'Active',channelsStatuses,'Status')];}
  function campaignPayload(b) {return [str(b.name,'Campaign name',120),str(b.client??'','Client',120,false),money(b.budget,'Budget'),money(b.rate,'Reward per 1,000 views'),int(b.min_views,'Minimum views',1e12),enumVal(b.status||'Active',['Active','Paused','Completed'],'Status'),str(b.notes??'','Notes',2000,false)];}
  function videoPayload(b) {
    const rawUrl=str(b.url??'','Video URL',1000,false);
    let vId=rawUrl?videoId(rawUrl):null;
    const status=enumVal(b.status||'Draft',statuses,'Status');
    if(!vId && status!=='Draft') fail(400,'A published video requires its YouTube link.');
    return [get('channels',b.channel_id).id,optionalId('campaigns',b.campaign_id),vId,str(b.title,'Title',160),status,str(b.notes??'','Notes',2000,false)];
  }
  function taskPayload(b) {
    const due=b.due||null;
    if(due && (!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))))fail(400,'Invalid due date');
    return [optionalId('channels',b.channel_id),optionalId('campaigns',b.campaign_id),str(b.title,'Task title',160),due,enumVal(b.status||'Open',['Open','In progress','Done'],'Status')];
  }
  function state() {
    purgePublicData(db);
    const channels=db.prepare('SELECT * FROM channels ORDER BY created_at DESC,id DESC').all();
    const campaigns=db.prepare('SELECT * FROM campaigns ORDER BY id DESC').all();
    const videos=db.prepare(`SELECT v.*,c.name channel_name,c.ref channel_ref,c.account,c.source channel_source,p.name campaign_name,p.min_views,
      m.views public_views,m.likes public_likes,m.comments public_comments,m.recorded_at metric_at
      FROM videos v JOIN channels c ON c.id=v.channel_id LEFT JOIN campaigns p ON p.id=v.campaign_id
      LEFT JOIN metrics m ON m.id=(SELECT id FROM metrics WHERE video_id=v.id ORDER BY recorded_at DESC,id DESC LIMIT 1)
      ORDER BY v.id DESC`).all().map(v=>({...v,url:v.yt_id?canonicalUrl(v.yt_id):null}));
    const tasks=db.prepare('SELECT t.*,c.name channel_name,p.name campaign_name FROM tasks t LEFT JOIN channels c ON t.channel_id=c.id LEFT JOIN campaigns p ON t.campaign_id=p.id ORDER BY t.id DESC').all();
    const runs=db.prepare('SELECT * FROM runs ORDER BY id DESC LIMIT 100').all();
    return {channels,campaigns,videos,tasks,runs,config:{demo:config.demo,youtubeConfigured:!!config.apiKey,interval:config.interval,busy}};
  }
  async function runSync(channelId=null) {
    if(busy)fail(409,'A sync is already running.');
    if(config.demo)fail(400,'Live sync is disabled in demo mode. Use a fresh live database.');
    if(!config.apiKey)fail(503,'Set YOUTUBE_API_KEY before starting a sync.');
    if(channelId)get('channels',channelId);
    busy=true; const runId=db.prepare("INSERT INTO runs(kind,state,detail,started_at) VALUES ('YouTube sync','Running','Retrieving known public videos',?)").run(date()).lastInsertRowid;
    try {
      purgePublicData(db);const r=await yt.sync(db,channelId);
      db.prepare('UPDATE runs SET state=?,detail=?,ended_at=? WHERE id=?').run(r.errors?'Partial':'Success',r.detail,date(),runId); return r;
    } catch {
      db.prepare("UPDATE runs SET state='Failed',detail='Sync could not finish.',ended_at=? WHERE id=?").run(date(),runId);
      fail(502,'Sync failed. Check run history and configuration.');
    } finally {busy=false;}
  }
  function importChannels(text) {
    const rows=csvParse(text);
    return transaction(db,()=>{
      let added=0,updated=0;
      rows.forEach((r,i)=>{
        try{
          const p=channelPayload({name:r.name||r.channel_name||r.channel,ref:r.ref||r.handle||r.channel_url||r.youtube_channel,account:r.account||r.whop_account||'',niche:r.niche||'',status:r.status||'Active'});
          const prev=db.prepare('SELECT id FROM channels WHERE ref=?').get(p[1]);
          if(prev){db.prepare('UPDATE channels SET name=?,ref=?,account=?,niche=?,status=? WHERE id=?').run(...p,prev.id);updated++;}
          else{db.prepare('INSERT INTO channels(name,ref,account,niche,status,created_at) VALUES (?,?,?,?,?,?)').run(...p,date());added++;}
        }catch(e){fail(400,`Channel row ${i+2}: ${e.message}`);}
      });return {added,updated};
    });
  }
  function importRewards(b) {
    const campaign=optionalId('campaigns',b.campaign_id);
    const records=csvParse(b.text);
    return transaction(db,()=>{
      let added=0,updated=0;
      const seen=new Set();
      records.forEach((r,i)=>{
        try{
          const vid=videoId(r.video_url||r.url||r.link||r.post_url||r.video_id);
          if(seen.has(vid))fail(400,'Duplicate video in import');seen.add(vid);
          const existing=db.prepare('SELECT * FROM videos WHERE yt_id=?').get(vid);
          let channel=existing?.channel_id;
          if(r.channel_ref||r.handle){
            const ch=db.prepare('SELECT id FROM channels WHERE ref=?').get(channelRef(r.channel_ref||r.handle));
            if(!ch)fail(400,'Register this channel first');
            if(channel && channel!==ch.id)fail(400,'Video already belongs to a different channel');
            channel=ch.id;
          }
          if(!channel)fail(400,'Provide channel_ref or register this video first');
          const rv=r.reported_views??r.verified_views??r.views;
          const rw=r.reward_usd??r.reward??r.earnings;
          const views=rv===''||rv===undefined?null:int(rv.replaceAll(',',''),'Reported views',1e12);
          const reward=rw===''||rw===undefined?null:money(rw.replace(/^\$/,'').replaceAll(',',''),'Reported reward');
          const rawStatus=r.status?.toLowerCase();
          const status=rawStatus==='pending'?'Submitted':statuses.find(s=>s.toLowerCase()===rawStatus)||existing?.status||'Submitted';
          if(rawStatus && rawStatus!=='pending' && !statuses.some(s=>s.toLowerCase()===rawStatus))fail(400,'Unsupported submission status; normalise to Submitted, Approved, Rejected or Paid');
          const title=str(r.title||existing?.title||'Imported clip','Title',160);
          const assigned=campaign??existing?.campaign_id??null;
          if(existing){db.prepare('UPDATE videos SET campaign_id=?,title=?,status=?,reported_views=?,reward_cents=?,reported_at=?,report_source=? WHERE id=?').run(assigned,title,status,views,reward,date(),'Imported report',existing.id);updated++;}
          else{db.prepare('INSERT INTO videos(channel_id,campaign_id,yt_id,title,status,created_at,reported_views,reward_cents,reported_at,report_source) VALUES (?,?,?,?,?,?,?,?,?,?)').run(channel,assigned,vid,title,status,date(),views,reward,date(),'Imported report');added++;}
        }catch(e){fail(400,`Report row ${i+2}: ${e.message}`);}
      });
      return {added,updated};
    });
  }
  const cookie=(token,age)=>`clipdesk_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`+(config.secureCookie?'; Secure':'');
  function session(req) {
    const token=(req.headers.cookie||'').match(/(?:^|;\s*)clipdesk_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if(!token) return null;
    const hash=sha(token),row=db.prepare('SELECT expires FROM sessions WHERE token_hash=?').get(hash);
    return row && row.expires>Date.now()?hash:null;
  }
  async function jsonBody(req) {
    if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))fail(415,'Expected application/json');
    const chunks=[];let total=0;for await(const chunk of req){total+=chunk.length;if(total>2_500_000)fail(413,'Request is too large');chunks.push(chunk);}
    try {const x=JSON.parse(Buffer.concat(chunks).toString());if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x;}catch{fail(400,'Invalid JSON object');}
  }
  function json(res,status,body) {res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(body));}
  const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','application/javascript; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],'/favicon.svg':['favicon.svg','image/svg+xml']};
  const server=http.createServer(async(req,res)=>{
    res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','DENY');res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    if(config.secureCookie)res.setHeader('Strict-Transport-Security','max-age=31536000');
    try {
      const u=new URL(req.url,'http://localhost'),p=u.pathname,method=req.method;
      if(method==='GET' && assets[p]){const [file,type]=assets[p];res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache'});res.end(await readFile(resolve(ROOT,'public',file)));return;}
      if(p==='/health'&&method==='GET')return json(res,200,{ok:true});
      if(!p.startsWith('/api/'))fail(404,'Not found');
      if(!['GET','HEAD'].includes(method)) {
        const origin=req.headers.origin;
        const expected=config.origin||((config.secureCookie?'https:':'http:')+'//'+req.headers.host);
        if(origin && origin!==expected)fail(403,'Request origin is not allowed');
        if(req.headers['sec-fetch-site']==='cross-site')fail(403,'Cross-site request denied');
      }
      if(p==='/api/session'&&method==='GET')return json(res,200,{authenticated:!!session(req),demo:config.demo,username:config.username});
      if(p==='/api/login'&&method==='POST'){
        const ip=req.socket.remoteAddress||'unknown';const a=attempts.get(ip)||{count:0,until:Date.now()+15*60e3};
        if(a.until<Date.now()){a.count=0;a.until=Date.now()+15*60e3;}
        if(a.count>=8)fail(429,'Too many attempts. Try again in 15 minutes.');
        const b=await jsonBody(req);a.count++;attempts.set(ip,a);
        if(typeof b.username!=='string'||typeof b.password!=='string'||b.password.length>1024||!match(b.username,config.username)||!match(b.password,config.password))fail(401,'Incorrect username or password.');
        attempts.delete(ip);const token=randomBytes(32).toString('hex');
        db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now());
        db.prepare('INSERT INTO sessions VALUES (?,?)').run(sha(token),Date.now()+8*3600e3);res.setHeader('Set-Cookie',cookie(token,28800));
        return json(res,200,{ok:true});
      }
      const auth=session(req);if(!auth)fail(401,'Sign in to continue.');
      if(p==='/api/logout'&&method==='POST'){db.prepare('DELETE FROM sessions WHERE token_hash=?').run(auth);res.setHeader('Set-Cookie',cookie('',0));return json(res,200,{ok:true});}
      if(p==='/api/state'&&method==='GET')return json(res,200,state());
      if(p==='/api/export'&&method==='GET'){
        // Export report data only; public YouTube metrics are not exported or pooled.
        const rows=state().videos;
        const headers=['title','video_url','channel_ref','campaign','status','reported_views','reward_usd','report_source','reported_at'];
        const csv=[headers.map(csvCell).join(','),...rows.map(v=>[v.title,v.url,v.channel_ref,v.campaign_name,v.status,v.reported_views,v.reward_cents===null?'':(v.reward_cents/100).toFixed(2),v.report_source,v.reported_at].map(csvCell).join(','))].join('\r\n');
        res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="clipdesk-report.csv"','Cache-Control':'no-store'});return res.end(csv);
      }
      const history=p.match(/^\/api\/videos\/(\d+)\/history$/);
      if(history&&method==='GET'){get('videos',history[1]);purgePublicData(db);return json(res,200,db.prepare('SELECT views,likes,comments,recorded_at FROM metrics WHERE video_id=? ORDER BY recorded_at LIMIT 500').all(Number(history[1])));}
      if(p==='/api/channels/check-duplicates'&&method==='POST'){
        if(config.demo||!config.apiKey)fail(400,'Configure live YouTube access to check channel aliases.');
        const groups=new Map(),unresolved=[];
        for(const c of db.prepare("SELECT id,name,ref FROM channels WHERE source!='demo'").all()){
          try{const item=await yt.resolve(c.ref);const group=groups.get(item.id)||[];group.push(c);groups.set(item.id,group);}
          catch{unresolved.push(c);}
        }
        return json(res,200,{duplicates:[...groups.values()].filter(g=>g.length>1),unresolved});
      }
      const recent=p.match(/^\/api\/channels\/(\d+)\/recent$/);
      if(recent&&method==='GET'){if(config.demo)fail(400,'Discovery is disabled in demo mode');const ch=get('channels',recent[1]);return json(res,200,await yt.recent(ch.ref));}
      if(p==='/api/sync'&&method==='POST'){const b=await jsonBody(req);return json(res,200,await runSync(b.channel_id?idOf(b.channel_id):null));}
      if(p==='/api/import/channels'&&method==='POST'){if(busy)fail(409,'Wait for the current sync to finish.');const b=await jsonBody(req);return json(res,200,importChannels(b.text));}
      if(p==='/api/import/rewards'&&method==='POST'){if(busy)fail(409,'Wait for the current sync to finish.');const b=await jsonBody(req);return json(res,200,importRewards(b));}
      const report=p.match(/^\/api\/videos\/(\d+)\/report$/);
      if(report&&method==='PUT'){
        const v=get('videos',report[1]);const b=await jsonBody(req);
        if(!v.yt_id)fail(400,'Register the published video URL first.');
        const views=b.views===''||b.views===null?null:int(b.views,'Reported views',1e12);
        const reward=b.reward===''||b.reward===null?null:money(b.reward,'Reward');
        db.prepare('UPDATE videos SET reported_views=?,reward_cents=?,reported_at=?,report_source=? WHERE id=?').run(views,reward,date(),'Manual report',v.id);return json(res,200,{ok:true});
      }
      const entity=p.match(/^\/api\/(channels|campaigns|videos|tasks)(?:\/(\d+))?$/);
      if(entity){
        const [,table,rawId]=entity;const id=rawId?idOf(rawId):null;
        if(method==='DELETE'&&id){get(table,id);if(busy&&(table==='channels'||table==='videos'))fail(409,'Wait for the current sync to finish.');db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);return json(res,200,{ok:true});}
        if((method==='POST'&&!id)||(method==='PUT'&&id)){
          if(busy&&(table==='channels'||table==='videos'))fail(409,'Wait for the current sync to finish.');
          const b=await jsonBody(req);
          const options={
            channels:[channelPayload,'name,ref,account,niche,status'],
            campaigns:[campaignPayload,'name,client,budget_cents,rate_cents,min_views,status,notes'],
            videos:[videoPayload,'channel_id,campaign_id,yt_id,title,status,notes'],
            tasks:[taskPayload,'channel_id,campaign_id,title,due,status']
          };
          const [parse,colsStr]=options[table];const vals=parse(b),cols=colsStr.split(',');
          if(id){const old=get(table,id);
            transaction(db,()=>{
              db.prepare(`UPDATE ${table} SET ${cols.map(c=>c+'=?').join(',')} WHERE id=?`).run(...vals,id);
              if(table==='videos'&&(old.yt_id!==vals[2]||old.channel_id!==vals[0])){
                db.prepare('DELETE FROM metrics WHERE video_id=?').run(id);
                db.prepare("UPDATE videos SET sync_state='Not synced',synced_at=NULL,reported_views=NULL,reward_cents=NULL,reported_at=NULL,report_source=NULL WHERE id=?").run(id);
              }
              if(table==='channels'&&old.ref!==vals[1]){
                db.prepare('DELETE FROM metrics WHERE video_id IN (SELECT id FROM videos WHERE channel_id=?)').run(id);
                db.prepare("UPDATE videos SET sync_state='Not synced',synced_at=NULL WHERE channel_id=?").run(id);
              }
            });return json(res,200,{id});}
          const result=db.prepare(`INSERT INTO ${table}(${colsStr},created_at) VALUES (${[...cols,'created_at'].map(()=>'?').join(',')})`).run(...vals,date());
          return json(res,201,{id:Number(result.lastInsertRowid)});
        }
      }
      fail(404,'Endpoint not found');
    }catch(e){
      if(res.headersSent){res.end();return;}
      const duplicate=/UNIQUE constraint failed/.test(e.message);
      const status=e.status|| (duplicate?409:500);
      if(status>=500&&!e.status) console.error('Request error:',e.name,e.code||'');
      json(res,status,{error:duplicate?'This channel or video is already registered.':e.status?e.message:'An internal error occurred.'});
    }
  });
  function startScheduler() {
    if(timer)return;timer=setInterval(()=>{
      purgePublicData(db);
      for(const [ip,a] of attempts)if(a.until<Date.now())attempts.delete(ip);
      if(!config.demo&&config.apiKey&&!busy)runSync().catch(()=>{});
    },config.interval*60000);timer.unref();
  }
  return {server,db,startScheduler,close:async()=>{if(timer)clearInterval(timer);await new Promise(r=>server.close(r));while(busy)await new Promise(r=>setTimeout(r,50));db.close();}};
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  try{const c=loadConfig();const app=createApp(c);app.server.listen(c.port,c.host,()=>{console.log(`Clipdesk: http://${c.host}:${app.server.address().port} (${c.demo?'demo':'live'})`);app.startScheduler();});
  for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>app.close().then(()=>process.exit(0)));}
  catch(e){console.error(e.message);process.exit(1);}
}
