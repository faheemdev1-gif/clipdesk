const root=document.querySelector('#app'),modal=document.querySelector('#modal'),toast=document.querySelector('#toast');
const icons={
  dashboard:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  channels:'<rect x="3" y="5" width="18" height="13" rx="2"/><path d="m10 9 5 3-5 3zM8 22h8"/>',
  campaigns:'<rect x="4" y="5" width="16" height="16" rx="2"/><rect x="8" y="3" width="8" height="4" rx="1"/><path d="M8 12h8M8 16h6"/>',
  videos:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m10 8 6 4-6 4z"/>',
  tasks:'<path d="M9 11l2 2 4-4M9 17h6"/><rect x="4" y="4" width="16" height="17" rx="2"/>',
  runs:'<path d="M3 12a9 9 0 1 1 2.7 6.4M3 12V5m0 7h7M12 7v5l3 2"/>',
  settings:'<circle cx="12" cy="12" r="3"/><path d="M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/>',
  logout:'<path d="M9 21H4V3h5m5 5 4 4-4 4m-6-4h10"/>',
  plus:'<path d="M12 5v14M5 12h14"/>', refresh:'<path d="M20 7a9 9 0 0 0-15 0L3 10m0-7v7h7m-6 7a9 9 0 0 0 15 0l2-3m0 7v-7h-7"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 17v4h16v-4"/>',
  money:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9h1m10 6h1"/>',
  target:'<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  arrow:'<path d="M8 16 16 8m-8 0h8v8"/>',chevron:'<path d="m9 18 6-6-6-6"/>',
  edit:'<path d="m14 5 5 5M4 20l5-1L21 7l-4-4L5 15z"/>',trash:'<path d="M4 7h16M9 7V4h6v3m-9 0 1 13h10l1-13M10 11v5m4-5v5"/>',
  close:'<path d="m6 6 12 12M18 6 6 18"/>',info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  check:'<path d="m5 12 4 4L19 6"/>', eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  file:'<path d="M6 3h8l4 4v14H6zM14 3v5h5M9 12h6m-6 4h6"/>', chart:'<path d="M4 4v16h16M8 14l4-4 4 3 4-7"/>'
};
const icon=n=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+(icons[n]||icons.info)+'</svg>';
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=x=>x==null?'—':Number(x).toLocaleString('en-US');
const usd=x=>x==null?'—':(Number(x)/100).toLocaleString('en-US',{style:'currency',currency:'USD'});
const dt=x=>x?new Date(x).toLocaleString(undefined,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}):'—';
const shortDate=x=>x?new Date(x+'T00:00:00').toLocaleDateString(undefined,{month:'short',day:'numeric',year:'numeric'}):'—';
const sum=(list,fn)=>list.reduce((a,x)=>a+(Number(fn(x))||0),0);
const btn=(label,action,ico='',style='',data='')=>`<button type="button" class="btn ${style}" data-action="${action}" ${data}>${ico?icon(ico):''}${esc(label)}</button>`;
const badge=s=>{let color=['Active','Approved','Paid','Synced','Success','Done','Demo'].includes(s)?'green':['Published','Submitted','In progress','Running'].includes(s)?'blue':['Paused','Partial','Open','Not synced','Draft','Interrupted'].includes(s)?'amber':['Rejected','Failed','Unavailable','Sync error','Channel mismatch','Channel unavailable'].includes(s)?'red':'';return `<span class="badge ${color}"><span class="dot"></span>${esc(s)}</span>`;};
const empty=(title='No records yet',desc='Add your first record to get started.')=>`<div class="empty">${icon('file')}<strong>${esc(title)}</strong>${esc(desc)}</div>`;
const NAV=[['dashboard','Overview','dashboard'],['channels','Channels','channels'],['campaigns','Campaigns','campaigns'],['videos','Videos','videos'],['analytics','Analytics','chart'],['tasks','Publishing tasks','tasks'],['runs','Sync history','runs'],['settings','Integrations','settings']];
let state=null,session=null,page='dashboard',filters={},toastTimer,modalSave;
async function api(url,method='GET',body){
  const res=await fetch(url,{method,headers:body!==undefined?{'Content-Type':'application/json'}:{},body:body!==undefined?JSON.stringify(body):undefined});
  const result=await res.json();
  if(!res.ok){
    if(res.status===401 && url!=='/api/login'){session={authenticated:false};login();modal.close();}
    throw Error(result.error||'Request failed');
  }return result;
}
function notify(text,error=false){toast.textContent=text;toast.className='show'+(error?' error':'');clearTimeout(toastTimer);toastTimer=setTimeout(()=>toast.className='',5000);}
async function load(){state=await api('/api/state');}
async function refresh(){await load();render();}
const brand=()=>`<div class="brand"><div class="logo">${icon('videos')}</div>Clipdesk</div>`;
function login(){root.innerHTML=`<main class="login-page"><section class="login-card">${brand()}<h1>Sign in</h1><p>Manage your clipping operations.</p>${session?.demo?'<div class="banner">Demo mode is enabled. Use your configured administrator credentials.</div>':''}<form id="login-form"><div class="field"><label for="username">Username</label><input id="username" name="username" autocomplete="username" value="${esc(session?.username||'admin')}" required></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required></div><button class="btn primary" type="submit">Sign in</button><div class="field-error" id="login-error"></div></form></section></main>`;
  document.querySelector('#login-form').addEventListener('submit',async e=>{e.preventDefault();const button=e.target.querySelector('button');button.disabled=true;try{await api('/api/login','POST',Object.fromEntries(new FormData(e.target)));session=await api('/api/session');await refresh();}catch(err){document.querySelector('#login-error').textContent=err.message;button.disabled=false;}});
}
function layout(content) {
  const title=NAV.find(n=>n[0]===page)?.[1]||'Overview';
  root.innerHTML=`<div class="shell"><aside class="sidebar" id="sidebar">${brand()}<div class="nav-label">Workspace</div>${NAV.slice(0,5).map(n=>nav(n)).join('')}<div class="nav-label">Operations</div>${NAV.slice(5).map(n=>nav(n)).join('')}<div class="sidebar-foot"><div class="profile"><div class="profile-avatar">${esc((session?.username||'A').slice(0,1).toUpperCase())}</div><div><div class="strong">${esc(session?.username||'Admin')}</div><span>Administrator</span></div></div><button class="nav-button" data-action="logout">${icon('logout')}Sign out</button></div></aside><main class="main"><header class="topbar"><div class="crumb">${btn('','menu','menu','icon mobile-menu')}Workspace ${icon('chevron')} <b>${esc(title)}</b></div><div class="top-actions">${state.config.demo?'<span class="badge amber">Demo data</span>':state.config.youtubeConfigured?'<span class="badge green"><span class="dot"></span>YouTube configured</span>':'<span class="badge">YouTube not configured</span>'}${btn('Refresh','refresh','refresh','optional')}</div></header><div class="workspace">${content}</div></main></div>`;
}
const nav=n=>`<button class="nav-button ${page===n[0]?'active':''}" data-action="nav" data-page="${n[0]}">${icon(n[2])}${n[1]}</button>`;
const head=(title,desc,actions='')=>`<div class="page-head"><div><h1>${title}</h1><p>${desc}</p></div><div class="head-actions">${actions}</div></div>`;
const panel=(title,desc,body,action='')=>`<section class="panel"><div class="panel-head"><div><h2>${title}</h2>${desc?'<p>'+desc+'</p>':''}</div>${action}</div>${body}</section>`;
function metric(label,value,note,ico,color=''){return `<div class="metric-card"><div class="metric-top">${esc(label)}<span class="metric-icon ${color}">${icon(ico)}</span></div><div class="metric-value">${esc(value)}</div><div class="metric-note">${esc(note)}</div></div>`;}
function chartProgress(label,value,total,color=''){return `<div class="progress-row"><span>${esc(label)}</span><b>${esc(value)}</b></div><div class="progress-track"><div class="progress-fill ${color}" style="width:${Math.max(0,Math.min(100,total?100*value/total:0))}%"></div></div>`;}
function dashboard() {
  const v=state.videos,c=state.channels,p=state.campaigns;
  const reports=v.filter(x=>x.reward_cents!==null && x.report_source),eligible=v.filter(x=>x.status==='Submitted'&&x.reported_views!==null&&x.min_views!==null&&x.reported_views>=x.min_views);
  const overall=`<div class="cards">${metric('Active channels',fmt(c.filter(x=>x.status==='Active').length),fmt(c.length)+' registered channels','channels')}${metric('Tracked videos',fmt(v.length),fmt(v.filter(x=>x.status==='Submitted').length)+' awaiting review','videos','purple')}${metric('Reported rewards',usd(sum(reports,x=>x.reward_cents)),reports.length+' imported or manually reported clips','money','green')}${metric('Qualified submissions',fmt(eligible.length),'Based on reported views and campaign rules','target','amber')}</div>`;
  const statusCounts=['Draft','Published','Submitted','Approved','Rejected','Paid'].map(s=>[s,v.filter(x=>x.status===s).length]);
  const budgetBody=p.length?`<div class="panel-body">${p.slice(0,5).map(x=>{const rewards=sum(v.filter(y=>y.campaign_id===x.id),y=>y.reward_cents);const pct=x.budget_cents?Math.min(100,rewards/x.budget_cents*100):0;return `<div class="progress-row"><div class="grow"><div class="cell-main trunc">${esc(x.name)}</div><div class="cell-sub">${esc(x.client)}</div></div><span class="nowrap"><b>${usd(rewards)}</b> <small>/ ${usd(x.budget_cents)}</small></span></div><div class="progress-track"><div class="progress-fill ${pct>=90?'amber':'green'}" style="width:${pct}%"></div></div>`;}).join('')}</div>` : empty('No campaigns','Create a campaign to track the reported budget.');
  const latest=state.runs.slice(0,4);
  return head('Overview','Monitor registered channels, campaign submissions and reporting.',btn('Add video','add','plus','primary','data-entity="videos"')+btn('Sync statistics','sync','refresh','',state.config.demo||!state.config.youtubeConfigured?'disabled':''))+
    (state.config.demo?'<div class="banner">'+icon('info')+'You are viewing fictional sample data. Live API calls are disabled in this workspace.</div>':'')+overall+
    `<div class="cols">${panel('Campaign budget overview','Reported rewards compared with campaign budgets',budgetBody,btn('All campaigns','nav','chevron','tiny','data-page="campaigns"'))}${panel('Submission pipeline','Internal workflow status',`<div class="panel-body">${statusCounts.map(([s,n])=>chartProgress(s,n,v.length,s==='Approved'||s==='Paid'?'green':s==='Submitted'?'amber':'')).join('')}</div>`)}</div>`+
    `<div class="cols">${panel('Recent videos','Latest registered clips',v.length?`<div class="panel-body">${v.slice(0,5).map(x=>`<div class="quick-row"><div class="avatar">${icon('videos')}</div><div class="grow"><div class="cell-main trunc">${esc(x.title)}</div><div class="cell-sub trunc">${esc(x.channel_name)} · ${esc(x.campaign_name||'Unassigned')}</div></div>${badge(x.status)}<button class="btn icon tiny" aria-label="View video analytics" data-action="history" data-id="${x.id}">${icon('chart')}</button></div>`).join('')}</div>`:empty(),btn('All videos','nav','chevron','tiny','data-page="videos"'))}${panel('Synchronisation activity','Latest API runs and results',latest.length?`<div class="panel-body">${latest.map(x=>`<div class="quick-row"><div class="metric-icon ${x.state==='Success'?'green':''}">${icon('runs')}</div><div class="grow"><div class="cell-main">${esc(x.kind)}</div><div class="cell-sub trunc">${esc(x.detail)}</div><div class="cell-sub">${dt(x.started_at)}</div></div>${badge(x.state)}</div>`).join('')}</div>`:empty('No runs','Configure YouTube to begin refreshing public statistics.'),btn('History','nav','chevron','tiny','data-page="runs"'))}</div>`;
}
const cols={
 channels:['Channel','Account label','Niche','Status','Actions'],
 campaigns:['Campaign','Budget','Rate / 1K','Min. views','Reported rewards','Status','Actions'],
 videos:['Video','Channel / campaign','Status','Public views','Reported views','Reported reward','Actions'],
 tasks:['Task','Assigned channel','Campaign','Due date','Status','Actions'],
 runs:['Job','Started','Finished','Result','Details']
};
function table(headers,rows){return rows.length?`<div class="table-wrap"><table><thead><tr>${headers.map(h=>'<th>'+esc(h)+'</th>').join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`:empty('No matching records','Change filters or add a new record.');}
const editDelete=(entity,x)=>`<div class="actions">${btn('Edit','edit','edit','tiny',`data-entity="${entity}" data-id="${x.id}"`)}${btn('','delete','trash','icon tiny danger',`aria-label="Delete record" data-entity="${entity}" data-id="${x.id}"`)}</div>`;
function tableRows(entity,items) {
  if(entity==='channels')return items.map(x=>`<tr><td><div class="cell-name"><div class="avatar">${esc(x.name.slice(0,2).toUpperCase())}</div><div><div class="cell-main">${esc(x.name)}</div><div class="cell-sub">${esc(x.ref)}</div></div></div></td><td>${esc(x.account||'—')}</td><td>${esc(x.niche||'—')}</td><td>${badge(x.status)}</td><td><div class="actions">${btn('Discover','discover','eye','tiny',`data-id="${x.id}" ${state.config.demo||!state.config.youtubeConfigured?'disabled':''}`)}${editDelete(entity,x)}</div></td></tr>`);
  if(entity==='campaigns')return items.map(x=>`<tr><td><div class="cell-main">${esc(x.name)}</div><div class="cell-sub">${esc(x.client||'No client')}</div></td><td>${usd(x.budget_cents)}</td><td>${usd(x.rate_cents)}</td><td>${fmt(x.min_views)}</td><td>${usd(sum(state.videos.filter(v=>v.campaign_id===x.id),v=>v.reward_cents))}</td><td>${badge(x.status)}</td><td>${editDelete(entity,x)}</td></tr>`);
  if(entity==='videos')return items.map(x=>`<tr><td><div class="cell-main">${esc(x.title)}</div><div class="cell-sub">${x.url?`<a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">Open YouTube ↗</a>`:'No published link'}</div></td><td><div>${esc(x.channel_name)}</div><div class="cell-sub">${esc(x.campaign_name||'Unassigned')}</div></td><td>${badge(x.status)}</td><td><div>${fmt(x.public_views)}</div><div class="cell-sub">${esc(x.sync_state)} · ${dt(x.metric_at)}</div></td><td>${fmt(x.reported_views)}<div class="cell-sub">${esc(x.report_source||'Not reported')}</div></td><td>${usd(x.reward_cents)}</td><td><div class="actions">${btn('','history','chart','tiny icon',`aria-label="Video history" data-id="${x.id}"`)}${btn('Report','report','file','tiny',`data-id="${x.id}"`)}${editDelete(entity,x)}</div></td></tr>`);
  if(entity==='tasks')return items.map(x=>`<tr><td><div class="cell-main">${esc(x.title)}</div></td><td>${esc(x.channel_name||'—')}</td><td>${esc(x.campaign_name||'—')}</td><td>${shortDate(x.due)}</td><td>${badge(x.status)}</td><td><div class="actions">${x.status!=='Done'?btn('Done','complete','check','tiny',`data-id="${x.id}"`):''}${editDelete(entity,x)}</div></td></tr>`);
  return items.map(x=>`<tr><td class="cell-main">${esc(x.kind)}</td><td>${dt(x.started_at)}</td><td>${dt(x.ended_at)}</td><td>${badge(x.state)}</td><td>${esc(x.detail)}</td></tr>`);
}
const descriptions={channels:'Register YouTube handles and organise them by account or niche.',campaigns:'Define campaign budgets, payment rates and submission thresholds.',videos:'Manage published video links, public metrics and reported campaign rewards.',tasks:'Prepare, review and manually publish authorised clips; record the final video links.',runs:'Monitor scheduled and manually triggered YouTube statistics retrieval.'};
const singular={channels:'channel',campaigns:'campaign',videos:'video',tasks:'task'};
function option(value,label,selected){return `<option value="${esc(value)}" ${String(value)===String(selected)?'selected':''}>${esc(label)}</option>`;}
const recordOptions=(list,selected,emptyLabel)=>[option('',emptyLabel,selected),...list.map(x=>option(x.id,x.name,selected))].join('');
function tablePage(entity){
  const list=state[entity],title=NAV.find(n=>n[0]===entity)?.[1];
  const statuses=[...new Set(list.map(x=>x.status||x.state).filter(Boolean))].sort();
  const statusOptions=[option('','All statuses',filters.status),...statuses.map(s=>option(s,s,filters.status))].join('');
  const actions=(entity==='channels'?btn('Check duplicates','duplicates','check','',state.config.demo||!state.config.youtubeConfigured?'disabled':'')+btn('Import channels','import-channels','upload'):'')+(entity==='videos'?btn('Import report','import-rewards','upload')+'<a class="btn" href="/api/export">'+icon('download')+'Export report</a>':'')+(entity!=='runs'?btn('Add '+singular[entity],'add','plus','primary',`data-entity="${entity}"`):btn('Sync statistics','sync','refresh','primary',state.config.demo||!state.config.youtubeConfigured?'disabled':''));
  return head(title,descriptions[entity],actions)+`<section class="panel"><div class="filters"><input id="search" aria-label="Search records" placeholder="Search ${title.toLowerCase()}…" value="${esc(filters.search||'')}"><select id="status-filter" aria-label="Filter by status">${statusOptions}</select>${entity==='videos'?'<select id="campaign-filter" aria-label="Filter by campaign">'+recordOptions(state.campaigns,filters.campaign,'All campaigns')+'</select><select id="channel-filter" aria-label="Filter by channel">'+recordOptions(state.channels,filters.channel,'All channels')+'</select>':''}<span id="results-count" class="count"></span></div><div id="results"></div>${entity==='videos'?'<div class="source-note">Public YouTube counters are shown per video. Reported views and rewards are separate, user-imported or manually entered campaign data; they are not automatically verified.</div>':''}</section>`;
}
function updateTable(){
  const target=document.querySelector('#results');if(!target)return;
  const items=state[page].filter(x=>{
    if(filters.status&&(x.status||x.state)!==filters.status)return false;
    if(filters.campaign&&String(x.campaign_id)!==filters.campaign)return false;
    if(filters.channel&&String(x.channel_id)!==filters.channel)return false;
    return !filters.search||Object.values(x).some(v=>String(v??'').toLowerCase().includes(filters.search.toLowerCase()));
  });
  document.querySelector('#results-count').textContent=items.length+' records';
  target.innerHTML=table(cols[page],tableRows(page,items));
}
function analytics(){
  const channel=state.channels.find(c=>String(c.id)===filters.channel)||state.channels[0];
  const records=channel?state.videos.filter(v=>v.channel_id===channel.id):[];
  return head('Analytics','Inspect individual video performance without combining unrelated YouTube channels.',btn('Sync channel','sync-channel','refresh','primary',channel&&!state.config.demo&&state.config.youtubeConfigured?`data-id="${channel.id}"`:'disabled'))+
  `<section class="panel"><div class="filters"><label for="analytics-channel" class="strong">Channel</label><select class="select-channel" id="analytics-channel">${state.channels.length?state.channels.map(c=>option(c.id,c.name,channel?.id)).join(''):option('','No channels','')}</select><span class="count">${records.length} videos</span></div>${table(['Video','Public views','Likes','Comments','Last recorded','History'],records.map(v=>`<tr><td class="cell-main">${esc(v.title)}</td><td>${fmt(v.public_views)}</td><td>${fmt(v.public_likes)}</td><td>${fmt(v.public_comments)}</td><td>${dt(v.metric_at)}</td><td>${btn('View history','history','chart','tiny',`data-id="${v.id}"`)}</td></tr>`))}<div class="source-note">Public metric snapshots expire after 29 days. Missing metrics are displayed as —, not zero. Source: YouTube Data API (fictional data in demo mode).</div></section>`;
}
function settings(){
  return head('Integrations','Configure the sources used to populate this workspace.')+
  `<div class="settings-grid">${panel('YouTube Data API','Public video statistics and recent upload discovery',`<div class="panel-body"><div class="quick-row"><div class="metric-icon">${icon('videos')}</div><div class="grow"><div class="strong">YouTube API key</div><small>Server environment variable</small></div>${badge(state.config.youtubeConfigured?'Active':'Not configured')}</div><div class="quick-row"><div class="grow">Scheduled refresh</div><b>${state.config.scheduled?'Daily (03:00 UTC)':'Not configured'}</b></div><p class="tiny-text muted">Set <code>YOUTUBE_API_KEY</code> in Vercel Environment Variables and redeploy. No channel passwords are required to read public statistics.</p></div>`)}${panel('Whop / Content Rewards','Manual source import',`<div class="panel-body"><div class="quick-row"><div class="metric-icon green">${icon('file')}</div><div class="grow"><div class="strong">Campaign report CSV</div><small>Import submissions and reported rewards</small></div>${badge('Manual')}</div><p class="tiny-text muted">An authorised submissions API is not confirmed. Export a report from your account and normalise the columns before importing.</p><div class="section-gap">${btn('Import report','import-rewards','upload','primary')}</div></div>`)}${panel('Data & privacy','Workspace controls',`<div class="panel-body"><ul class="list-clean"><li>Only the signed-in administrator can access records.</li><li>Public API snapshots expire after 29 days.</li><li>Removing a channel also removes its associated video metrics and tasks.</li><li>Report values are separate from public view counters.</li><li>Keep the Neon database and Vercel environment variables private.</li></ul></div>`)}${panel('Publishing workflow','Human-approved publishing',`<div class="panel-body"><p class="muted tiny-text">Create a publishing task, upload your authorised clip in YouTube Studio, then register its published URL here. The app does not automate account creation, mass publishing or browser sign-ins.</p><div class="section-gap"><a href="https://studio.youtube.com/" target="_blank" rel="noopener noreferrer" class="btn">Open YouTube Studio ${icon('arrow')}</a></div></div>`)}</div>`;
}
function render(){
  layout(page==='dashboard'?dashboard():page==='analytics'?analytics():page==='settings'?settings():tablePage(page));
  updateTable();
  for(const [id,key] of [['search','search'],['status-filter','status'],['campaign-filter','campaign'],['channel-filter','channel']]){const e=document.getElementById(id);if(e)e.addEventListener(id==='search'?'input':'change',()=>{filters[key]=e.value;updateTable();});}
  document.querySelector('#analytics-channel')?.addEventListener('change',e=>{filters.channel=e.target.value;render();});
}
function showModal(title,content,onSave,label='Save'){
  if(modal.open)modal.close();modalSave=onSave;
  modal.innerHTML=`<form id="modal-form"><div class="dialog-header"><h2>${esc(title)}</h2>${btn('','close-modal','close','icon','aria-label="Close dialog"')}</div><div class="dialog-content">${content}<div id="modal-error" class="field-error" role="alert"></div></div><div class="dialog-footer">${btn(onSave?'Cancel':'Close','close-modal')}${onSave?`<button type="submit" class="btn primary">${esc(label)}</button>`:''}</div></form>`;
  modal.showModal();
  modal.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();if(!modalSave)return;const b=e.target.querySelector('[type=submit]');b.disabled=true;try{await modalSave(Object.fromEntries(new FormData(e.target)));modal.close();await refresh();}catch(err){modal.querySelector('#modal-error').textContent=err.message;b.disabled=false;}});
}
const field=(name,label,value='',type='text',extra='',hint='',wide=false)=>`<div class="field ${wide?'span2':''}"><label for="f-${name}">${esc(label)}</label><input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" ${extra}>${hint?'<small>'+esc(hint)+'</small>':''}</div>`;
const select=(name,label,opts,required=false)=>`<div class="field"><label for="f-${name}">${esc(label)}</label><select id="f-${name}" name="${name}" ${required?'required':''}>${opts}</select></div>`;
const textarea=(name,label,value='',hint='')=>`<div class="field span2"><label for="f-${name}">${esc(label)}</label><textarea id="f-${name}" name="${name}">${esc(value)}</textarea>${hint?'<small>'+esc(hint)+'</small>':''}</div>`;
const opts=(arr,v)=>arr.map(s=>option(s,s,v)).join('');
function editor(entity,id,prefill={}){
  const x=id?state[entity].find(r=>r.id===Number(id)):prefill;
  if(!x)throw Error('Record no longer exists.');
  let f='';
  if(entity==='channels')f=field('name','Display name',x.name,'text','required maxlength="120"')+field('ref','YouTube handle or channel ID',x.ref,'text','required maxlength="300"','Example: @yourchannel')+field('account','Account label',x.account,'text','maxlength="120"','Use a team or account label, not a password.')+field('niche','Niche',x.niche,'text','maxlength="120"')+select('status','Status',opts(['Active','Paused','Archived'],x.status||'Active'));
  if(entity==='campaigns')f=field('name','Campaign name',x.name,'text','required maxlength="120"')+field('client','Client / brand',x.client,'text','maxlength="120"')+field('budget','Budget (USD)',x.budget_cents==null?'0':x.budget_cents/100,'number','required min="0" step="0.01"')+field('rate','Reward per 1,000 views (USD)',x.rate_cents==null?'1':x.rate_cents/100,'number','required min="0" step="0.01"')+field('min_views','Minimum reported views',x.min_views??'10000','number','required min="0" step="1"')+select('status','Status',opts(['Active','Paused','Completed'],x.status||'Active'))+textarea('notes','Campaign notes',x.notes);
  if(entity==='videos')f=field('title','Video title',x.title,'text','required maxlength="160"','',true)+select('channel_id','Publishing channel',recordOptions(state.channels,x.channel_id,'Select channel'),true)+select('campaign_id','Campaign',recordOptions(state.campaigns,x.campaign_id,'Unassigned'))+field('url','Published YouTube video URL',x.url||x.yt_id||'','text','maxlength="1000"','Optional only for drafts.',true)+select('status','Workflow status',opts(['Draft','Published','Submitted','Approved','Rejected','Paid'],x.status||'Draft'))+textarea('notes','Notes',x.notes);
  if(entity==='tasks')f=field('title','Task title',x.title,'text','required maxlength="160"','',true)+select('channel_id','Channel',recordOptions(state.channels,x.channel_id,'Unassigned'))+select('campaign_id','Campaign',recordOptions(state.campaigns,x.campaign_id,'Unassigned'))+field('due','Due date',x.due||'','date')+select('status','Status',opts(['Open','In progress','Done'],x.status||'Open'));
  showModal((id?'Edit ':'Add ')+singular[entity],`<div class="form-grid">${f}</div>`,async data=>{await api('/api/'+entity+(id?'/'+id:''),id?'PUT':'POST',data);notify(id?'Record updated':'Record added');});
}
function importModal(kind){
  const channels=kind==='channels';
  const example=channels?'name,ref,account,niche,status\nMy Channel,@mychannel,Team A,Education,Active':'video_url,channel_ref,title,status,reported_views,reward_usd\nhttps://youtu.be/VIDEO_ID_HERE,@mychannel,My Clip,Submitted,12000,12.00';
  showModal(channels?'Import channels':'Import campaign report',`<div class="help-block">${channels?'Use the channel template below. Identical handles update existing records.':'Export your campaign from Content Rewards and map its columns to the template. Register channels before importing. Rewards must be USD; pending status maps to Submitted. Duplicate video IDs are rejected.'}<pre>${esc(example)}</pre></div><div class="form-grid">${channels?'':select('campaign_id','Campaign',recordOptions(state.campaigns,'','Keep existing / unassigned'))}<div class="field span2"><label for="import-file">Choose CSV or TSV file</label><input id="import-file" type="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values"></div>${textarea('text','Or paste delimited text','','Maximum 500 rows. Imports are atomic: invalid rows roll back the file.')}</div>`,async b=>{const r=await api('/api/import/'+kind,'POST',{text:b.text,campaign_id:b.campaign_id});notify(`${r.added} added, ${r.updated} updated`);},'Import');
  modal.querySelector('#import-file').addEventListener('change',async e=>{const file=e.target.files[0];if(!file)return;if(file.size>2e6){notify('File is too large',true);return;}modal.querySelector('[name=text]').value=await file.text();});
}
function plot(rows){
  const values=rows.filter(x=>x.views!==null);
  if(!values.length)return empty('No metric snapshots','Register a published video and run a YouTube sync.');
  const max=Math.max(1,...values.map(x=>x.views)),w=530,h=180,left=55,right=12,top=14,bottom=30;
  const x=i=>left+(w-left-right)*(values.length===1?.5:i/(values.length-1)),y=v=>top+(h-top-bottom)*(1-v/max);
  const points=values.map((v,i)=>x(i)+','+y(v.views)).join(' ');
  return `<div class="chart"><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Public views over time">${[0,.25,.5,.75,1].map(n=>`<line x1="${left}" y1="${y(max*n)}" x2="${w-right}" y2="${y(max*n)}" stroke="#e5eaf2"/><text x="0" y="${y(max*n)+4}">${fmt(Math.round(max*n))}</text>`).join('')}<polyline points="${points}" fill="none" stroke="#3268ee" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${values.map((v,i)=>`<circle cx="${x(i)}" cy="${y(v.views)}" r="3" fill="#3268ee"><title>${esc(dt(v.recorded_at))}: ${fmt(v.views)}</title></circle>`).join('')}<text x="${left}" y="${h-5}">${esc(dt(values[0].recorded_at))}</text><text x="${w-right}" text-anchor="end" y="${h-5}">${esc(dt(values.at(-1).recorded_at))}</text></svg></div>`;
}
async function videoHistory(id){
  const x=state.videos.find(v=>v.id===Number(id));if(!x)return;
  const rows=await api('/api/videos/'+id+'/history');
  showModal(x.title,`<div class="muted tiny-text">${esc(x.channel_name)} · ${esc(x.campaign_name||'No campaign')}</div><div class="section-gap cards" style="grid-template-columns:repeat(2,minmax(0,1fr))">${metric('Public views',fmt(x.public_views),'Last available snapshot','eye')}${metric('Reported views',fmt(x.reported_views),x.report_source||'Not reported','file','green')}</div><h3 class="subheading">Public views history</h3>${plot(rows)}<p class="tiny-text muted">Source: ${state.config.demo?'fictional demo':'YouTube Data API'}. Metric snapshots are retained for 29 days. Values may change as YouTube adjusts counts.</p>`,null);
}
async function discover(id){
  const channel=state.channels.find(x=>x.id===Number(id));
  const recent=await api('/api/channels/'+id+'/recent');
  const current=new Set(state.videos.map(x=>x.yt_id));
  showModal('Recent uploads',`<p class="muted tiny-text">${esc(channel.name)} · Recent public uploads (not automatically classified as Shorts).</p><div class="section-gap">${recent.length?recent.map(v=>`<div class="quick-row"><div class="grow"><div class="cell-main trunc">${esc(v.title)}</div><div class="cell-sub">${esc(v.id)} · ${dt(v.published)}</div></div>${current.has(v.id)?'<span class="badge green">Registered</span>':btn('Track','track','plus','tiny',`data-id="${channel.id}" data-video="${esc(v.id)}" data-title="${esc(v.title)}"`)}</div>`).join(''):empty('No uploads','No recent public uploads were returned.')}</div>`,null);
}
async function doSync(id=null){
  notify('Retrieving public video statistics…');
  const r=await api('/api/sync','POST',{channel_id:id});await refresh();notify(r.detail,!!(r.errors||r.deferred));
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-action]');if(!b||b.disabled)return;
  const a=b.dataset.action,id=b.dataset.id,entity=b.dataset.entity;
  try{
    if(a==='nav'){page=b.dataset.page;filters={};render();window.scrollTo(0,0);}
    else if(a==='menu')document.querySelector('#sidebar').classList.toggle('open');
    else if(a==='logout'){await api('/api/logout','POST',{});session={authenticated:false};login();}
    else if(a==='refresh'){await refresh();notify('Dashboard refreshed');}
    else if(a==='add')editor(entity);
    else if(a==='edit')editor(entity,id);
    else if(a==='delete'){const msg=entity==='channels'?'Delete this channel and its videos, metrics and tasks?':entity==='campaigns'?'Delete campaign? Its videos and tasks become unassigned.':'Delete this record permanently?';showModal('Delete record',`<p>${msg}</p>`,async()=>{await api('/api/'+entity+'/'+id,'DELETE');notify('Record deleted');},'Delete');}
    else if(a==='close-modal')modal.close();
    else if(a==='import-channels')importModal('channels');
    else if(a==='import-rewards')importModal('rewards');
    else if(a==='report'){const x=state.videos.find(v=>v.id===Number(id));showModal('Record campaign report',`<div class="help-block">Enter figures from your authorised campaign report. These do not replace YouTube public statistics. Leave fields blank if unavailable.</div><div class="form-grid">${field('views','Reported views',x.reported_views??'','number','min="0" step="1"')}${field('reward','Reported reward (USD)',x.reward_cents==null?'':x.reward_cents/100,'number','min="0" step="0.01"')}</div>`,async data=>{await api('/api/videos/'+id+'/report','PUT',data);notify('Reported figures saved');});}
    else if(a==='history')await videoHistory(id);
    else if(a==='sync'||a==='sync-channel'){b.disabled=true;try{await doSync(a==='sync-channel'?Number(id):null);}finally{b.disabled=false;}}
    else if(a==='duplicates'){b.disabled=true;notify('Checking registered channel identities…');try{const r=await api('/api/channels/check-duplicates','POST',{});showModal('Duplicate check',`<p class="strong">${r.duplicates.length} duplicate identity groups</p><p class="muted tiny-text">Aliases are checked against the public YouTube channel ID. Review records before deleting or merging them manually.</p>${r.duplicates.map(group=>`<div class="help-block section-gap">${group.map(x=>esc(x.name)+' · '+esc(x.ref)).join('<hr class="divider">')}</div>`).join('')}${r.unresolved.length?`<p class="section-gap muted">${r.unresolved.length} channels could not be resolved.</p>`:''}`,null);}finally{b.disabled=false;}}
    else if(a==='discover'){b.disabled=true;try{await discover(id);}finally{b.disabled=false;}}
    else if(a==='track'){editor('videos',null,{channel_id:Number(id),url:'https://www.youtube.com/watch?v='+b.dataset.video,title:b.dataset.title,status:'Published'});}
    else if(a==='complete'){const x=state.tasks.find(t=>t.id===Number(id));await api('/api/tasks/'+id,'PUT',{...x,status:'Done'});await refresh();notify('Task completed');}
  }catch(err){notify(err.message,true);}
});
modal.addEventListener('click',e=>{if(e.target===modal)modal.close();});
(async()=>{try{session=await api('/api/session');if(session.authenticated)await refresh();else login();}catch(err){root.innerHTML='<div class="loading">'+esc(err.message)+'</div>';}})();
