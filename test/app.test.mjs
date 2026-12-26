import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp,createLocalServer } from '../src/server.mjs';
import { testDb } from '../test-support/database.mjs';
import { videoId, channelRef, csvParse, csvCell } from '../src/domain.mjs';
import { purgePublicData } from '../src/youtube.mjs';
const config={host:'127.0.0.1',port:0,demo:false,vercel:false,cronSecret:'test-cron-secret-12345',username:'admin',password:'test-password-123',secureCookie:false,origin:'',apiKey:'mock-api-key',interval:1440};
const YTCHANNEL='UC'+'a'.repeat(22), VID='AbC123dEf45';
let app,server,base,cookie,channel,campaign,video;
let mockCalls=[];
const mockFetch=async url=>{
  mockCalls.push(url.pathname);
  const items=url.pathname.endsWith('/channels')?[{id:YTCHANNEL,contentDetails:{relatedPlaylists:{uploads:'UUabcdefghijklmnopqrstuv'}}}]:url.pathname.endsWith('/playlistItems')?[{snippet:{title:'Sample clip'},contentDetails:{videoId:VID}}]:[{id:VID,snippet:{channelId:YTCHANNEL},statistics:{viewCount:'1234',likeCount:'31',commentCount:'9'}}];
  return new Response(JSON.stringify({items}),{status:200,headers:{'Content-Type':'application/json'}});
};
before(async()=>{app=await createApp(config,{db:testDb(),fetchImpl:mockFetch});server=createLocalServer(app);await new Promise(r=>server.listen(0,'127.0.0.1',r));base='http://127.0.0.1:'+server.address().port;});
after(async()=>{await new Promise(r=>server.close(r));await app.close();});
async function call(path,method='GET',body,auth=true,origin){
  const res=await fetch(base+path,{method,headers:{...(auth&&cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'}),...(origin?{Origin:origin}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:res.status,data:res.headers.get('content-type')?.includes('json')?await res.json():await res.text(),headers:res.headers};
}
test('normalises IDs and rejects deceptive URLs',()=>{
  assert.equal(videoId('https://youtube.com/shorts/'+VID),VID);
  assert.equal(videoId('https://youtu.be/'+VID+'?feature=share'),VID);
  assert.throws(()=>videoId('https://youtube.com.evil.example/shorts/'+VID));
  assert.equal(channelRef('https://www.youtube.com/@MyChannel'),'@mychannel');
  assert.equal(channelRef(YTCHANNEL),YTCHANNEL);
  assert.throws(()=>channelRef('https://example.com/@mychannel'));
});
test('CSV supports quoted commas and newlines, protects spreadsheet exports',()=>{
  assert.deepEqual(csvParse('title,views\r\n"Hello, world",12\r\n"Line\n2",3'),[{title:'Hello, world',views:'12'},{title:'Line\n2',views:'3'}]);
  assert.throws(()=>csvParse('a,b\n1'));
  assert.equal(csvCell('=2+2'),'"\'=2+2"');
});
test('rejects unauthenticated and cross-site calls; authenticates admin',async()=>{
  assert.equal((await call('/api/state')).status,401);
  assert.equal((await call('/api/login','POST',{username:'admin',password:'wrong'},false)).status,401);
  assert.equal((await call('/api/login','POST',{username:'admin',password:config.password},false,'https://evil.example')).status,403);
  const r=await call('/api/login','POST',{username:'admin',password:config.password},false);
  assert.equal(r.status,200);cookie=r.headers.get('set-cookie').split(';')[0];assert.match(r.headers.get('set-cookie'),/HttpOnly/);
});
test('registers channel and detects duplicate handle',async()=>{
  const body={name:'My Channel',ref:'@mychannel',status:'Active',account:'Team A',niche:'Education'};
  const r=await call('/api/channels','POST',body);assert.equal(r.status,201);channel=r.data.id;
  assert.equal((await call('/api/channels','POST',{...body,ref:'@MYCHANNEL'})).status,409);
});
test('creates campaign, tracked video and task',async()=>{
  const c=await call('/api/campaigns','POST',{name:'Launch',client:'Brand',budget:'100.00',rate:'1.20',min_views:'1000',status:'Active',notes:''});
  assert.equal(c.status,201);campaign=c.data.id;
  const r=await call('/api/videos','POST',{title:'My Clip',url:'https://youtu.be/'+VID,channel_id:channel,campaign_id:campaign,status:'Submitted'});
  assert.equal(r.status,201);video=r.data.id;
  assert.equal((await call('/api/videos','POST',{title:'Duplicate',url:VID,channel_id:channel,status:'Published'})).status,409);
  assert.equal((await call('/api/tasks','POST',{title:'Prepare clip',channel_id:channel,campaign_id:campaign,status:'Open',due:'2026-12-26'})).status,201);
});
test('retrieves recent uploads and syncs public statistics using official API-shaped mock',async()=>{
  const recent=await call('/api/channels/'+channel+'/recent');assert.equal(recent.status,200);assert.equal(recent.data[0].id,VID);
  const r=await call('/api/sync','POST',{});assert.equal(r.status,200);assert.equal(r.data.synced,1);assert.ok(mockCalls.includes('/youtube/v3/videos'));
  const st=(await call('/api/state')).data;const v=st.videos[0];assert.equal(v.public_views,1234);assert.equal(v.reported_views,null);
  assert.equal((await call('/api/videos/'+video+'/history')).data.length,1);assert.equal(st.runs[0].state,'Success');
});
test('imports campaign report and separates public from reported views',async()=>{
  const csv='video_url,channel_ref,title,status,reported_views,reward_usd\nhttps://youtu.be/'+VID+',@mychannel,My Clip,Approved,1100,1.32';
  const r=await call('/api/import/rewards','POST',{text:csv,campaign_id:campaign});assert.equal(r.status,200);assert.equal(r.data.updated,1);
  const v=(await call('/api/state')).data.videos[0];assert.equal(v.public_views,1234);assert.equal(v.reported_views,1100);assert.equal(v.reward_cents,132);assert.equal(v.status,'Approved');
  const ex=await call('/api/export');assert.equal(ex.status,200);assert.match(ex.data,/1.32/);assert.doesNotMatch(ex.data,/1234/);
});
test('CSV import is atomic and channels can be imported',async()=>{
  const bad='name,ref\nGood,@newchannel\nBad,not-a-handle';
  assert.equal((await call('/api/import/channels','POST',{text:bad})).status,400);
  assert.equal((await call('/api/state')).data.channels.length,1);
  const good='name,ref,account,niche,status\nExtra,@extra,Team B,Tech,Paused';
  assert.equal((await call('/api/import/channels','POST',{text:good})).status,200);
});
test('checks channel aliases without merging records',async()=>{
  const result=await call('/api/channels/check-duplicates','POST',{});
  assert.equal(result.status,200);assert.equal(result.data.duplicates.length,1);assert.equal(result.data.duplicates[0].length,2);
  assert.equal((await call('/api/state')).data.channels.length,2);
});
test('retention purge and cascade deletion',async()=>{
  await app.db.run('INSERT INTO metrics(video_id,views,recorded_at) VALUES (?,?,?)',video,33,new Date(Date.now()-31*86400000).toISOString());
  await purgePublicData(app.db);assert.equal((await call('/api/videos/'+video+'/history')).data.length,1);
  assert.equal((await call('/api/channels/'+channel,'DELETE')).status,200);
  assert.equal((await call('/api/state')).data.videos.length,0);
  assert.equal((await call('/api/state')).data.tasks.length,0);
});
test('logout revokes session',async()=>{
  assert.equal((await call('/api/logout','POST',{})).status,200);
  assert.equal((await call('/api/state')).status,401);
});
test('demo mode creates fictional records and blocks real sync',async()=>{
  const d=await createApp({...config,demo:true,apiKey:''},{db:testDb()});
  const ds=createLocalServer(d);await new Promise(r=>ds.listen(0,'127.0.0.1',r));const b='http://127.0.0.1:'+ds.address().port;
  try{const a=await fetch(b+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'admin',password:config.password})});const c=a.headers.get('set-cookie').split(';')[0];
  const s=await fetch(b+'/api/state',{headers:{Cookie:c}}).then(x=>x.json());assert.ok(s.config.demo);assert.equal(s.videos.length,12);
  const r=await fetch(b+'/api/sync',{method:'POST',headers:{Cookie:c,'Content-Type':'application/json'},body:'{}'});assert.equal(r.status,400);
  }finally{await new Promise(r=>ds.close(r));await d.close();}
});

test('Vercel rewrite path, health, and secure daily cron endpoint',async()=>{
  const h=await app.handler(new Request('https://clipdesk-ten.vercel.app/api/handler?__clipdesk_path=health'));
  assert.equal(h.status,200);assert.equal((await h.json()).database,'postgres');
  const login=await app.handler(new Request('https://clipdesk-ten.vercel.app/api/handler?__clipdesk_path=login',{method:'POST',headers:{'Content-Type':'application/json','Origin':'https://clipdesk-ten.vercel.app'},body:JSON.stringify({username:'admin',password:config.password})}));
  assert.equal(login.status,200);
  const c=login.headers.get('set-cookie').split(';')[0];
  const state=await app.handler(new Request('https://clipdesk-ten.vercel.app/api/handler?__clipdesk_path=state',{headers:{cookie:c}}));assert.equal(state.status,200);
  assert.equal((await app.handler(new Request('https://clipdesk-ten.vercel.app/api/cron'))).status,401);
  assert.equal((await app.handler(new Request('https://clipdesk-ten.vercel.app/api/cron',{headers:{Authorization:'Bearer '+config.cronSecret}}))).status,200);
});
test('database lease blocks cross-instance conflicting sync and edits',async()=>{
  await app.db.run("UPDATE sync_lease SET expires=?,token='fixture' WHERE name='youtube'",Date.now()+60000);
  const login=await call('/api/login','POST',{username:'admin',password:config.password},false);cookie=login.headers.get('set-cookie').split(';')[0];
  try{
    assert.equal((await call('/api/sync','POST',{})).status,409);
    assert.equal((await call('/api/channels','POST',{name:'Blocked',ref:'@blocked'})).status,409);
  }finally{await app.db.run("UPDATE sync_lease SET expires=0,token='' WHERE name='youtube'");}
});
