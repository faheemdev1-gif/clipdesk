import http from 'node:http';
import { Readable } from 'node:stream';
import { readFile } from 'node:fs/promises';
import { resolve,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash,randomBytes,timingSafeEqual } from 'node:crypto';
import { connectPostgres,initialize } from './db.mjs';
import { createYouTube,purgePublicData } from './youtube.mjs';
import { fail,str,int,money,enumVal,videoId,channelRef,date,canonicalUrl,statuses,channelsStatuses,csvParse,csvCell } from './domain.mjs';
const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const sha=x=>createHash('sha256').update(x).digest('hex');
const match=(a,b)=>timingSafeEqual(Buffer.from(sha(a)),Buffer.from(sha(b)));
export function loadConfig(env=process.env) {
 const vercel=env.VERCEL==='1',demo=env.DEMO_MODE==='true';
 const config={host:env.HOST||'127.0.0.1',port:Number(env.PORT||3000),vercel,demo,
   databaseUrl:env.DATABASE_URL||env.POSTGRES_URL||'',username:env.ADMIN_USERNAME||'admin',password:env.ADMIN_PASSWORD||'',
   secureCookie:vercel||env.SECURE_COOKIE==='true',origin:env.APP_ORIGIN||'',apiKey:env.YOUTUBE_API_KEY||'',cronSecret:env.CRON_SECRET||'',
   interval:1440};
 if(config.password.length<12 || config.password==='change-this-to-a-long-unique-password')throw Error('Set ADMIN_PASSWORD to a new unique password of at least 12 characters.');
 if(!config.databaseUrl)throw Error('DATABASE_URL is missing. Connect the Neon database or set the connection string in .env.');
 if(config.origin&&new URL(config.origin).origin!==config.origin)throw Error('APP_ORIGIN must be an origin with no trailing slash.');
 if(!Number.isInteger(config.port)||config.port<0||config.port>65535)throw Error('Invalid PORT');
 return config;
}
export async function createApp(config,{db=connectPostgres(config.databaseUrl),fetchImpl=fetch}={}){
 try{await initialize(db,config.demo);}catch(e){await db.close().catch(()=>{});throw e;}const yt=createYouTube(config.apiKey,fetchImpl);
 const idOf=v=>{const n=int(v,'ID',2147483647);if(!n)fail(400,'Invalid ID');return n;};
 async function get(table,id,conn=db){const x=await conn.one(`SELECT * FROM ${table} WHERE id=?`,idOf(id));if(!x)fail(404,'Record not found');return x;}
 async function optionalId(table,v,conn=db){return v===null||v===''||v===undefined?null:(await get(table,v,conn)).id;}
 const channelPayload=b=>[str(b.name,'Name',120),channelRef(b.ref),str(b.account??'','Account label',120,false),str(b.niche??'','Niche',120,false),enumVal(b.status||'Active',channelsStatuses,'Status')];
 const campaignPayload=b=>[str(b.name,'Campaign name',120),str(b.client??'','Client',120,false),money(b.budget,'Budget'),money(b.rate,'Reward per 1,000 views'),int(b.min_views,'Minimum views',1e12),enumVal(b.status||'Active',['Active','Paused','Completed'],'Status'),str(b.notes??'','Notes',2000,false)];
 async function videoPayload(b,conn,old){
  const rawUrl=str(b.url??'','Video URL',1000,false),vid=rawUrl?videoId(rawUrl):null;
  const status=enumVal(b.status||'Draft',statuses,'Status');
  if(!vid&&status!=='Draft'&&!(config.demo&&old&&!old.yt_id))fail(400,'A published video requires its YouTube link.');
  return [(await get('channels',b.channel_id,conn)).id,await optionalId('campaigns',b.campaign_id,conn),vid,str(b.title,'Title',160),status,str(b.notes??'','Notes',2000,false)];
 }
 async function taskPayload(b,conn){
  const due=b.due||null;if(due&&(!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due))))fail(400,'Invalid due date');
  return [await optionalId('channels',b.channel_id,conn),await optionalId('campaigns',b.campaign_id,conn),str(b.title,'Task title',160),due,enumVal(b.status||'Open',['Open','In progress','Done'],'Status')];
 }
 async function isBusy(conn=db){const r=await conn.one("SELECT expires FROM sync_lease WHERE name='youtube'");return r.expires>Date.now();}
 async function mutation(fn){
  return db.transaction(async tx=>{
   // Serialises mutations against acquisition of the shared sync lease.
   const lease=await tx.one("SELECT expires FROM sync_lease WHERE name='youtube' FOR UPDATE");
   if(lease.expires>Date.now())fail(409,'Wait for the current sync to finish.');
   return fn(tx);
  });
 }
 async function state(){
  await purgePublicData(db);
  const [channels,campaigns,videos,tasks,runs,busy]=await Promise.all([
   db.all('SELECT * FROM channels ORDER BY created_at DESC,id DESC'),
   db.all('SELECT * FROM campaigns ORDER BY id DESC'),
   db.all(`SELECT v.*,c.name channel_name,c.ref channel_ref,c.account,c.source channel_source,p.name campaign_name,p.min_views,
     m.views public_views,m.likes public_likes,m.comments public_comments,m.recorded_at metric_at
     FROM videos v JOIN channels c ON c.id=v.channel_id LEFT JOIN campaigns p ON p.id=v.campaign_id
     LEFT JOIN metrics m ON m.id=(SELECT id FROM metrics WHERE video_id=v.id ORDER BY recorded_at DESC,id DESC LIMIT 1)
     ORDER BY v.id DESC`),
   db.all('SELECT t.*,c.name channel_name,p.name campaign_name FROM tasks t LEFT JOIN channels c ON t.channel_id=c.id LEFT JOIN campaigns p ON p.id=t.campaign_id ORDER BY t.id DESC'),
   db.all('SELECT * FROM runs ORDER BY id DESC LIMIT 100'),isBusy()
  ]);
  return {channels,campaigns,videos:videos.map(v=>({...v,url:v.yt_id?canonicalUrl(v.yt_id):null})),tasks,runs,
   config:{demo:config.demo,youtubeConfigured:!!config.apiKey,interval:config.interval,scheduled:!!config.cronSecret,busy}};
 }
 async function runSync(channelId=null){
  if(config.demo)fail(400,'Live sync is disabled in demo mode.');
  if(!config.apiKey)fail(503,'Set YOUTUBE_API_KEY before starting a sync.');
  if(channelId)await get('channels',channelId);
  const now=Date.now(),token=randomBytes(24).toString('hex');
  const result=await db.one("UPDATE sync_lease SET token=?,expires=? WHERE name='youtube' AND expires<=? RETURNING token",token,now+180000,now);
  if(!result)fail(409,'A sync is already running.');
  let runId;
  try{
   await db.run("UPDATE runs SET state='Interrupted',ended_at=?,detail='A previous sync did not finish before its lease expired.' WHERE state='Running'",date());
   runId=await db.insert("INSERT INTO runs(kind,state,detail,started_at) VALUES ('YouTube sync','Running','Retrieving known public videos',?)",date());
   await purgePublicData(db);
   const r=await yt.sync(db,channelId);
   await db.run('UPDATE runs SET state=?,detail=?,ended_at=? WHERE id=?',r.errors||r.deferred?'Partial':'Success',r.detail,date(),runId);return r;
  }catch(e){
   if(runId)await db.run("UPDATE runs SET state='Failed',detail='Sync could not finish.',ended_at=? WHERE id=?",date(),runId).catch(()=>{});
   fail(502,'Sync failed. Check run history and configuration.');
  }finally{await db.run("UPDATE sync_lease SET expires=0,token='' WHERE name='youtube' AND token=?",token).catch(()=>{});}
 }
 async function importChannels(text){
  const rows=csvParse(text);
  return mutation(async tx=>{
   let added=0,updated=0;
   for(const [i,r] of rows.entries()){
    try{
     const p=channelPayload({name:r.name||r.channel_name||r.channel,ref:r.ref||r.handle||r.channel_url||r.youtube_channel,account:r.account||r.whop_account||'',niche:r.niche||'',status:r.status||'Active'});
     const prev=await tx.one('SELECT id FROM channels WHERE lower(ref)=lower(?)',p[1]);
     if(prev){await tx.run('UPDATE channels SET name=?,ref=?,account=?,niche=?,status=? WHERE id=?',...p,prev.id);updated++;}
     else{await tx.run('INSERT INTO channels(name,ref,account,niche,status,created_at) VALUES (?,?,?,?,?,?)',...p,date());added++;}
    }catch(e){if(e.status)fail(400,`Channel row ${i+2}: ${e.message}`);throw e;}
   }return {added,updated};
  });
 }
 async function importRewards(b){
  const records=csvParse(b.text);
  return mutation(async tx=>{
   const campaign=await optionalId('campaigns',b.campaign_id,tx),seen=new Set();let added=0,updated=0;
   for(const [i,r] of records.entries()){
    try{
     const vid=videoId(r.video_url||r.url||r.link||r.post_url||r.video_id);
     if(seen.has(vid))fail(400,'Duplicate video in import');seen.add(vid);
     const existing=await tx.one('SELECT * FROM videos WHERE yt_id=?',vid);
     let channel=existing?.channel_id;
     if(r.channel_ref||r.handle){
      const ch=await tx.one('SELECT id FROM channels WHERE lower(ref)=lower(?)',channelRef(r.channel_ref||r.handle));
      if(!ch)fail(400,'Register this channel first');
      if(channel&&channel!==ch.id)fail(400,'Video already belongs to a different channel');
      channel=ch.id;
     }
     if(!channel)fail(400,'Provide channel_ref or register this video first');
     const rv=r.reported_views??r.verified_views??r.views,rw=r.reward_usd??r.reward??r.earnings;
     const views=rv===''||rv===undefined?null:int(rv.replaceAll(',',''),'Reported views',1e12);
     const reward=rw===''||rw===undefined?null:money(rw.replace(/^\$/,'').replaceAll(',',''),'Reported reward');
     const rawStatus=r.status?.toLowerCase(),status=rawStatus==='pending'?'Submitted':statuses.find(s=>s.toLowerCase()===rawStatus)||existing?.status||'Submitted';
     if(rawStatus&&rawStatus!=='pending'&&!statuses.some(s=>s.toLowerCase()===rawStatus))fail(400,'Unsupported submission status; normalise to Submitted, Approved, Rejected or Paid');
     const title=str(r.title||existing?.title||'Imported clip','Title',160),assigned=campaign??existing?.campaign_id??null;
     if(existing){await tx.run('UPDATE videos SET campaign_id=?,title=?,status=?,reported_views=?,reward_cents=?,reported_at=?,report_source=? WHERE id=?',assigned,title,status,views,reward,date(),'Imported report',existing.id);updated++;}
     else{await tx.run('INSERT INTO videos(channel_id,campaign_id,yt_id,title,status,created_at,reported_views,reward_cents,reported_at,report_source) VALUES (?,?,?,?,?,?,?,?,?,?)',channel,assigned,vid,title,status,date(),views,reward,date(),'Imported report');added++;}
    }catch(e){if(e.status)fail(400,`Report row ${i+2}: ${e.message}`);throw e;}
   }return {added,updated};
  });
 }
 // Bind session hashes to current credentials so rotating ADMIN_PASSWORD revokes old sessions.
 const tokenHash=token=>sha(token+'\0'+config.username+'\0'+config.password);
 const cookie=(token,age)=>`clipdesk_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}`+(config.secureCookie?'; Secure':'');
 async function session(req){
  const token=(req.headers.get('cookie')||'').match(/(?:^|;\s*)clipdesk_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(!token)return null;
  const hash=tokenHash(token),row=await db.one('SELECT expires FROM sessions WHERE token_hash=?',hash);
  return row&&row.expires>Date.now()?hash:null;
 }
 async function jsonBody(req){
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||''))fail(415,'Expected application/json');
  if(!req.body)fail(400,'Expected JSON body');
  if(Number(req.headers.get('content-length'))>2500000)fail(413,'Request is too large');
  const reader=req.body.getReader(),chunks=[];let total=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>2500000){await reader.cancel();fail(413,'Request is too large');}chunks.push(value);}}finally{reader.releaseLock();}
  try{const x=JSON.parse(Buffer.concat(chunks).toString());if(!x||typeof x!=='object'||Array.isArray(x))throw Error();return x;}catch{fail(400,'Invalid JSON object');}
 }
 function response(body,status=200,extra={}){
  return new Response(JSON.stringify(body),{status,headers:{
   'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
   'X-Frame-Options':'DENY','Referrer-Policy':'no-referrer',...extra
  }});
 }
 async function handler(req,localIp='local'){
  try{
   const url=new URL(req.url),method=req.method;
   let p=url.pathname;
   // The rewrite passes the path explicitly for runtimes that expose the destination URL.
   if(p==='/api/handler'||p==='/api/handler.mjs'){
    const path=url.searchParams.get('__clipdesk_path')||'';
    if(!/^[a-zA-Z0-9/-]+$/.test(path))fail(404,'Endpoint not found');
    p='/api/'+path;
   }
   if((p==='/health'||p==='/api/health')&&method==='GET'){
    await db.one('SELECT 1 AS ok');return response({ok:true,version:'1.1.0',database:'postgres'});
   }
   if(!p.startsWith('/api/'))fail(404,'Endpoint not found');
   if(p==='/api/cron'&&method==='GET'){
    if(!config.cronSecret||config.cronSecret.length<16||!match(req.headers.get('authorization')||'','Bearer '+config.cronSecret))fail(401,'Invalid schedule authorization');
    await purgePublicData(db);
    await db.run('DELETE FROM sessions WHERE expires<?',Date.now());
    await db.run('DELETE FROM login_attempts WHERE expires<?',Date.now());
    if(config.demo||!config.apiKey)return response({ok:true,skipped:config.demo?'Demo workspace':'YouTube key not configured'});
    return response(await runSync());
   }
   if(!['GET','HEAD'].includes(method)){
    const origin=req.headers.get('origin'),expected=config.origin||(config.vercel?'https://'+url.host:url.origin);
    if(origin&&origin!==expected)fail(403,'Request origin is not allowed. Open the configured application URL.');
    if(req.headers.get('sec-fetch-site')==='cross-site')fail(403,'Cross-site request denied');
   }
   if(p==='/api/session'&&method==='GET')return response({authenticated:!!(await session(req)),demo:config.demo,username:config.username});
   if(p==='/api/login'&&method==='POST'){
    const b=await jsonBody(req),ip=config.vercel?(req.headers.get('x-vercel-forwarded-for')||req.headers.get('x-forwarded-for')||'unknown').split(',')[0].trim():localIp;
    const key=sha(ip),now=Date.now(),expiry=now+15*60e3;
    const a=await db.one(`INSERT INTO login_attempts(key,attempts,expires) VALUES (?,1,?)
      ON CONFLICT(key) DO UPDATE SET attempts=CASE WHEN login_attempts.expires<=? THEN 1 ELSE login_attempts.attempts+1 END,
      expires=CASE WHEN login_attempts.expires<=? THEN EXCLUDED.expires ELSE login_attempts.expires END RETURNING attempts`,key,expiry,now,now);
    if(a.attempts>8)fail(429,'Too many attempts. Try again in 15 minutes.');
    if(typeof b.username!=='string'||typeof b.password!=='string'||b.password.length>1024||!match(b.username,config.username)||!match(b.password,config.password))fail(401,'Incorrect username or password.');
    await db.run('DELETE FROM login_attempts WHERE key=?',key);
    await db.run('DELETE FROM sessions WHERE expires<?',now);
    const token=randomBytes(32).toString('hex');
    await db.run('INSERT INTO sessions(token_hash,expires) VALUES (?,?)',tokenHash(token),now+8*3600e3);
    return response({ok:true},200,{'Set-Cookie':cookie(token,28800)});
   }
   const auth=await session(req);if(!auth)fail(401,'Sign in to continue.');
   if(p==='/api/logout'&&method==='POST'){await db.run('DELETE FROM sessions WHERE token_hash=?',auth);return response({ok:true},200,{'Set-Cookie':cookie('',0)});}
   if(p==='/api/state'&&method==='GET')return response(await state());
   if(p==='/api/export'&&method==='GET'){
    const rows=(await state()).videos,headers=['title','video_url','channel_ref','campaign','status','reported_views','reward_usd','report_source','reported_at'];
    const csv=[headers.map(csvCell).join(','),...rows.map(v=>[v.title,v.url,v.channel_ref,v.campaign_name,v.status,v.reported_views,v.reward_cents===null?'':(v.reward_cents/100).toFixed(2),v.report_source,v.reported_at].map(csvCell).join(','))].join('\r\n');
    return new Response(csv,{headers:{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="clipdesk-report.csv"','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
   }
   const history=p.match(/^\/api\/videos\/(\d+)\/history$/);
   if(history&&method==='GET'){await get('videos',history[1]);await purgePublicData(db);
    const rows=await db.all('SELECT views,likes,comments,recorded_at FROM metrics WHERE video_id=? ORDER BY recorded_at DESC LIMIT 500',Number(history[1]));
    return response(rows.reverse());
   }
   if(p==='/api/channels/check-duplicates'&&method==='POST'){
    if(config.demo||!config.apiKey)fail(400,'Configure live YouTube access to check channel aliases.');
    const groups=new Map(),unresolved=[],channels=await db.all("SELECT id,name,ref FROM channels WHERE source!='demo'");
    const deadline=Date.now()+75000;let i=0;
    for(;i<channels.length;i+=8){
     if(Date.now()>deadline-1000)break;
     const batch=channels.slice(i,i+8),found=await Promise.all(batch.map(c=>yt.resolve(c.ref,Math.min(8000,Math.max(100,deadline-Date.now()))).catch(()=>null)));
     for(const [j,c] of batch.entries()){const item=found[j];if(!item){unresolved.push(c);continue;}const group=groups.get(item.id)||[];group.push(c);groups.set(item.id,group);}
    }
    unresolved.push(...channels.slice(i));
    return response({duplicates:[...groups.values()].filter(g=>g.length>1),unresolved});
   }
   const recent=p.match(/^\/api\/channels\/(\d+)\/recent$/);
   if(recent&&method==='GET'){if(config.demo)fail(400,'Discovery is disabled in demo mode');return response(await yt.recent((await get('channels',recent[1])).ref));}
   if(p==='/api/sync'&&method==='POST'){const b=await jsonBody(req);return response(await runSync(b.channel_id?idOf(b.channel_id):null));}
   if(p==='/api/import/channels'&&method==='POST'){const b=await jsonBody(req);return response(await importChannels(b.text));}
   if(p==='/api/import/rewards'&&method==='POST'){const b=await jsonBody(req);return response(await importRewards(b));}
   const report=p.match(/^\/api\/videos\/(\d+)\/report$/);
   if(report&&method==='PUT'){
    const b=await jsonBody(req);
    return response(await mutation(async tx=>{
     const v=await get('videos',report[1],tx);if(!v.yt_id&&!config.demo)fail(400,'Register the published video URL first.');
     const views=b.views===''||b.views===null?null:int(b.views,'Reported views',1e12),reward=b.reward===''||b.reward===null?null:money(b.reward,'Reward');
     await tx.run('UPDATE videos SET reported_views=?,reward_cents=?,reported_at=?,report_source=? WHERE id=?',views,reward,date(),config.demo&&!v.yt_id?'demo':'Manual report',v.id);return {ok:true};
    }));
   }
   const entity=p.match(/^\/api\/(channels|campaigns|videos|tasks)(?:\/(\d+))?$/);
   if(entity){
    const [,table,rawId]=entity,id=rawId?idOf(rawId):null;
    if(method==='DELETE'&&id)return response(await mutation(async tx=>{await get(table,id,tx);await tx.run(`DELETE FROM ${table} WHERE id=?`,id);return {ok:true};}));
    if((method==='POST'&&!id)||(method==='PUT'&&id)){
     const b=await jsonBody(req);
     const result=await mutation(async tx=>{
      const old=id?await get(table,id,tx):null;
      const options={
       channels:[channelPayload,'name,ref,account,niche,status'],
       campaigns:[campaignPayload,'name,client,budget_cents,rate_cents,min_views,status,notes'],
       videos:[videoPayload,'channel_id,campaign_id,yt_id,title,status,notes'],
       tasks:[taskPayload,'channel_id,campaign_id,title,due,status']
      };
      const [parse,colsStr]=options[table],vals=await parse(b,tx,old),cols=colsStr.split(',');
      if(id){
       await tx.run(`UPDATE ${table} SET ${cols.map(c=>c+'=?').join(',')} WHERE id=?`,...vals,id);
       if(table==='videos'&&(old.yt_id!==vals[2]||old.channel_id!==vals[0])){
        await tx.run('DELETE FROM metrics WHERE video_id=?',id);
        await tx.run("UPDATE videos SET sync_state='Not synced',synced_at=NULL,reported_views=NULL,reward_cents=NULL,reported_at=NULL,report_source=NULL WHERE id=?",id);
       }
       if(table==='channels'&&old.ref!==vals[1]){
        await tx.run('DELETE FROM metrics WHERE video_id IN (SELECT id FROM videos WHERE channel_id=?)',id);
        await tx.run("UPDATE videos SET sync_state='Not synced',synced_at=NULL WHERE channel_id=?",id);
       }return {id};
      }
      return {id:await tx.insert(`INSERT INTO ${table}(${colsStr},created_at) VALUES (${[...cols,'created_at'].map(()=>'?').join(',')})`,...vals,date())};
     });return response(result,id?200:201);
    }
   }
   fail(404,'Endpoint not found');
  }catch(e){
   const duplicate=e.code==='23505',status=e.status||(duplicate?409:500);
   if(status>=500&&!e.status)console.error('Request error:',e.name,e.code||'');
   return response({error:duplicate?'This channel or video is already registered.':e.status?e.message:'An internal error occurred.'},status);
  }
 }
 return {handler,db,close:()=>db.close()};
}
const assets={'/':['index.html','text/html; charset=utf-8'],'/app.js':['app.js','application/javascript; charset=utf-8'],'/styles.css':['styles.css','text/css; charset=utf-8'],'/favicon.svg':['favicon.svg','image/svg+xml']};
export function createLocalServer(app){
 return http.createServer(async(req,res)=>{
  try{
   const path=new URL(req.url,'http://localhost').pathname;
   if(req.method==='GET'&&assets[path]){
    const [file,type]=assets[path];res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"});return res.end(await readFile(resolve(ROOT,'public',file)));
   }
   const init={method:req.method,headers:req.headers};
   if(!['GET','HEAD'].includes(req.method)){init.body=Readable.toWeb(req);init.duplex='half';}
   const request=new Request('http://'+req.headers.host+req.url,init);
   const result=await app.handler(request,req.socket.remoteAddress);
   res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
  }catch(e){res.writeHead(500,{'Content-Type':'application/json'});res.end('{"error":"Internal server error"}');}
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const c=loadConfig(),app=await createApp(c),server=createLocalServer(app);
  server.listen(c.port,c.host,()=>console.log(`Clipdesk 1.1: http://${c.host}:${server.address().port}`));
  for(const s of ['SIGINT','SIGTERM'])process.on(s,()=>server.close(()=>app.close().then(()=>process.exit(0))));
 }catch(e){console.error(e.message);process.exit(1);}
}
