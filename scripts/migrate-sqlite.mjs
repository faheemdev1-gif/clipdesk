import {DatabaseSync} from 'node:sqlite';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {connectPostgres,initialize} from '../src/db.mjs';
const definitions={
 channels:['id','name','ref','account','niche','status','created_at','source'],
 campaigns:['id','name','client','budget_cents','rate_cents','min_views','status','notes','created_at'],
 videos:['id','channel_id','campaign_id','yt_id','title','status','created_at','notes','reported_views','reward_cents','reported_at','report_source'],
 tasks:['id','channel_id','campaign_id','title','due','status','created_at']
};
export async function migrate(source,db){
 if(source.prepare("SELECT value FROM settings WHERE key='seeded'").get())throw Error('Demo databases cannot be migrated into a live workspace.');
 await initialize(db,false);
 return db.transaction(async tx=>{
  await tx.one("SELECT expires FROM sync_lease WHERE name='youtube' FOR UPDATE");
  const totals={};
  for(const [table,cols] of Object.entries(definitions)){
   if(await tx.one(`SELECT id FROM ${table} LIMIT 1`))throw Error('Destination PostgreSQL database must be empty. No records have been imported.');
   const rows=source.prepare(`SELECT ${cols.join(',')} FROM ${table} ORDER BY id`).all();
   for(const row of rows){
    if(row.source==='demo'||row.report_source==='demo')throw Error('Demo data cannot be imported to a live workspace.');
    await tx.run(`INSERT INTO ${table}(${cols.join(',')}) VALUES (${cols.map(()=>'?').join(',')})`,...cols.map(c=>row[c]));
   }
   totals[table]=rows.length;
   await tx.run(`SELECT setval(pg_get_serial_sequence('${table}','id'),COALESCE(MAX(id),1),COUNT(*)>0) FROM ${table}`);
  }
  return totals;
 });
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let source,db;
 try{
  const path=process.argv[2];if(!path)throw Error('Usage: npm run migrate:sqlite -- path/to/live.sqlite');
  if(process.env.DEMO_MODE==='true')throw Error('Set DEMO_MODE=false for a live migration.');
  source=new DatabaseSync(path,{readOnly:true});db=connectPostgres(process.env.DATABASE_URL||process.env.POSTGRES_URL);
  console.log('Migrated rows:',await migrate(source,db));
  console.log('Public YouTube counters will be refreshed; old login sessions and job logs were not migrated.');
 }catch(e){console.error('Migration failed:',e.code||e.message);process.exitCode=1;}
 finally{source?.close();await db?.close();}
}
