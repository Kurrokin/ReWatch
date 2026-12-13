import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as pause} from 'node:timers/promises';
import {shelves,watchForeground} from '../app/freshness.js';
import {WatchedAPI} from '../app/api.js';
import {loadDetail} from '../app/views.js';
import {seasonPage} from '../app/episodes.js';
import {resolveStartup} from '../app/account.js';

test('startup is account-specific and falls back to the picker for removed profiles',()=>{
  const store=new Map(), api={user:{id:'owner'}}, profiles=[{id:'1'},{id:'2'}];
  const startup='watched.webos.startup-profile';
  const old=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>store.get(key)||null, removeItem:key=>store.delete(key)
  }});
  try{
    assert.equal(resolveStartup(api,profiles),null);
    store.set('watched.webos.last-profile',JSON.stringify({owner:'owner',id:'2'}));
    store.set(startup,JSON.stringify({owner:'owner',value:'last'}));
    assert.equal(resolveStartup(api,profiles),profiles[1]);
    store.set(startup,JSON.stringify({owner:'owner',value:'profile:1'}));
    assert.equal(resolveStartup(api,profiles),profiles[0]);
    assert.equal(resolveStartup({user:{id:'other'}},profiles),null);
    assert.equal(resolveStartup(api,profiles.slice(1)),null);
    assert(!store.has(startup));
  }finally{
    if(old)Object.defineProperty(globalThis,'localStorage',old);
    else delete globalThis.localStorage;
  }
});

test('a late response from an earlier visit cannot overwrite a fresh catalog',async()=>{
  const cache=shelves();
  let finish;
  const old=cache.read('home',()=>new Promise(resolve=>{finish=resolve;}));
  await Promise.resolve();
  cache.clear();
  const fresh=cache.read('home',async()=>['New film']);
  assert.equal(cache.read('home',()=>assert.fail()),fresh);
  finish(['Old film']);
  await old;
  assert.deepEqual(await cache.read('home',()=>assert.fail()),['New film']);
  cache.clear();
  await assert.rejects(cache.read('home',async()=>{throw Error('offline');}));
  assert.equal(await cache.read('home',async()=>42),42);
});
test('visibility and LG relaunch merge once, then another visit still refreshes',async()=>{
  const doc=new EventTarget(), win=new EventTarget();
  let count=0;
  watchForeground(doc,win,()=>count++);
  const visit=()=>{
    doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('webOSRelaunch'));
    doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));
    doc.dispatchEvent(new Event('webOSRelaunch'));
  };
  visit();await pause(155);assert.equal(count,1);
  visit();await pause(155);assert.equal(count,2);
});
test('refresh revalidates catalog, title and selected season page through the original API',async()=>{
  const calls=[];
  const api=new WatchedAPI(async req=>{
    calls.push(req);
    const body=req.path.includes('/season/')?{pages:2,episodes:[{number:22,title:'Just released'}]}:
      {seasons:[{number:1},{number:2}]};
    return {status:200,body};
  },null);
  await api.home();
  const result=await loadDetail({item:{id:88,type:'tv'},season:2,page:2},api);
  assert.equal(result.episodes.episodes[0].number,22);
  assert.deepEqual(calls.map(c=>c.path),['/api/tvapp/v1/home','/api/tvapp/v1/title/tv/88','/api/app/title/88?type=tv&season=2','/api/tvapp/v1/title/tv/88/season/2?page=2']);
  assert(calls.every(c=>c.headers['Cache-Control'].includes('no-cache')));
});

test('a new guide listing appears even when both TV responses stay unchanged',async()=>{
  const item={type:'tv',id:73};
  const state={item,season:2,page:1};
  const seasons=[{number:2,count:1}];
  const episodes=[{number:1,name:'Alternate name'},{number:1,name:'Duplicate'}];
  const api=new WatchedAPI(async req=>{
    if(req.path.startsWith('/api/app/')){
      assert.equal(req.path,'/api/app/title/73?type=tv&season=2');
      assert.equal(req.headers['X-Watched-Profile'],undefined);
      assert.equal(req.headers.Authorization,undefined);
      return {status:200,body:{item,seasons,episodes}};
    }
    return {status:200,body:req.path.includes('/season/')?
      {number:2,page:1,pages:1,total:1,episodes:[{number:1,title:'Localized title'}]}:{title:item,seasons}};
  },null);
  api.profileId='profile';
  assert.equal((await loadDetail(state,api)).episodes.total,1);
  episodes.push({number:2,name:'New release'},{number:0},{number:-1});
  const result=(await loadDetail(state,api)).episodes;
  assert.equal(result.total,2);
  assert.deepEqual(result.episodes.map(e=>e.title),['Localized title','New release']);
  assert.equal(result.episodes[1].guideOnly,true);
});

test('a full TV page can gain another page without duplicates or generated episodes',async()=>{
  const list=Array.from({length:41},(_,i)=>({number:i+1,name:'Listing '+(i+1)}));
  const api={
    episodeGuide:async()=>({item:{type:'tv',id:7},seasons:[{number:1}],episodes:list}),
    season:async(id,n,page)=>({number:n,page,total:40,pages:1,episodes:page===1?list.slice(0,40):[]})
  };
  const a=await seasonPage(api,7,1,1), b=await seasonPage(api,7,1,2);
  assert.equal(a.pages,2);
  assert.equal(a.episodes.length,40);
  assert.deepEqual(b.episodes.map(e=>e.number),[41]);
});

test('unknown seasons, wrong shows and failed guides cannot replace valid TV episodes',async()=>{
  const valid={number:3,pages:1,total:1,episodes:[{number:1,title:'Third season'}]};
  const api={season:async()=>valid};
  for(const [id,number] of [[19,1],[20,3],[null,3]]){
    api.episodeGuide=async()=>{
      if(!id)throw Error('offline');
      return {item:{type:'tv',id},seasons:[{number}],episodes:[{number:2,name:'Unrelated'}]};
    };
    const result=await seasonPage(api,19,3,1);
    assert.equal(result.partial,true);
    assert.deepEqual(result.episodes,valid.episodes);
  }
});

test('guide-only season is available when the TV endpoint still returns 404',async()=>{
  const item={id:53,type:'tv'};
  const api={title:async()=>({title:item,seasons:[{number:1}]}),
    season:async()=>{throw Object.assign(Error(),{status:404});},
    episodeGuide:async()=>({item,seasons:[{number:1},{number:2}],episodes:[{number:1,name:'Premiere'}]})};
  const result=await loadDetail({item,season:2},api);
  assert.equal(result.season,2);
  assert.equal(result.episodes.episodes[0].title,'Premiere');
});
