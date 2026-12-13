'use strict';
// Bundle modules so LG's file-scheme launcher doesn't need module fetches.
const fs=require('node:fs'),path=require('node:path'), {execFileSync}=require('node:child_process');
const local=(...p)=>path.join(__dirname,...p);
const out=path.resolve(process.argv[2]||local('dist'));
fs.mkdirSync(out,{recursive:true});
const staging=fs.mkdtempSync(path.join(out,'build-'));
const app=path.join(staging,'app');
try {
  fs.mkdirSync(app);
  for(const f of ['appinfo.json','icon.png','largeIcon.png','index.html','vendor','assets','account.css','style.css','live.css','player.css'])
    fs.cpSync(local('app',f),path.join(app,f),{recursive:true});
  require('esbuild').buildSync({entryPoints:[local('app','main.js')],bundle:true,platform:'browser',format:'iife',target:'chrome132',outfile:path.join(app,'bundle.js')});
  const packageCLI=require.resolve('@webos-tools/cli/bin/ares-package.js');
  execFileSync(process.execPath,[packageCLI,app,local('service'),'-o',out],{stdio:'inherit'});
} finally {
  fs.rmSync(staging,{recursive:true,force:true});
}
