import {date,fail} from './domain.mjs';
export const RETENTION_DAYS=29;
export async function purgePublicData(db){
 const cutoff=new Date(Date.now()-RETENTION_DAYS*86400000).toISOString();
 await db.run('DELETE FROM metrics WHERE recorded_at < ?',cutoff);
 await db.run("UPDATE videos SET sync_state='Not synced',synced_at=NULL WHERE synced_at < ?",cutoff);
}
export function createYouTube(apiKey,fetchImpl=fetch){
 async function get(resource,params,timeout=8000){
  if(!apiKey)fail(503,'Configure YOUTUBE_API_KEY on the server first.');
  const u=new URL('https://www.googleapis.com/youtube/v3/'+resource);
  for(const [k,v] of Object.entries(params))u.searchParams.set(k,v);
  u.searchParams.set('key',apiKey);
  let response;
  try{response=await fetchImpl(u,{signal:AbortSignal.timeout(Math.max(100,timeout)),redirect:'error'});}
  catch{throw Error('YouTube request timed out or could not connect.');}
  if(!response.ok)throw Error(`YouTube returned HTTP ${response.status}. Check API key, quotas and service availability.`);
  const data=await response.json();if(!Array.isArray(data.items))throw Error('Unexpected YouTube response.');return data.items;
 }
 async function resolve(ref,timeout){
  const rows=await get('channels',{part:'id,snippet,contentDetails',...(ref.startsWith('@')?{forHandle:ref}:{id:ref})},timeout);
  if(!rows.length)fail(404,'YouTube channel not found.');return rows[0];
 }
 async function recent(ref){
  const channel=await resolve(ref),playlistId=channel.contentDetails?.relatedPlaylists?.uploads;
  if(!playlistId)return [];
  const rows=await get('playlistItems',{part:'snippet,contentDetails',playlistId,maxResults:'50'});
  return rows.map(r=>({id:r.contentDetails?.videoId,title:r.snippet?.title,published:r.contentDetails?.videoPublishedAt})).filter(x=>/^[A-Za-z0-9_-]{11}$/.test(x.id||''));
 }
 // Resolve each distinct channel in batches, then fetch at most 50 video IDs per request.
 // Least-recently-synced channels are processed first. A bounded deadline avoids a runaway function.
 async function sync(db,channelId=null,{budgetMs=75000}={}){
  const until=Date.now()+budgetMs, remaining=()=>Math.min(8000,Math.max(100,until-Date.now()));
  const rows=await db.all(`SELECT v.id,v.yt_id,v.synced_at,c.id channel_id,c.ref
   FROM videos v JOIN channels c ON c.id=v.channel_id
   WHERE c.status='Active' AND c.source!='demo' AND v.yt_id IS NOT NULL${channelId?' AND c.id=?':''}
   ORDER BY v.synced_at ASC NULLS FIRST,v.id`,...(channelId?[channelId]:[]));
  const groups=new Map();
  for(const v of rows){const g=groups.get(v.channel_id)||{ref:v.ref,videos:[]};g.videos.push(v);groups.set(v.channel_id,g);}
  let synced=0,errors=0,unavailable=0,deferred=0;
  const metric=x=>/^\d+$/.test(String(x??''))&&Number.isSafeInteger(Number(x))?Number(x):null;
  async function mark(items,state){for(const v of items)await db.run('UPDATE videos SET sync_state=?,synced_at=? WHERE id=? AND yt_id=?',state,date(),v.id,v.yt_id);}
  const list=[...groups.values()];
  for(let i=0;i<list.length;i+=8){
   if(Date.now()>until-1000){deferred+=list.slice(i).reduce((s,g)=>s+g.videos.length,0);break;}
   const slice=list.slice(i,i+8), resolved=await Promise.all(slice.map(async g=>{
    try{const c=await resolve(g.ref,remaining());return g.videos.map(v=>({...v,channel:c.id}));}
    catch{return null;}
   }));
   const items=[];
   for(let j=0;j<slice.length;j++){if(resolved[j])items.push(...resolved[j]);else{errors+=slice[j].videos.length;await mark(slice[j].videos,'Channel unavailable');}}
   for(let j=0;j<items.length;j+=50){
    if(Date.now()>until-1000){deferred+=items.length-j;break;}
    const batch=items.slice(j,j+50);let data;
    try{data=await get('videos',{part:'snippet,statistics',id:batch.map(v=>v.yt_id).join(',')},remaining());}
    catch{errors+=batch.length;await mark(batch,'Sync error');continue;}
    const byId=new Map(data.map(v=>[v.id,v]));
    await db.transaction(async tx=>{
     for(const v of batch){
      const current=await tx.one('SELECT yt_id,channel_id FROM videos WHERE id=? FOR UPDATE',v.id);
      if(!current||current.yt_id!==v.yt_id||current.channel_id!==v.channel_id){deferred++;continue;}
      const r=byId.get(v.yt_id),now=date();
      if(!r||r.snippet?.channelId!==v.channel){
       await tx.run('DELETE FROM metrics WHERE video_id=?',v.id);
       await tx.run('UPDATE videos SET sync_state=?,synced_at=? WHERE id=?',r?'Channel mismatch':'Unavailable',now,v.id);unavailable++;continue;
      }
      const s=r.statistics||{};
      await tx.run('INSERT INTO metrics(video_id,views,likes,comments,recorded_at) VALUES (?,?,?,?,?)',v.id,metric(s.viewCount),metric(s.likeCount),metric(s.commentCount),now);
      await tx.run('UPDATE videos SET sync_state=?,synced_at=? WHERE id=?','Synced',now,v.id);synced++;
     }
    });
   }
  }
  return {synced,unavailable,errors,deferred,detail:`${synced} refreshed, ${unavailable} unavailable or mismatched, ${errors} errors, ${deferred} deferred.`};
 }
 return {resolve,recent,sync};
}
