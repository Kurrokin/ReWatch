// Watched's TV API has richer localized metadata, but its release list can
// lag behind the guide used by the website. Never infer episodes from counts.
const pageSize=40; // tvapp/v1 season pagination
const validNumber=n=>Number.isSafeInteger(n) && n>0;

async function guideFor(api,id,season){
  // The app endpoint maps season zero and unknown seasons to season one.
  if(!validNumber(season))return null;
  try{
    const data=await api.episodeGuide(id,season);
    if(data?.item?.type!=='tv'||Number(data.item.id)!==Number(id)||
       !Array.isArray(data.seasons)||!Array.isArray(data.episodes))return null;
    const seasons=data.seasons.filter(s=>validNumber(s?.number));
    const matched=seasons.some(s=>s.number===season);
    const entries=new Map();
    if(matched)for(const ep of data.episodes){
      if(!validNumber(ep?.number)||entries.has(ep.number))continue;
      entries.set(ep.number,{number:ep.number,title:ep.name||ep.title||('Episode '+ep.number),
        overview:ep.overview,still:ep.still,runtime:ep.runtime,guideOnly:true});
    }
    return {season,seasons,entries};
  }catch{return null;}
}

export async function seriesTitle(item,api,season=1){
  if(item.type!=='tv')return api.title(item.type,item.id);
  const [info,guide]=await Promise.all([api.title('tv',item.id),guideFor(api,item.id,season)]);
  const seasons=[...(info.seasons||[])];
  for(const s of guide?.seasons||[]){
    if(!seasons.some(t=>t.number===s.number))seasons.push({...s,count:0,guideOnly:true});
  }
  seasons.sort((a,b)=>a.number-b.number);
  // Share even an unsuccessful lookup with this same season render. A
  // subsequent page switch, visit or refresh always makes a new request.
  return {...info,seasons,guide:guide||{season,entries:new Map()}};
}

export async function seasonPage(api,id,season,page,initial){
  const [tv,guide]=await Promise.all([
    api.season(id,season,page).catch(err=>{if(err.status!==404)throw err;return null;}),
    initial?.season===season?initial:guideFor(api,id,season)
  ]);
  if(!tv&&!guide?.entries.size)throw Error('Season unavailable');
  if(tv && (!Array.isArray(tv.episodes)||(tv.number!=null && tv.number!==season)))
    throw Error('Invalid episode list');
  if(!guide?.entries.size)return {...tv,partial:season>0};
  const byNumber=new Map();
  const offset=(page-1)*pageSize;
  // The guide is a whole season. Keep TV page boundaries, including a new
  // page when the last TV page was already full.
  const ordered=[...guide.entries.values()].sort((a,b)=>a.number-b.number);
  const total=Math.max(tv?.total||0,ordered.length);
  const pages=Math.max(tv?.pages||1,Math.ceil(total/pageSize));
  for(const ep of ordered.slice(offset,offset+pageSize))byNumber.set(ep.number,ep);
  for(const ep of tv?.episodes||[]){
    if(!validNumber(ep?.number))continue;
    const other=byNumber.get(ep.number);
    byNumber.set(ep.number,{...ep,title:ep.title||other?.title||('Episode '+ep.number),
      still:ep.still||other?.still,overview:ep.overview||other?.overview,runtime:ep.runtime||other?.runtime});
  }
  const episodes=[...byNumber.values()].sort((a,b)=>a.number-b.number);
  return {...tv,number:season,page,pages,total:pages===1?episodes.length:total,episodes};
}
