import {esc,icon,key,list,picture,art,btn,control,status,tile,shelf,dotMeta,loading,time} from './ui.js';

import {seriesTitle,seasonPage} from './episodes.js';
export function loadCatalog({state,api,cached}){
  const {name,provider}=state;
  return cached(name+(provider?.id||''),()=>provider?api.provider(provider.id):name==='home'?api.home():api.browse(name));
}
export async function loadDetail({item,season,page},api){
  const info=await seriesTitle(item,api,season);
  const seasons=list(info.seasons);
  if(item.type!=='tv'||!seasons.length)return {info};
  const n=seasons.some(s=>s.number===season)?season:(seasons.find(s=>s.number>0)||seasons[0]).number;
  const p=n===season ? page||1 : 1;
  const episodes=await seasonPage(api,item.id,n,p,info.guide);
  if(episodes.pages>0 && p>episodes.pages)
    return {info,season:n,page:episodes.pages,episodes:await seasonPage(api,item.id,n,episodes.pages,info.guide)};
  return {info,season:n,page:p,episodes};
}
const resume=(item,ctx)=>ctx.progress().find(x=>key(x.title)===key(item));
const actionText=entry=>entry?.positionSec && !entry.upNext ? 'Resume' : entry?.upNext ? 'Play next' : 'Play';
const feature=(item,details=null)=>'<div class="backdrop">'+picture(item.backdrop||item.poster,'',false)+'</div>'+
  '<div class="featureText"><h1 class="wordmark '+(art(item.logo)?'hasLogo':'')+'">'+
  '<span>'+esc(item.title)+'</span>'+picture(item.logo,item.title,false)+'</h1><div class="meta">'+
  dotMeta([...list(item.meta),details?.extent,details?.rating])+'</div>'+
  '<p class="synopsis">'+esc(item.overview?.trim())+'</p></div>';

function options(item,ctx,info,season,episode,episodeTitle,startAt) {
  const params={item,season,episode,episodeTitle,startAt};
  if(item.type==='tv') {
    params.next=async(automatic=false)=>{
      // Playback can outlive an app visit or a release boundary.
      const title=await seriesTitle(item,ctx.api,season).catch(error=>{if(info)return info;throw error;});
      // The site can list upcoming episodes. Let the viewer explicitly try
      // one, but don't autoplay a listing ahead of the TV release count.
      const listed=title.guide?.season===season && title.guide.entries.get(episode+1);
      if(!automatic && listed)return options(item,ctx,title,season,listed.number,listed.title,0);
      const seasons=list(title.seasons).filter(s=>s.number>0 && s.count!==0);
      const current=seasons.find(s=>s.number===season);
      if(!current || episode>=current.count){
        const next=seasons.find(s=>s.number>season);
        if(!next)return null;
        return options(item,ctx,title,next.number,1,'',0);
      }
      const nextNumber=episode+1;
      return options(item,ctx,title,season,nextNumber,'',0);
    };
  }
  return params;
}
function start(item,ctx,info,restart=false){
  const entry=resume(item,ctx), series=item.type==='tv';
  const season=series?entry?.season||info?.seasons?.find(x=>x.number>0)?.number||1:undefined;
  ctx.play(options(item,ctx,info,season,series?entry?.episode||1:undefined,entry?.episodeTitle,
    restart?0:entry?.upNext?0:entry?.positionSec));
}
function continueShelf(ctx) {
  const entries=ctx.progress();
  return entries.length ? shelf({title:'Continue Watching',items:entries.map(i=>i.title),progress:entries},ctx.select) : null;
}
function providers(ctx,pills) {
  const el=document.createElement('section');
  el.className='shelf providers';
  el.innerHTML='<h2>Browse by service</h2><div data-row class="rail">'+pills.map((p,i)=>'<button data-provider="'+i+'">'+esc(p.label)+'</button>').join('')+'</div>';
  el.onclick=e=>{
    const action=e.target.closest('[data-provider]');
    if(action) ctx.go('provider',{provider:pills[+action.dataset.provider],tab:ctx.state.name});
  };
  return el;
}
export async function catalog(ctx){
  const {root,state,api,select,remote,cached,savedButton,go}=ctx;
  const {name,provider}=state;
  const page=await loadCatalog(ctx);
  if(!root.isConnected)return;
  const rails=list(page.rails).filter(r=>r.items?.length);
  const heroes=list(page.hero).length?list(page.hero):[page.spotlight||rails[0]?.items?.[0]].filter(Boolean);
  if(!heroes.length) return status(root,'Nothing here yet','Home',()=>go('home'));
  const count=heroes.length;
  state.index=state.index??0;
  root.innerHTML='<section class="hero"><div class="feature"></div><div class="heroBar" data-row>'+
    btn('Play','play','primary','data-initial data-play')+btn('More Info','info','','data-info')+
    control('Add to My List','plus','data-add')+
    (count>1?'<div class="carousel">'+control('Previous title','prev','data-prev')+
    '<span class="dots"></span>'+control('Next title','chevron','data-next')+'</div>':'')+
    '</div></section><div class="shelves"><div class="continuing"></div></div>';
  const $=s=>root.querySelector(s);
  function change(to){
    state.index=(to+count)%count;
    const item=heroes[state.index];
    $('.feature').innerHTML=feature(item);
    $('[data-play]').innerHTML=icon('play')+actionText(resume(item,ctx));
    $('[data-play]').onclick=()=>start(item,ctx);
    $('[data-info]').onclick=()=>select(item);
    savedButton(item,$('[data-add]'));
    if(count>1) $('.dots').innerHTML=heroes.map((_,i)=>'<i '+(i===state.index?'class="now"':'')+'></i>').join('');
  }
  change(state.index);
  if(count>1){
    $('[data-prev]').onclick=()=>change(state.index-1);
    $('[data-next]').onclick=()=>change(state.index+1);
  }
  const rows=$('.shelves');
  const refresh=()=>{
    const node=continueShelf(ctx);
    $('.continuing').replaceChildren(...(node&&name==='home'?[node]:[]));
    change(state.index);
  };
  if(name==='home'&&ctx.progress().length) refresh();
  root.refreshProgress=refresh;
  const pills=list(page.pills);
  rails.forEach((rail,i)=>{
    rows.append(shelf(rail,select));
    if(i===0 && pills.length) rows.append(providers(ctx,pills));
  });
  if(page.spotlight?.id){
    const item=page.spotlight;
    const spot=document.createElement('button');
    spot.className='spotlight';
    spot.innerHTML=picture(item.backdrop)+'<span>Spotlight</span><strong>'+esc(item.title)+'</strong>';
    spot.onclick=()=>select(item); rows.append(spot);
  }
  if(name==='home' && ctx.saved().length) rows.append(shelf({title:'My List',items:ctx.saved()},select));
  if(name==='home' && ctx.progress().length){
    const seeds=ctx.progress().slice(0,4).map(e=>e.title);
    api.because(seeds).then(result=>{
      if(!root.isConnected)return;
      for(const r of list(result.rails)){
        const seed=seeds.find(x=>key(x)===r.seed);
        if(seed&&r.items?.length) rows.append(shelf({title:'Because you watched '+seed.title,items:r.items},select));
      }
    }).catch(()=>{});
  }
  root.handleKey=k=>{
    if(k==='MediaPlay'||k==='MediaPlayPause'){
      const active=document.activeElement;
      if(active.matches('[data-card]')) active.click(); else start(heroes[state.index],ctx);
      return true;
    }
    if(k==='ArrowUp'&&document.activeElement.closest('.heroBar')){
      remote.focus('#top [aria-current], #top [data-nav="home"]:only-child');return true;
    }
    if(k==='ArrowDown'&&document.activeElement.closest('.heroBar')){
      remote.focus(rows.querySelector('button'));return true;
    }
    return false;
  };
}
export async function details(ctx){
  const {root,state,select,remote,back,play,openMenu,forget,notice}=ctx;
  const info=ctx.snapshot?.info || await seriesTitle(state.item,ctx.api,state.season??resume(state.item,ctx)?.season);
  if(!root.isConnected)return;
  const item=info.title||state.item;
  const seasons=list(info.seasons);
  let entry=resume(item,ctx);
  state.season=ctx.snapshot?.season??state.season??entry?.season??seasons.find(s=>s.number>0)?.number??seasons[0]?.number??1;
  state.page=ctx.snapshot?.page||state.page||1;
  if(seasons.length && !seasons.some(s=>s.number===state.season)){
    state.season=(seasons.find(s=>s.number>0)||seasons[0]).number;
    state.page=1;
  }
  const $=s=>root.querySelector(s);
  root.innerHTML='<section class="hero detailHero"><div class="feature">'+feature(item,info)+'</div>'+
    '<div class="heroBar" data-row>'+control('Back','back','data-return')+btn('Play','play','primary','data-play data-initial')+
    btn('My List','plus','','data-add')+btn('Details','info','','data-about')+
    btn('Start over','restart','','data-restart')+control('Remove from Continue Watching','close','data-forget')+'</div></section>'+
    '<div class="shelves"><section class="episodes"></section><div class="related"></div></div>';
  $('[data-return]').onclick=back;
  ctx.savedButton(item,$('[data-add]'));
  $('[data-play]').onclick=()=>start(item,ctx,info);
  $('[data-restart]').onclick=()=>start(item,ctx,info,true);
  $('[data-forget]').onclick=()=>openMenu('Remove from Continue Watching?',[
    {value:'no',label:'Cancel'},{value:'yes',label:'Remove'}],'no',v=>{if(v==='yes')forget(item).catch(e=>notice(e.message));});
  $('[data-about]').onclick=()=>{
    const modal=document.createElement('div');
    modal.className='scrim';
    modal.dataset.modal='';
    modal.innerHTML='<div class="menu about" role="dialog" aria-label="Title details"><div class="menuHead"><h2>'+esc(item.title)+'</h2>'+
      control('Close','close')+'</div><div data-scroll class="aboutText" tabindex="0"><p>'+esc(item.overview)+'</p>'+
      list(info.credits).map(s=>'<p>'+esc(s)+'</p>').join('')+'</div></div>';
    modal.dismiss=()=>{modal.remove();remote.focus($('[data-about]'));};
    document.getElementById('dialogs').append(modal);
    modal.querySelector('button').onclick=modal.dismiss;
    modal.onclick=e=>{if(e.target===modal)modal.dismiss();};
    remote.focus(modal.querySelector('button'));
  };
  root.refreshProgress=()=>{
    entry=resume(item,ctx);
    const label=actionText(entry)+(item.type==='tv'?'  S'+(entry?.season||seasons.find(s=>s.number>0)?.number||1)+' E'+(entry?.episode||1):'');
    $('[data-play]').innerHTML=icon('play')+esc(label);
    $('[data-restart]').hidden=!entry?.positionSec;
    $('[data-forget]').hidden=!entry;
  };
  root.refreshProgress();
  if(info.similar?.length) $('.related').append(shelf({title:'More like this',items:info.similar},select));
  const target=$('.episodes');
  let token=0;
  async function episodes(focus,prepared){
    const rev=++token;
    target.innerHTML='<div class="epHead"><h2>Episodes</h2>'+btn('Season '+state.season,'down','small','data-season')+
      '<span class="epPage"></span></div><div class="episodeList"><div class="spinner"></div></div>';
    $('[data-season]').onclick=()=>openMenu('Choose a season',seasons.map(s=>({value:s.number,label:(s.number?'Season '+s.number:'Specials')+((s.listed??s.count)?'  ·  '+(s.listed??s.count)+' episodes':'')})),
      state.season,n=>{state.season=n;state.page=1;episodes(true);});
    if(focus)remote.focus($('[data-season]'));
    try{
      const result=prepared || await seasonPage(ctx.api,item.id,state.season,state.page,focus?null:info.guide);
      if(!root.isConnected || rev!==token)return;
      const episodesList=list(result.episodes);
      const selected=seasons.find(s=>s.number===state.season);
      if(selected)selected.listed=result.total;
      root.dataset.guide=result.partial?'partial':'checked';
      if(result.pages>1){
        $('.epPage').innerHTML=btn('Page '+state.page+' of '+result.pages,'down','small');
        $('.epPage button').onclick=()=>openMenu('Episode pages',Array.from({length:result.pages},(_,i)=>({label:'Page '+(i+1),value:i+1})),state.page,n=>{state.page=n;episodes(true);});
      }
      $('.episodeList').innerHTML=episodesList.map((ep,i)=>'<button class="episode" data-episode="'+i+'"><div class="still">'+picture(ep.still||item.backdrop)+icon('play')+
        '</div><div><h3>'+esc(ep.number)+'. '+esc(ep.title)+'</h3><p>'+(ep.guideOnly?'Web listing · Availability unconfirmed. ':'')+esc(ep.overview)+'</p></div>'+
        '<span>'+esc(ep.runtime?ep.runtime+' min':'')+'</span></button>').join('')||'<p>No episodes available for this season.</p>';
      $('.episodeList').onclick=e=>{
        const el=e.target.closest('[data-episode]');if(!el)return;
        const ep=episodesList[+el.dataset.episode];
        const resumeHere=entry?.season===state.season && entry?.episode===ep.number && !entry?.upNext;
        play(options(item,ctx,info,state.season,ep.number,ep.title,resumeHere?entry.positionSec:0));
      };
    }catch{
      if(!root.isConnected || rev!==token)return;
      $('.episodeList').innerHTML=btn('Retry episodes','reload');
      $('.episodeList button').onclick=()=>episodes(true);
    }
  }
  if(item.type==='tv' && seasons.length) await episodes(false,ctx.snapshot?.episodes);
  root.handleKey=k=>{
    if(k==='MediaPlay'){start(item,ctx,info);return true;}
    if(k==='ArrowUp'&&document.activeElement.closest('.heroBar')){remote.focus('#top [aria-current]');return true;}
    return false;
  };
}
export function library(ctx){
  const {root,select,go}=ctx, items=ctx.saved();
  if(!items.length) return status(root,'My List is empty','Browse titles',()=>go('home'),'Select + on a title to save it here.');
  root.innerHTML='<div class="pad"><h1>My List</h1><div class="grid">'+items.map((item,i)=>tile(item,i)).join('')+'</div></div>';
  root.querySelector('[data-card]').setAttribute('data-initial','');
  root.onclick=e=>{const el=e.target.closest('[data-card]');if(el)select(items[+el.dataset.card]);};
}
const genres='Action Adventure Animation Comedy Crime Documentary Drama Family Fantasy History Horror Music Mystery Romance Sci-Fi Thriller War Western'.split(' ');
const services=[['8','Netflix'],['9','Prime Video'],['337','Disney+'],['1899','HBO Max'],['15','Hulu'],['350','Apple TV+'],['2303','Paramount+'],['386','Peacock'],['43','Starz'],['526','AMC+'],['520','Discovery+'],['283','Crunchyroll']];
export async function search(ctx){
  const {root,api,state,remote,select,openMenu}=ctx;
  const filters=state.filters??={};
  const opts=[
    ['type','All titles',[['movies','Movies'],['shows','Shows'],['anime','Anime']]],
    ['genre','All genres',genres.map(n=>[n,n])],
    ['year','All years',Array.from({length:80},(_,i)=>[String(new Date().getFullYear()-i),String(new Date().getFullYear()-i)])],
    ['provider','All services',services],
    ['sort','Popular',[['rating','Top rated'],['newest','Newest'],['oldest','Oldest']]]
  ];
  root.innerHTML='<div class="pad"><form role="search">'+icon('search')+'<input type="search" autocomplete="off" aria-label="Search Watched" placeholder="Search movies and shows" enterkeyhint="search" value="'+esc(state.q)+'" data-initial>'+
    control('Clear search','close','data-clear')+btn('Search','','primary','data-submit')+'</form><div class="filters" data-row>'+
    opts.map(([k])=>btn('','down','small','data-filter="'+k+'"')).join('')+'</div><div class="results"></div></div>';
  const input=root.querySelector('input'), results=root.querySelector('.results');
  let revision=0,timer,items=[];
  const run=async(move=false)=>{
    clearTimeout(timer);
    const seq=++revision;
    state.q=input.value.trim();
    const blank=!state.q && !Object.values(filters).some(Boolean);
    if(!blank && state.q.length===1 && !Object.values(filters).some(Boolean)){
      results.innerHTML='<p>Enter at least two characters.</p>';return;
    }
    try{
      const data=blank?await ctx.cached('home',()=>api.home()):await api.search(state.q,filters);
      if(!root.isConnected || revision!==seq)return;
      items=blank?list(data.rails?.[0]?.items):list(data.items);
      results.innerHTML='<h2>'+(blank?esc(data.rails?.[0]?.title||'Trending now'):items.length?'Results':'No results')+'</h2>'+
        (items.length?'<div class="grid">'+items.map((x,i)=>tile(x,i)).join('')+'</div>':'<p>Try another title or change your filters.</p>');
      if(move) remote.focus(results.querySelector('button')||root.querySelector('[data-submit]'));
    }catch(err){
      if(!root.isConnected||revision!==seq)return;
      root.dataset.refreshFailed='true';
      results.innerHTML='<p>'+esc(err.message)+'</p>'+btn('Retry','reload','primary');
      results.querySelector('button').onclick=()=>run(true);
    }
  };
  results.onclick=e=>{const el=e.target.closest('[data-card]');if(el)select(items[+el.dataset.card]);};
  input.oninput=()=>{state.q=input.value;revision++;clearTimeout(timer);timer=setTimeout(()=>run(),370);};
  const submit=e=>{e.preventDefault();remote.focus(root.querySelector('[data-submit]'));run(true);};
  root.querySelector('form').onsubmit=submit;
  root.querySelector('[data-submit]').onclick=submit;
  root.querySelector('[data-clear]').onclick=()=>{input.value='';remote.focus(input);run();};
  root.querySelectorAll('[data-filter]').forEach((el,i)=>{
    const [k,title,choices]=opts[i];
    const label=()=>{el.innerHTML=esc(choices.find(([v])=>filters[k]===v)?.[1]||title)+icon('down');el.classList.toggle('chosen',!!filters[k]);};
    label();
    el.onclick=()=>openMenu(title,[['',title],...choices].map(([value,label])=>({value,label})),filters[k]||'',v=>{filters[k]=v;label();run();});
  });
  root.addEventListener('leave',()=>{clearTimeout(timer);revision++;});
  if(!state.scroll) remote.focus(input);
  await run();
}
