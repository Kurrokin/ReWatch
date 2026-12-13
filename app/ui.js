// All content from Watched is text or an HTTPS image, never executable markup.
export const esc = v => String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const art = url => typeof url==='string' && /^https:\/\//i.test(url) ? esc(url) : '';
export const list = x => Array.isArray(x) ? x.filter(Boolean) : [];
export const key = x => (x?.type??x?.mediaType)+':'+(x?.id??x?.tmdbId);
export const time = sec => Math.floor(sec/60)+':'+String(Math.floor(sec%60)).padStart(2,'0');
export const picture = (url,alt='',lazy=true) => art(url) ? '<img alt="'+esc(alt)+'" '+(lazy?'loading="lazy"':'')+' decoding="async" src="'+art(url)+'">' : '';
export function read(key,fallback){
  try {return JSON.parse(localStorage.getItem(key))??fallback;} catch {return fallback;}
}
export function write(key,value){
  try {localStorage.setItem(key, JSON.stringify(value));} catch {}
}
const symbols={
  play:'M6 3.7L20 12 6 20.3Z',
  search:'M17 17l5 5m-3.5-12A8.5 8.5 0 1 1 1.5 10a8.5 8.5 0 1 1 17 0Z',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 16v-5m0-4v.2',
  close:'M6 6l12 12M6 18 18 6',
  back:'M20 12H4m7-7-7 7 7 7',
  chevron:'M9 5l7 7-7 7', prev:'M15 5l-7 7 7 7', down:'M5 9l7 7 7-7',
  user:'M20 21a8 7 0 0 0-16 0m13-14a5 5 0 1 1-10 0 5 5 0 1 1 10 0Z',
  plus:'M5 12h14M12 5v14', check:'M4 12l5 5L20 6',
  edit:'M15 5l4 4M4 16l13-13q1-1 2 0l2 2q1 1 0 2L8 20l-5 1Z',
  logout:'M10 4H4v16h6M10 12h11m-5-5 5 5-5 5',
  heart:'M12 21 4 13C-2 7 6 0 12 6c6-6 14 1 8 7Z',
  star:'M12 2l3 6.6 7 .9-5 5 1.3 7-6.3-3.4-6.3 3.4L7 14.5l-5-5 7-.9Z',
  bookmark:'M5 4q0-1 1-1h12q1 0 1 1v17l-7-5-7 5Z',
  settings:'M10 2h4l.7 2.6 2 .8 2.4-1.2 2.6 3-1.4 2.3.5 2.2 2 1.5-1.2 3.7h-2.7l-1.6 1.7-.1 2.5-3.6 1.1-1.6-2-2.3-.1L8 22l-3.5-1.6.3-2.6-1.4-1.9-2.5-.3-.6-3.8 2.2-1.2.8-2.3-1-2.2 3.1-2.4 2.2 1.4 2-.7ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Z',
  reload:'M3 12a9 9 0 1 0 2-5l-2 2M3 3v6h6',
  tv:'M3 5h18v13H3ZM9 21h6',
  filter:'M3 7h9m4 0h5M3 17h4m4 0h10M12 4v6M8 14v6',
  restart:'M4 5v14M20 5 9 12l11 7Z'
};
export const icon = name=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="'+(name==='play'?'currentColor':'none')+'" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="'+(symbols[name]||'')+'"/></svg>';
export function btn(text,svg='',style='',attrs='') {
  return '<button type="button" class="btn '+style+'" '+attrs+'>'+(svg?icon(svg):'')+esc(text)+'</button>';
}
export function control(label,svg,attrs='') {
  return btn('',svg,'round','aria-label="'+esc(label)+'" '+attrs);
}
export function status(root,msg,cta='Try again',fn,description='') {
  root.innerHTML='<section class="empty"><h1>'+esc(msg)+'</h1><p>'+esc(description)+'</p>'+btn(cta,cta==='Sign in'?'user':'reload','primary','data-initial')+'</section>';
  root.querySelector('button').onclick=fn;
}
export function dotMeta(strs) {
  return list(strs).map(s=>'<span>'+esc(s)+'</span>').join('');
}
export function loading(root){
  root.innerHTML='<div class="splash"><div class="spinner" aria-label="Loading" role="status"></div></div>';
}
export function tile(item, index, rank=false, progress=null) {
  const title=esc(item.title), img=progress ? item.backdrop || item.poster : item.poster || item.backdrop;
  const text=progress ? ((progress.episode ? 'S'+progress.season+' E'+progress.episode+'  ·  ' : '')+
    (progress.upNext ? 'Up next' : progress.durationSec ? Math.ceil(Math.max(0,progress.durationSec-progress.positionSec)/60)+' min left' : 'Resume')) : '';
  const pct=progress? Math.min(100,Math.max(0,100*progress.positionSec/(progress.durationSec||1))) : 0;
  return '<button class="tile'+(rank?' ranked':'')+(progress?' wide':'')+'" data-card="'+index+'" aria-label="'+title+'">'+
    (rank ? '<strong>'+(index+1)+'</strong>':'')+
    '<span class="cover"><span class="fallback">'+title+'</span>'+picture(img)+
    (progress?'<i class="progress"><b style="width:'+pct+'%"></b></i>':'')+
    '</span><span class="caption">'+title+'</span>'+(progress?'<span class="sub">'+esc(text)+'</span>':'')+'</button>';
}
export function shelf({title,items,kind,progress},select) {
  const el=document.createElement('section');
  el.className='shelf';
  el.innerHTML='<h2>'+esc(title)+'</h2><div class="rail" data-row>'+
    items.map((item,i)=>tile(item,i,kind==='top10',progress?.[i])).join('')+'</div>';
  el.onclick=e=>{
    const target=e.target.closest('[data-card]');
    if(target) select(items[+target.dataset.card]);
  };
  return el;
}
