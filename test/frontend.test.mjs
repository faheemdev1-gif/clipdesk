import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { openDb, seedDemo } from '../src/db.mjs';
const source=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').split('\n(async()=>')[0];
test('frontend renders all views with demo data and safely escapes user content',()=>{
  const db=openDb(':memory:');seedDemo(db);
  const state={channels:db.prepare('SELECT * FROM channels').all(),campaigns:db.prepare('SELECT * FROM campaigns').all(),tasks:db.prepare('SELECT * FROM tasks').all(),runs:db.prepare('SELECT * FROM runs').all(),
    videos:db.prepare('SELECT v.*,c.name channel_name,p.name campaign_name,p.min_views FROM videos v JOIN channels c ON v.channel_id=c.id LEFT JOIN campaigns p ON v.campaign_id=p.id').all(),
    config:{demo:true,youtubeConfigured:false,interval:30}};
  const element={addEventListener(){},showModal(){},close(){}};
  const context=vm.createContext({document:{querySelector:()=>element,addEventListener(){}},fixture:state});
  vm.runInContext(source+'\nstate=fixture;session={username:"admin"};',context);
  for(const [page,needle] of [['dashboard','Campaign budget overview'],['channels','Channel'],['campaigns','Budget'],['videos','Public views'],['analytics','Analytics'],['tasks','Publishing tasks'],['runs','Sync history'],['settings','YouTube Data API']]){
    const html=vm.runInContext(`page=${JSON.stringify(page)};page==='dashboard'?dashboard():page==='analytics'?analytics():page==='settings'?settings():tablePage(page)+table(cols[page],tableRows(page,state[page]))`,context);
    assert.ok(html.includes(needle),page);
  }
  assert.equal(vm.runInContext('esc("<script>alert(1)</script>")',context),'&lt;script&gt;alert(1)&lt;/script&gt;');
  const rendered=vm.runInContext('tableRows("channels",state.channels).join("")',context);assert.match(rendered,/Northline Studio/);
  const plot=vm.runInContext('plot([{views:100,recorded_at:"2026-12-01T10:00:00Z"},{views:200,recorded_at:"2026-12-02T10:00:00Z"}])',context);assert.match(plot,/<polyline/);
  db.close();
});
