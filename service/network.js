'use strict';
const https = require('node:https');
const {createGunzip,createInflate,createBrotliDecompress} = require('node:zlib');
const base = 'https://watched.cx';
const paths = /^\/api\/(?:tvapp\/v1\/(?:status|home|art|because|cam|search|provider\/[\w-]+|browse\/(?:movies|shows|anime)|title\/(?:movie|tv)\/\d+(?:\/season\/\d+)?|continue-watching|library|profiles(?:\/[\w-]+)?|progress(?:\/remove)?|live(?:\/(?:favorites|games|leagues|panes|slate|sources))?|device\/(?:code|poll|refresh|signout)|play|server|access)|live\/(?:heartbeat|schedule)|vod\/subtitles|tv\/live\/playback|jycdn\/session)$/;
const headersOK = /^(?:content-type|authorization|cache-control|x-watched-profile|x-device-id|x-watched-provider-routes|x-media-hosts|x-box-hosts|x-anime-routes)$/i;
const grants = new Map();
const maxLength = 12 * 1024 * 1024;
function request(url, method, headers, data) {
  return new Promise((resolve,reject) => {
    const options = {method,headers:{'User-Agent':'Watched/1.0.32 (webOS TV)', Accept:'application/json',
      'Accept-Encoding':'gzip, deflate, br', ...headers}};
    if (data || method === 'POST') options.headers['Content-Length'] = Buffer.byteLength(data);
    const req = https.request(url,options, res => {
      const inflate = {gzip:createGunzip,deflate:createInflate,br:createBrotliDecompress}[res.headers['content-encoding']];
      const stream = inflate ? res.pipe(inflate()) : res;
      let total=0;
      const chunks=[];
      const fail = err => { clearTimeout(timer); reject(err); };
      res.on('error',fail);
      stream.on('error',fail);
      stream.on('data', buf => {
        if ((total+=buf.length) > maxLength) {
          stream.destroy(); req.destroy(); fail(Error('Response too large'));
        } else chunks.push(buf);
      });
      stream.on('end',() => {
        clearTimeout(timer);
        const headers={};
        for (const key of ['x-watched-limit','retry-after']) if (res.headers[key]) headers[key]=res.headers[key];
        resolve({status:res.statusCode,body:Buffer.concat(chunks).toString('utf8'),headers});
      });
    });
    const timer = setTimeout(() => req.destroy(Object.assign(Error('Timeout'),{code:'ETIMEDOUT'})),30000);
    req.on('error',err=>{ clearTimeout(timer);reject(err); });
    req.end(data);
  });
}
// Only follow exact HTTPS resolver addresses and tickets issued in this caller's
// API response. Never forward the account Authorization header to a media host.
function remember(body,sender) {
  const {access} = JSON.parse(body);
  const defaults = {trojan:'t',kitsune:'k',margiela:'g',astra:'a'};
  for (const [key,route] of Object.entries(access?.routes || {})) {
    const mount = route?.mount || defaults[key];
    if (!mount || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(mount) || !route.ticket ||
        !/^(?:\/[a-zA-Z0-9_-]{1,64}){1,9}$/.test(route.path)) continue;
    for (const box of route.boxes?.length ? route.boxes : access.boxes || []) {
      if (!/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(box)) continue;
      if (grants.size>400) grants.delete(grants.keys().next().value);
      const id = JSON.stringify([sender,'https://'+box.toLowerCase()+'/'+mount+route.path,route.ticket]);
      grants.set(id,Date.now()+20*60*1000);
    }
  }
}
async function send({method='GET',path,headers={},body},sender) {
  // This public guide also supplies listings missing from the TV catalog.
  // Accept only a numeric show and season, without account headers or body.
  if (method==='GET' && !body && typeof path==='string' &&
      /^\/api\/app\/title\/[1-9]\d{0,9}\?type=tv&season=[1-9]\d{0,5}$/.test(path)) {
    const url=new URL(path,base);
    url.searchParams.set('_refresh',String(Date.now()));
    return request(url,'GET',{'Cache-Control':'no-cache, max-age=0'},'');
  }
  if (!['GET','POST','DELETE','PATCH'].includes(method) || typeof path!=='string' ||
      !paths.test(path.split('?')[0]) || path.length>32000) throw Error('Unknown request');
  const url = new URL(path,base);
  if (url.origin!==base || url.hash) throw Error('Invalid URL');
  // Public listings can otherwise be served stale while a CDN revalidates.
  // Keep account, playback and signed provider URLs exactly as issued.
  if(method==='GET' && /^\/api\/tvapp\/v1\/(?:home$|browse\/|provider\/|title\/)/.test(url.pathname)){
    url.searchParams.set('_refresh',String(Date.now()));
  }
  const data=body??'';
  if (typeof data!=='string' || data.length>512000) throw Error('Invalid body');
  const hdrs = Object.fromEntries(Object.entries(headers).filter(([k,v])=>headersOK.test(k) && typeof v==='string'));
  const result=await request(url,method,hdrs,data);
  if (result.status===200 && /\/(play|access)$/.test(url.pathname)) remember(result.body,sender);
  return result;
}
function provider({url},sender) {
  const dest=new URL(url);
  const grant=grants.get(JSON.stringify([sender,dest.origin+dest.pathname,dest.searchParams.get('ticket')]));
  if (!grant || grant<Date.now() || dest.username || dest.password || dest.hash ||
      [...dest.searchParams.keys()].some(k=>!['server','audio','direct','ticket'].includes(k))) throw Error('Unknown route');
  return request(dest,'GET',{},'');
}
module.exports={send,provider};
