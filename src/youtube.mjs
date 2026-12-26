import { date, fail } from './domain.mjs';
export const RETENTION_DAYS = 29;
const BATCH_SIZE = 50;
export function purgePublicData(db) {
  const cutoff = new Date(Date.now()-RETENTION_DAYS*86400000).toISOString();
  db.prepare('DELETE FROM metrics WHERE recorded_at < ?').run(cutoff);
  db.prepare("UPDATE videos SET sync_state='Not synced', synced_at=NULL WHERE synced_at < ?").run(cutoff);
}
export function createYouTube(apiKey, fetchImpl=fetch) {
  async function get(resource, params) {
    if (!apiKey) fail(503,'Configure YOUTUBE_API_KEY on the server first.');
    const u=new URL('https://www.googleapis.com/youtube/v3/'+resource);
    for(const [k,v] of Object.entries(params)) u.searchParams.set(k,v);
    u.searchParams.set('key',apiKey);
    let response;
    try { response=await fetchImpl(u,{signal:AbortSignal.timeout(20000),redirect:'error'}); }
    catch { throw Error('YouTube request timed out or could not connect.'); }
    if(!response.ok) throw Error(`YouTube returned HTTP ${response.status}. Check API key, quotas and service availability.`);
    const data=await response.json();
    if(!Array.isArray(data.items)) throw Error('Unexpected YouTube response.');
    return data.items;
  }
  async function resolve(ref) {
    const filter=ref.startsWith('@')?{forHandle:ref}:{id:ref};
    const rows=await get('channels',{part:'id,snippet,contentDetails',...filter});
    if(!rows.length) fail(404,'YouTube channel not found.');
    return rows[0];
  }
  async function recent(ref) {
    const channel=await resolve(ref);
    const playlistId=channel.contentDetails?.relatedPlaylists?.uploads;
    if(!playlistId) return [];
    const rows=await get('playlistItems',{part:'snippet,contentDetails',playlistId,maxResults:'50'});
    return rows.map(r=>({id:r.contentDetails?.videoId,title:r.snippet?.title,published:r.contentDetails?.videoPublishedAt})).filter(x=>/^[A-Za-z0-9_-]{11}$/.test(x.id||''));
  }
  async function sync(db, channelId=null) {
    const channels=db.prepare("SELECT * FROM channels WHERE status='Active' AND source!='demo'"+(channelId?' AND id=?':'')).all(...(channelId?[channelId]:[]));
    const update=db.prepare('UPDATE videos SET sync_state=?,synced_at=? WHERE id=?');
    const insert=db.prepare('INSERT INTO metrics(video_id,views,likes,comments,recorded_at) VALUES (?,?,?,?,?)');
    const items=[]; let errors=0, synced=0, unavailable=0;
    for(const ch of channels) {
      const videos=db.prepare('SELECT id,yt_id FROM videos WHERE channel_id=? AND yt_id IS NOT NULL').all(ch.id);
      if(!videos.length) continue;
      try {
        const channel=await resolve(ch.ref);
        for(const v of videos) items.push({...v,channel:channel.id});
      } catch {
        errors+=videos.length;
        for(const v of videos) update.run('Channel unavailable',date(),v.id);
      }
    }
    const metric = x => /^\d+$/.test(String(x??'')) && Number.isSafeInteger(Number(x)) ? Number(x) : null;
    for(let i=0;i<items.length;i+=BATCH_SIZE) {
      const batch=items.slice(i,i+BATCH_SIZE);
      try {
        const rows=await get('videos',{part:'snippet,statistics',id:batch.map(x=>x.yt_id).join(',')});
        const byId=new Map(rows.map(x=>[x.id,x]));
        for(const v of batch) {
          const r=byId.get(v.yt_id), now=date();
          if(!r || r.snippet?.channelId!==v.channel) {
            db.prepare('DELETE FROM metrics WHERE video_id=?').run(v.id);
            update.run(r?'Channel mismatch':'Unavailable',now,v.id); unavailable++; continue;
          }
          const s=r.statistics||{};
          // Cache individual public metrics only; never aggregate across channels.
          insert.run(v.id,metric(s.viewCount),metric(s.likeCount),metric(s.commentCount),now);
          update.run('Synced',now,v.id); synced++;
        }
      } catch {
        errors+=batch.length;
        for(const v of batch) update.run('Sync error',date(),v.id);
      }
    }
    return {synced,unavailable,errors,detail:`${synced} refreshed, ${unavailable} unavailable or mismatched, ${errors} errors.`};
  }
  return {resolve,recent,sync};
}
