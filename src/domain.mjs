export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const fail = (status, msg) => { throw new HttpError(status, msg); };
export function str(value, field, max = 200, required = true) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail(400, `${field} is invalid`);
  return value.trim();
}
export function int(value, field, max = Number.MAX_SAFE_INTEGER) {
  if (value === '' || value === null || value === undefined || !/^\d+$/.test(String(value))) fail(400, `${field} must be a non-negative integer`);
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n > max) fail(400, `${field} is out of range`);
  return n;
}
export function money(value, field) {
  if (!/^\d+(\.\d{1,2})?$/.test(String(value))) fail(400, `${field} must be a non-negative decimal with up to 2 places`);
  const n = Math.round(Number(value) * 100);
  if (!Number.isSafeInteger(n) || n > 1e12) fail(400, `${field} is out of range`);
  return n;
}
export function enumVal(v, allowed, field) {
  if (!allowed.includes(v)) fail(400, `${field} is invalid`);
  return v;
}
export function videoId(raw) {
  raw = str(raw, 'Video URL or ID', 1000);
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (!['https:', 'http:'].includes(u.protocol) || u.username || u.password) throw Error();
    let id;
    if (u.hostname === 'youtu.be') id = u.pathname.split('/')[1];
    if (['www.youtube.com','youtube.com','m.youtube.com'].includes(u.hostname)) {
      id = u.pathname === '/watch' ? u.searchParams.get('v') : /^\/(shorts|live|embed)\//.test(u.pathname) ? u.pathname.split('/')[2] : null;
    }
    if (/^[A-Za-z0-9_-]{11}$/.test(id || '')) return id;
  } catch {}
  fail(400, 'Enter a valid YouTube video or Shorts URL');
}
export function channelRef(raw) {
  raw = str(raw, 'Channel handle or ID', 300);
  if (raw.startsWith('http')) {
    try {
      const u = new URL(raw);
      if (!['https:', 'http:'].includes(u.protocol) || !['youtube.com','www.youtube.com','m.youtube.com'].includes(u.hostname) || u.username || u.password) throw Error();
      const p = u.pathname.split('/').filter(Boolean);
      raw = p[0] === 'channel' ? p[1] : p[0];
    } catch { fail(400, 'Invalid YouTube channel URL'); }
  }
  if (/^UC[A-Za-z0-9_-]{22}$/.test(raw || '')) return raw;
  if (/^@[\p{L}\p{N}_.-]{1,100}$/u.test(raw || '')) return raw.toLowerCase();
  fail(400, 'Use a YouTube @handle, /channel/ URL, or UC channel ID');
}
export const date = () => new Date().toISOString();
export const canonicalUrl = id => 'https://www.youtube.com/watch?v=' + id;
export const statuses = ['Draft','Published','Submitted','Approved','Rejected','Paid'];
export const channelsStatuses = ['Active','Paused','Archived'];
export function csvParse(text) {
  text = str(text, 'CSV contents', 2_000_000).replace(/^\uFEFF/, '');
  const firstLine = text.split(/\r?\n/,1)[0];
  const delimiter = firstLine.includes('\t') ? '\t' : ',';
  const lines = []; let row = [], cell = '', quoted = false, closed = false;
  const pushCell = () => { row.push(cell); cell = ''; closed = false; };
  const pushRow = () => { pushCell(); if (row.some(x=>x.trim())) lines.push(row); row=[]; };
  for (let i=0;i<text.length;i++) {
    const ch=text[i];
    if (quoted) {
      if(ch === '"' && text[i+1] === '"') { cell+='"'; i++; }
      else if(ch === '"') { quoted=false; closed=true; }
      else cell+=ch;
    } else if (ch === '"' && !cell && !closed) quoted=true;
    else if (ch === delimiter) pushCell();
    else if (ch === '\n') pushRow();
    else if (ch === '\r' && text[i+1] === '\n') continue;
    else if (closed) { if(ch !== ' ' && ch !== '\r') fail(400,'Malformed CSV quoted field'); }
    else cell+=ch;
  }
  if (quoted) fail(400,'Unclosed quoted CSV field');
  if (row.length || cell) pushRow();
  if (lines.length < 2) fail(400, 'The file needs a header and at least one data row');
  if (lines.length > 2001) fail(400, 'Import at most 2,000 rows at once');
  const headers = lines.shift().map(x=>x.toLowerCase().trim().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,''));
  if (new Set(headers).size !== headers.length) fail(400,'Duplicate CSV headers');
  return lines.map((r,i)=>{
    if(r.length!==headers.length) fail(400,`CSV row ${i+2} has the wrong number of columns`);
    return Object.fromEntries(headers.map((h,j)=>[h,r[j].trim()]));
  });
}
export function csvCell(v) {
  let s = String(v??'');
  if (/^[\s]*[=+\-@\t\r]/.test(s)) s="'"+s;
  return '"' + s.replaceAll('"','""') + '"';
}
