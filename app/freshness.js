// Cache only catalog shelves between nearby navigation actions. Store the
// promise up front so a request from an earlier visit can't refill a cleared
// cache or remove a newer request after a late failure.
export function shelves() {
  const entries=new Map();
  return {
    clear(){entries.clear();},
    read(id,load){
      const previous=entries.get(id);
      if(previous && Date.now()-previous.time<60000) return previous.promise;
      if(entries.size>=20) entries.delete(entries.keys().next().value);
      const entry={time:Date.now(),promise:Promise.resolve().then(load)};
      entries.set(id,entry);
      entry.promise.catch(()=>{if(entries.get(id)===entry) entries.delete(id);});
      return entry.promise;
    }
  };
}

// A webOS foreground transition can emit both webOSRelaunch and
// visibilitychange. A real trip to the background always starts a new visit.
export function watchForeground(doc,win,refresh) {
  let timer, hidden=doc.hidden, last=0;
  function schedule(){
    if(doc.hidden) {hidden=true;return;}
    if(!hidden && Date.now()-last<800) return;
    clearTimeout(timer);
    timer=setTimeout(()=>{
      if(doc.hidden)return;
      hidden=false;
      last=Date.now();
      refresh();
    },100);
  }
  doc.addEventListener('visibilitychange',()=>{
    if (doc.hidden){hidden=true;clearTimeout(timer);}
    else schedule();
  });
  doc.addEventListener('webOSRelaunch',schedule);
  win.addEventListener('pageshow',event=>{if(event.persisted)schedule();});
}
