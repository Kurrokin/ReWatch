// Run with node --test. No user credentials, signed routes or network required.
import test from 'node:test';
import assert from 'node:assert/strict';
import {heightOf,parseMaster,preferenceIndex,qualityName} from '../app/media.js';
import {Player} from '../app/player.js';
test('HLS variant playlists expose actual sizes, keep grouped audio and resolve relatives',()=>{
  const levels=parseMaster('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="en"\nhi.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=640x360,BANDWIDTH=150000\n/low\n','https://example.invalid/video/master');
  assert.deepEqual(levels.map(l=>[l.height,l.grouped,l.url]),[[1080,true,'https://example.invalid/video/hi.m3u8'],[360,false,'https://example.invalid/low']]);
  assert.equal(heightOf({quality:'4K'}),2160);
  assert.equal(heightOf({resolution:'1280x720'}),720);
  assert.equal(qualityName({quality:'Auto'},1),'Stream 2');
});
test('three anonymous sources merge into one automatic option and actual rendition heights',async()=>{
  const nativeFetch=globalThis.fetch;
  globalThis.fetch=async()=>new Response('#EXTM3U\n#EXT-X-STREAM-INF:RESOLUTION=1920x1080,BANDWIDTH=4400000\nhi.m3u8\n#EXT-X-STREAM-INF:RESOLUTION=640x360,BANDWIDTH=100000\nlow.m3u8');
  try {
    const p=Object.create(Player.prototype);
    p.root={};p.video={videoHeight:1080};p.options={};p.failedVariants=new Set();
    p.variants=[1,2,3].map(i=>({kind:'hls',quality:'Auto',url:'https://example.invalid/'+i+'/master.m3u8'}));
    p.variant=p.variants[0];p.updateControls=()=>{};
    await p.discoverLevels();
    p.choose=(title,labels,index,callback)=>{
      assert.equal(title,'Quality');assert.equal(index,0);
      assert.deepEqual(labels,['Automatic · 1080p','1080p','360p','Show all streams (6)']);
      callback(2);
    };
    p.playSource=src=>{p.source=src;};
    p.qualityMenu();
    assert.equal(p.source.url,'https://example.invalid/1/low.m3u8');
    assert.equal(p.resolution,360);
  }finally{globalThis.fetch=nativeFetch;}
});
test('expanded selection switches to an exact playlist and survives regrouping',async()=>{
  const p=Object.create(Player.prototype);
  p.root={};p.video={videoHeight:1080};p.failedVariants=new Set();
  const saved=[],played=[];
  p.options={onQualityViewChange:v=>saved.push(v)};
  p.variants=[1,2,3].map(i=>({kind:'hls',language:'en',url:'https://example.invalid/'+i+'/master.m3u8'}));
  p.variant=p.variants[0];
  p.levels=p.variants.map((v,i)=>({source:v,variant:v,url:v.url.replace('master','720'),height:720,bitrate:(i+1)*1e6}));
  p.playSource=src=>played.push(src.url);
  p.choose=(_,labels,index,callback)=>{p.view={labels,index,callback};};
  p.qualityMenu();
  p.view.callback(2);
  assert.deepEqual(saved,[true]);
  assert.equal(played.length,0);
  assert.equal(p.view.labels[2],'720p · Stream 2 · 2 Mbps · EN');
  p.view.callback(2);
  assert.deepEqual(played,['https://example.invalid/2/720.m3u8']);
  p.qualityMenu();
  assert.equal(p.view.index,2);
  p.view.callback(4);
  assert.deepEqual(saved,[true,false]);
  assert.equal(p.view.index,1);
  p.view.callback(1);
  assert.equal(played.length,1);
  assert.equal(p.variant,p.variants[1]);
  p.qualityMenu();p.view.callback(0);
  assert.equal(played.at(-1),p.variants[1].url);
});
test('separate files and HLS.js levels with the same height remain selectable',()=>{
  const p=Object.create(Player.prototype);
  p.options={showAllStreams:true};p.failedVariants=new Set();
  p.variants=[{height:1080,url:'first'},{height:1080,url:'second'},{url:'unlabelled'}];
  p.variant=p.variants[0];p.playSource=src=>p.source=src;
  p.choose=(_,labels,index,callback)=>{p.view={labels,index,callback};};
  p.qualityMenu();assert.equal(p.view.labels[2],'Stream 3');p.view.callback(1);
  assert.equal(p.source.url,'second');
  p.hls={levels:[{height:720,bitrate:1200000},{height:720,bitrate:2100000}],autoLevelEnabled:true};
  p.variants=[p.variant];p.options.quality='auto';p.resolution=0;
  p.qualityMenu();p.view.callback(2);
  assert.equal(p.hls.currentLevel,1);
});
test('English selection handles regional tags, ISO codes, labels and separate media',()=>{
  for(const language of ['eng','English','en-GB','EN_us'])assert.equal(preferenceIndex([{language:'ja'},{language}],'en'),1);
  const player=Object.create(Player.prototype);player.audioPref='en';
  assert.equal(player.withAudio({url:'default',audioVersions:[{label:'English',url:'dub'}]}).url,'dub');
  assert.equal(player.withAudio({url:'default',audioVersions:[{language:'fr',url:'fr'}]}).url,'default');
  player.video={audioTracks:[{enabled:true,language:'jpn'},{enabled:false,language:'eng'}]};
  player.applyAudio();
  assert.equal(player.video.audioTracks[1].enabled,true);
});
test('Green dismisses a player menu and hides controls without toggling playback',()=>{
  const p=Object.create(Player.prototype);
  p.root={focus(){},classList:{remove(){}}};p.video={paused:true};p.hud={hidden:false};
  p.menu={remove(){}};
  assert.equal(p.onKey('ColorF1Green',{keyCode:404}),true);
  assert.equal(p.hud.hidden,true);assert.equal(p.menu,null);assert.equal(p.video.paused,true);
  p.hud.hidden=false;p.video.paused=false;p.onKey('Green');assert.equal(p.hud.hidden,true);assert.equal(p.video.paused,false);
});
