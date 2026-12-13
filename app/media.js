// Normalize metadata received from the TV API, HLS masters and HTMLMediaElement.
export function languageKey(text) {
  const first = String(text || '').toLowerCase().trim().split(/[\s_()[\]./-]+/)[0];
  return ({eng:'en', english:'en',jpn:'ja',japanese:'ja',rum:'ro',ron:'ro',romanian:'ro',
    spa:'es',spanish:'es',fre:'fr',fra:'fr',french:'fr',deu:'de',ger:'de',german:'de',
    ita:'it',italian:'it',por:'pt',portuguese:'pt',nld:'nl',dut:'nl',dutch:'nl',
    kor:'ko',korean:'ko',chi:'zh',zho:'zh',chinese:'zh',ara:'ar',arabic:'ar',
    hin:'hi',hindi:'hi',tur:'tr',turkish:'tr',pol:'pl',polish:'pl',ukr:'uk',
    ukrainian:'uk',rus:'ru',russian:'ru'})[first] || first;
}
export function preferenceIndex(options, preference) {
  if (!preference || preference === 'off') return -1;
  if (preference === true) return options.length ? 0 : -1;
  const p=languageKey(preference);
  return options.findIndex(x=>[x.language,x.lang,x.label,x.name].some(v=>languageKey(v)===p));
}
export function heightOf(stream) {
  for(const value of [stream?.height,stream?.resolution,stream?.quality,stream?.label,stream?.name]) {
    const text=String(value??'');
    if (/\b(?:4k|uhd)\b/i.test(text))return 2160;
    const m=text.match(/(?:\d{3,4}\s*[x×]\s*|^|\b)(\d{3,4})(?:p\b|\b)/i);
    if(m && +m[1]>=144 && +m[1]<=4320)return +m[1];
  }
  const m=stream?.url?.match(/(?:^|[\/_.=-])(144|240|360|480|540|576|720|1080|1440|2160|4320)p?(?:[\/_.?&-]|$)/i);
  return m?+m[1]:0;
}
export function qualityName(stream,index) {
  const height=heightOf(stream);
  if(height)return height+'p';
  if(stream?.quality && !/^(?:auto(?:matic)?|default|unknown)$/i.test(stream.quality))return String(stream.quality);
  if(stream?.bitrate>0)return Math.round(stream.bitrate/1000)+' kbps';
  return 'Stream '+(index+1);
}

// A pixel height is a display group only. Preserve the exact parent stream
// and rendition so expanding, collapsing or selecting a row is reversible.
export function qualityRows(entries, active, expanded) {
  const groups=new Map();
  for (const entry of entries) {
    // Never infer identical resolution from missing metadata.
    const key=entry.height || entry;
    if (!groups.has(key) || entry===active) groups.set(key,entry);
  }
  const visible=expanded ? entries : [...groups.values()];
  const labels=visible.map(entry=>{
    const {source,number,height,bitrate}=entry;
    const name=height ? height+'p' : qualityName(source,number-1);
    if(!expanded) return name;
    const parts=[name];
    if(!name.startsWith('Stream ')) parts.push('Stream '+number);
    const rate=Number(bitrate);
    if(rate>0 && !name.includes('kbps')) {
      parts.push(rate>=1e6 ? Number((rate/1e6).toFixed(3))+' Mbps' : Number((rate/1000).toFixed(1))+' kbps');
    }
    const language=languageKey(source.language || source.lang);
    if(language && /^[a-z]{2,3}$/.test(language)) parts.push(language.toUpperCase());
    return parts.join(' · ');
  });
  return {visible,labels,canGroup:entries.length>groups.size};
}
export function parseMaster(text,base) {
  if(!text.trimStart().startsWith('#EXTM3U'))return [];
  const levels=[];
  let attrs='';
  for(const line of text.split(/\r?\n/).map(x=>x.trim())) {
    if(line.startsWith('#EXT-X-STREAM-INF:')) { attrs=line;continue; }
    if(!attrs || !line || line.startsWith('#'))continue;
    const resolution=attrs.match(/RESOLUTION=(\d+)x(\d+)/i);
    const bitrate=Number(attrs.match(/[:,]\s*BANDWIDTH=(\d+)/i)?.[1]||attrs.match(/AVERAGE-BANDWIDTH=(\d+)/i)?.[1]||0);
    try{
      const url=new URL(line,base);
      if(resolution && url.protocol==='https:' && !url.username && !url.password) {
        levels.push({width:+resolution[1],height:+resolution[2],bitrate,url:url.href,
          grouped:/(?:AUDIO|VIDEO|SUBTITLES)=/i.test(attrs)||/#EXT-X-(?:SESSION-KEY|DEFINE):/.test(text)});
      }
    }catch{}
    attrs='';
  }
  return levels;
}
export async function readMaster(source,signal) {
  if(!source?.url || !(/hls|mpegurl/i.test(source.kind)||/\.m3u8(?:[?#]|$)/i.test(source.url)))return [];
  try{
    const res=await fetch(source.url,{signal,credentials:'omit'});
    if(!res.ok || +res.headers.get('content-length')>512000) return [];
    const reader=res.body.getReader(),decoder=new TextDecoder();
    let text='';
    try {
      while(text.length<512000) {
        const {done,value}=await reader.read();
        if(done)break;
        text+=decoder.decode(value,{stream:true});
        if(text.length>10&&!text.trimStart().startsWith('#EXTM3U'))return [];
        if(text.includes('#EXTINF:'))return [];
      }
    } finally { reader.cancel().catch(()=>{}); }
    return parseMaster(text,res.url||source.url);
  }catch{return [];}
}
