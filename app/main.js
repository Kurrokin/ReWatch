import {WatchedAPI} from './api.js';
import {transport} from './transport.js';
import {Remote} from './remote.js';
import {Player} from './player.js';
import {showAccount,startupMenu} from './account.js';
import {showLive} from './live.js';
import {esc,icon,list,btn,control,art,read,write,key,loading,status,picture} from './ui.js';
import {catalog,details,search,library,loadCatalog,loadDetail} from './views.js';
import {shelves,watchForeground} from './freshness.js';

const api=new WatchedAPI(transport);
const topbar=document.getElementById('top'), view=document.getElementById('view'), dialogs=document.getElementById('dialogs');
const toast=document.getElementById('notice');
let toastTimer, screen, route, profile, playbackFocus, systemStatus, selectionPending=false;
let saved=[], progress=[], profileEpoch=0;
const stack=[], prefs={audio:'en',subtitleSize:28,...read('watched.prefs',{})}, cache=shelves();
const cached=cache.read;
let refreshing=null, deferredScreen=null, syncRevision=0, statusRevision=0;
const tabs={search:'Search',home:'Home',shows:'Shows',movies:'Movies',anime:'Anime',live:'Live TV',library:'My List'};
const player=new Player({api,onNotice:notice,onClose:(item)=>{
  if(playbackFocus?.isConnected) remote.focus(playbackFocus); else remote.refresh();
  if(item?.id) screen?.refreshProgress?.();
  resumeDeferred();
}});
const remote=new Remote({
  onKey(k,event) {
    if(player.active) return player.onKey(k,event);
    if(dialogs.childElementCount) return false;
    if(k==='ColorF0Red') {openAccount();return true;}
    if(k==='ColorF1Green') {go('search');return true;}
    if(k==='ColorF2Yellow') {go('library');return true;}
    if(k==='ColorF3Blue') {go('settings');return true;}
    if(k==='ArrowUp' && document.activeElement.closest?.('#top,.heroBar')){
      if(screen.querySelector('.hero'))screen.scrollTop=0;
      if(document.activeElement.closest('#top'))return true;
    }
    if(k==='ArrowDown' && document.activeElement.closest?.('#top')){
      const initial=screen.querySelector('[data-initial]')||screen.querySelector('button,input');
      if(initial) remote.focus(initial);
      return true;
    }
    return screen?.handleKey?.(k,event)===true;
  },
  onWheel:(delta,event)=>player.active && player.onWheel(delta,event),
  onBack:back
});
function notice(text) {
  clearTimeout(toastTimer);
  toast.textContent=text;
  toast.hidden=false;
  toastTimer=setTimeout(()=>toast.hidden=true,3400);
}
function openMenu(title,options,current,select) {
  const before=document.activeElement;
  const modal=document.createElement('div');
  modal.className='scrim';
  modal.dataset.modal='';
  modal.innerHTML='<section class="menu" role="dialog" aria-modal="true" aria-label="'+esc(title)+'">'+
    '<div class="menuHead"><h2>'+esc(title)+'</h2>'+control('Close','close','data-dismiss')+'</div>'+
    '<div class="options" data-scroll>'+options.map((o,i)=>'<button class="option" data-opt="'+i+'" '+(o.value===current?'aria-selected="true"':'')+'>'+
    (o.icon?icon(o.icon):'')+'<span>'+esc(o.label)+'</span>'+(o.value===current?icon('check'):'')+'</button>').join('')+'</div></section>';
  dialogs.append(modal);
  modal.dismiss=()=>{modal.remove();remote.focus(before);};
  modal.onclick=e=>{
    const choice=e.target.closest('[data-opt]');
    if(choice){modal.dismiss();select(options[+choice.dataset.opt].value);}
    else if(e.target===modal||e.target.closest('[data-dismiss]')) modal.dismiss();
  };
  remote.focus(modal.querySelector('[aria-selected=true]')||modal.querySelector('[data-opt]'));
}
function openAccount(){
  const items=api.signedIn ? [['profiles','Switch profiles','user'],['startup','Startup profile','user'],['manage','Manage profiles','edit']] :
    [['pair','Sign in','user']];
  items.push(['settings','Settings','settings'],['help','Remote controls','info']);
  if(api.signedIn) items.push(['signout','Sign out','logout']);
  openMenu(profile?.name || 'Watched',items.map(([value,label,icon])=>({value,label,icon})),null,
    mode=>mode==='startup'?startupMenu({api,openMenu,notice}):['help','settings'].includes(mode)?go(mode):go('account',{mode}));
}
function nav(){
  const tab=route.tab||route.name;
  topbar.innerHTML='<nav>'+Object.entries(tabs).map(([id,label])=>'<button data-nav="'+id+'" aria-label="'+label+'" '+
    (tab===id?'aria-current="page"':'')+'>'+(id==='search'?icon('search'):((id==='live'?'<i class="live-dot"></i>':'')+label))+'</button>').join('')+'</nav>'+
    '<button id="refresh" aria-label="Refresh">'+icon('reload')+'<span>Refresh</span></button>'+
    '<button id="account" aria-label="Profile and settings"><span class="avatar">'+(art(profile?.picture)?picture(profile.picture):icon('user'))+
    '</span><span>'+esc(profile?.name||(api.signedIn?'Profile':'Sign in'))+'</span>'+icon('down')+'</button>';
  const avatar=topbar.querySelector('.avatar');
  if(profile?.color && /^#[a-f0-9]{6}$/i.test(profile.color)) avatar.style.background=profile.color;
  topbar.querySelector('#account').onclick=openAccount;
  topbar.querySelector('#refresh').onclick=()=>refreshContent(true);
  refreshIndicator();
  topbar.querySelectorAll('[data-nav]').forEach(el=>el.onclick=()=>go(el.dataset.nav));
}
function remember(){
  if(!screen || !route) return;
  const active=document.activeElement;
  route.focusIndex=[...screen.querySelectorAll('button,input')].indexOf(active);
  route.scroll=[screen.scrollTop,...[...screen.querySelectorAll('[data-row]')].map(row=>row.scrollLeft)];
}
function go(name,data={},replace=false){
  if(!replace) remember();
  if(name==='home') stack.length=0;
  else if(!replace && route && (name!==route.name || ['detail','provider'].includes(name))){
    if(name in tabs && route.name in tabs) {
      if(route.name==='home') stack.splice(0,stack.length,route);
      else if(stack[0]?.name==='home') stack.splice(1);
      else stack.length=0;
    } else stack.push(route);
    if(stack.length>16) stack.shift();
  }
  render({name,...data});
}
function back(){
  if(player.active) return player.back();
  if(dialogs.lastElementChild) return dialogs.lastElementChild.dismiss?.();
  if(screen.accountBack?.() || screen.onBack?.()) return;
  if(stack.length) return render(stack.pop());
  if(route.name!=='home') return go('home');
  if(screen.scrollTop>10){screen.scrollTop=0;remote.focus('[data-initial]');return;}
  if(window.webOS?.platformBack) window.webOS.platformBack();
  else window.close();
}
function signed(profileObject){
  profile=profileObject;
  api.profileId=profile?.id;
  cache.clear();saved=[];progress=[];profileEpoch++;
  go('home');
}
async function sync(){
  const generation=profileEpoch,revision=++syncRevision;
  if(!api.signedIn){
    saved=read('watched.guest.saved',[]);progress=read('watched.guest.progress',[]);
    return;
  }
  const [l,p]=await Promise.allSettled([api.library(),api.continueWatching()]);
  if(generation!==profileEpoch||revision!==syncRevision) return;
  if(l.status==='fulfilled') saved=list(l.value?.items).map(i=>i.title).filter(x=>x?.id);
  if(p.status==='fulfilled') progress=list(p.value?.items).filter(x=>x.title?.id && (!x.completed || x.upNext));
  if(l.reason?.code==='profile_gone' || p.reason?.code==='profile_gone'){
    notice('Choose a profile to continue.');go('account',{mode:'profiles'},true);
  } else if(!api.signedIn){notice('Please sign in again.');signed(null);}
  else if(l.status==='rejected' || p.status==='rejected') {
    notice('Some of your saved titles could not be loaded.');
    return false;
  }
}
const has=item=>saved.some(x=>key(x)===key(item));
async function toggle(item,el){
  if(selectionPending) return;
  selectionPending=true;
  const add=!has(item), generation=profileEpoch;
  try{
    if(api.signedIn) await api.saveLibrary({...item,inList:add});
    if(generation!==profileEpoch)return;
    saved=add?[item,...saved]:saved.filter(x=>key(x)!==key(item));
    if(!api.signedIn) write('watched.guest.saved',saved);
    if(el?.isConnected) savedButton(item,el);
    notice((add?'Added to My List':'Removed from My List')+(api.signedIn?'':' on this TV'));
  } catch(e){notice(e.message);}
  finally{selectionPending=false;}
}
function savedButton(item,el){
  const added=has(item);
  el.innerHTML=icon(added?'check':'plus')+(el.classList.contains('round')?'':'My List');
  el.setAttribute('aria-label',added?'Remove from My List':'Add to My List');
  el.setAttribute('aria-pressed',added);
  el.onclick=()=>toggle(item,el);
}
async function forget(item){
  if(api.signedIn) await api.removeProgress(item);
  progress=progress.filter(x=>key(x.title)!==key(item));
  if(!api.signedIn) write('watched.guest.progress',progress);
  notice('Removed from Continue Watching');
  render(route);
}
function playbackOptions(options){
  const {item,next,episodeTitle}=options;
  return {...prefs,...options,
    onSizeChange(size){prefs.subtitleSize=size;write('watched.prefs',prefs);},
    onQualityViewChange(showAll){prefs.showAllStreams=showAll;write('watched.prefs',prefs);},
    next:next?async()=>{const input=await next();return input?playbackOptions(input):null;}:null,
    onProgress(update){
      const current={...update,title:item,episodeTitle,updatedAt:Date.now()};
      progress=progress.filter(p=>key(p.title)!==key(item));
      if(!update.completed) progress.unshift(current);
      if(!api.signedIn) write('watched.guest.progress',progress.slice(0,40));
    }
  };
}
function play(options){
  if(systemStatus?.maintenanceMode || (options.live?systemStatus?.liveMaintenanceMode:systemStatus?.vodMaintenanceMode)){
    return notice((options.live?systemStatus.liveMessage:systemStatus.vodMessage)||'Playback is temporarily unavailable.');
  }
  playbackFocus=document.activeElement;
  player.open(playbackOptions(options));
}
function refreshIndicator(){
  const el=topbar.querySelector('#refresh');
  if (!el)return;
  el.setAttribute('aria-busy',String(!!refreshing));
  el.querySelector('span').textContent=refreshing?'Refreshing…':'Refresh';
}
function checkStatus(){
  const revision=++statusRevision;
  api.status().then(data=>{
    if(revision!==statusRevision)return;
    systemStatus=data;
    if(data?.maintenanceMode)notice(data.message||'Watched is under maintenance.');
  }).catch(()=>{});
}
function resumeDeferred(){
  if(!deferredScreen||player.active||dialogs.childElementCount||document.hidden)return;
  const needed=deferredScreen===screen;
  deferredScreen=null;
  if(needed)refreshContent();
}
new MutationObserver(resumeDeferred).observe(dialogs,{childList:true});
async function refreshContent(manual=false){
  if(manual&&refreshing)return;
  const current=screen, state=route, request={};
  const unchanged=()=>refreshing===request && current===screen;
  const selectedSeason=state.season, page=state.page;
  refreshing=request;deferredScreen=null;
  cache.clear();checkStatus();refreshIndicator();
  // Refresh Home even when webOS restores a deep page or an active video.
  const home=cached('home',()=>api.home()).then(()=>true,()=>false);
  const busy=()=>player.active||dialogs.childElementCount||document.hidden;
  try {
    if(busy()){deferredScreen=current;return;}
    // Never replace a linking code, unsaved name or settings dialog.
    const passive=['account','settings','help'].includes(state.name);
    const ctx={state,api,cached};
    let snapshot;
    if(state.name==='detail')snapshot=await loadDetail(state,api);
    else if(['shows','anime','movies','provider'].includes(state.name))await loadCatalog(ctx);
    const homeOK=await home;
    if(!unchanged()||selectedSeason!==state.season||page!==state.page)return;
    if(busy()){deferredScreen=current;return;}
    if(!homeOK && (state.name==='home'||passive))throw Error('Home unavailable');
    if(snapshot?.episodes?.partial && current.dataset.guide==='checked'){
      notice('Couldn’t check the web episode list. Kept your previous list.');
      return;
    }
    if(!passive){
      remember();
      const navFocus=topbar.contains(document.activeElement) ? document.activeElement : null;
      const selector=navFocus?.id?'#'+navFocus.id:navFocus?.dataset.nav?'[data-nav="'+navFocus.dataset.nav+'"]':null;
      const completed=await render(state,snapshot);
      if(refreshing!==request||route!==state||!completed)return;
      if(selector && !busy())remote.focus(selector);
    }
    if(manual){
      const result=snapshot?.episodes;
      if(result?.partial)notice('Checked TV listings only. Web episode list unavailable.');
      else if(!homeOK)notice('Page updated. Home could not be refreshed.');
      else if(result)notice('Season '+snapshot.season+' checked · '+(result.total??result.episodes.length)+' episodes listed');
      else notice(passive?'Checked Home listings':'Checked for updates');
    }
  } catch {
    if(unchanged())notice('Couldn’t refresh. Check your connection and try again.');
  } finally {
    if(refreshing===request){refreshing=null;refreshIndicator();}
  }
}
async function render(next,snapshot){
  route=next;
  screen?.dispatchEvent(new Event('leave'));
  dialogs.replaceChildren();
  const root=document.createElement('div');
  screen=root;
  root.className='page '+next.name;
  root.dataset.scroll='';
  view.replaceChildren(root);nav();loading(root);
  const heroView=['home','shows','anime','movies','detail','provider'].includes(next.name);
  topbar.classList.toggle('overlay',heroView);
  root.onscroll=()=>topbar.classList.toggle('solid',root.scrollTop>32);
  topbar.classList.remove('solid');
  let success=true;
  const ctx={api,root,remote,notice,state:next,openMenu,icon,go,back,play,cached,savedButton,forget,snapshot,
    saved:()=>saved,progress:()=>progress,onChange:signed,goHome:()=>go('home'),
    select:item=>go('detail',{item,tab:next.tab||next.name})};
  try {
    if(next.name==='account') await showAccount(ctx);
    else if(next.name==='settings') settings(root);
    else if(next.name==='help') help(root);
    else if(next.name==='search') await search(ctx);
    else if(next.name==='live'){
      if(!api.signedIn) status(root,'Sign in to watch Live TV','Sign in',()=>go('account',{mode:'pair'}),'Link your TV to see the guide, sports and your favorite channels.');
      else await showLive(ctx);
    }
    else if(next.name==='detail') await details(ctx);
    else {
      if(next.name==='home'||next.name==='library') success=await sync()!==false;
      if(!root.isConnected) return;
      if(next.name==='library') library(ctx);
      else await catalog(ctx);
    }
  }catch(err){
    success=false;
    if(!root.isConnected) return;
    const expired=err.status===401 && !api.signedIn;
    status(root,expired?'Sign in to continue':'Couldn’t load this page',expired?'Sign in':'Try again',
      ()=>expired?go('account',{mode:'pair'},true):render(next),err.message||'Check your connection and try again.');
  }
  if(!root.isConnected || player.active || dialogs.childElementCount) return;
  const restore=next.scroll;
  if(restore){
    root.scrollTop=restore[0];
    root.querySelectorAll('[data-row]').forEach((el,i)=>el.scrollLeft=restore[i+1]||0);
  }
  const initial=root.querySelectorAll('button,input')[next.focusIndex] || root.querySelector('[data-initial]') || root.querySelector('button,input');
  if(initial && !topbar.contains(document.activeElement)) remote.focus(initial);
  else if(!initial) remote.refresh();
  return success && !root.dataset.refreshFailed;
}
const languages=[['en','English'],['ro','Romanian'],['es','Spanish'],['fr','French'],['de','German'],['it','Italian'],['pt','Portuguese'],['nl','Dutch'],['ja','Japanese'],['ko','Korean'],['zh','Chinese'],['ar','Arabic'],['hi','Hindi'],['tr','Turkish'],['pl','Polish'],['uk','Ukrainian'],['ru','Russian']];
function settings(root){
  const groups=[
    ['audio','Audio language',[...languages,['','Original']]],
    ['captions','Subtitle language',[[false,'Off'],[true,'First available'],...languages]],
    ['subtitleSize','Subtitle size',[[28,'Smallest'],[36,'Small'],[46,'Medium'],[56,'Large'],[66,'Largest']]],
    ['quality','Video quality',[['auto','Auto'],[2160,'4K'],[1080,'1080p'],[720,'720p'],[480,'480p']]],
    ['showAllStreams','Quality list',[[false,'Group by resolution'],[true,'Show all streams']]],
    ['fit','Screen fit',[['contain','Fit'],['cover','Zoom'],['fill','Stretch']]],
    ['seekStep','Seek interval',[[10,'10 seconds'],[15,'15 seconds'],[30,'30 seconds'],[60,'1 minute']]],
    ['autoplay','Play next episode',[[true,'On'],[false,'Off']]]
  ];
  root.innerHTML='<section class="settingsPanel"><div><h1>Settings</h1><p>Watched 26  ·  1.0.36</p>'+
    btn('Remote controls','info','','data-help')+(api.signedIn?'<div class="startup">'+btn('Startup profile','user','','data-startup')+'</div>':'')+'</div><div class="settingRows">'+groups.map(([id,title,options],i)=>
      '<button data-setting="'+id+'" '+(!i?'data-initial':'')+'><span>'+title+'</span><b>'+esc((options.find(([v])=>v===prefs[id])||options[0])[1])+'</b>'+icon('chevron')+'</button>').join('')+'</div></section>';
  root.querySelector('[data-help]').onclick=()=>go('help');
  const startup=root.querySelector('[data-startup]');
  if(startup)startup.onclick=()=>startupMenu({api,openMenu,notice});
  root.querySelectorAll('[data-setting]').forEach((el,i)=>{
    const [id,title,choices]=groups[i];
    el.onclick=()=>openMenu(title,choices.map(([value,label])=>({value,label})),prefs[id]??choices[0][0],value=>{
      prefs[id]=value;write('watched.prefs',prefs);el.querySelector('b').textContent=choices.find(([v])=>v===value)[1];
    });
  });
}
function help(root){
  root.innerHTML='<section class="settingsPanel"><div><h1>Magic Remote</h1><p>Watched on LG webOS</p>'+btn('Back','back','','data-initial')+'</div>'+
  '<div class="guideText">'+[['Point and click','Point at a title or control and press the wheel to select it.'],['Scroll','Roll the wheel over a row to browse titles. Roll it elsewhere to scroll the page.'],['Arrows and OK','Move the focus ring with the arrows. Press OK to open the highlighted item.'],['Playback','Press OK to show controls. Press Green to hide the bar without interrupting playback.'],['Back','Close controls, return to the previous page or leave Watched from Home.']].map(([a,b])=>'<div><h3>'+a+'</h3><p>'+b+'</p></div>').join('')+'</div></section>';
  root.querySelector('button').onclick=back;
}
document.addEventListener('error',e=>{
  const img=e.target;
  if(img instanceof HTMLImageElement) img.classList.add('unavailable');
},true);
watchForeground(document,window,refreshContent);
checkStatus();
cached('home',()=>api.home()).catch(()=>{});
render(api.signedIn?{name:'account',mode:'startup'}:{name:'home'});
