// Local, dependency-free. Usage: node help/build-help.mjs [appVersion]
// Builds help/help.json from help/src/*.md and checks coverage against ../index.html.
import fs from 'fs'; import path from 'path';
const dir=path.dirname(new URL(import.meta.url).pathname);
const root=path.join(dir,'..');
const html=['index.html',...fs.readdirSync(root).filter(f=>f.endsWith('.js')&&f!=='help.js')].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n');
const ver=process.argv[2]||'unversioned';
const topics=[];const errs=[];
for(const f of fs.readdirSync(path.join(dir,'src')).filter(f=>f.endsWith('.md'))){
  const t=fs.readFileSync(path.join(dir,'src',f),'utf8');
  const m=t.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/); if(!m){errs.push(f+': no front matter');continue;}
  const o={};for(const l of m[1].split('\n')){const k=l.match(/^(\w+):\s*(.*)$/);if(!k)continue;
    o[k[1]]=k[2].startsWith('[')?k[2].slice(1,-1).split(',').map(s=>s.trim()).filter(Boolean):k[2];}
  o.body=m[2].trim();o.draft=/DRAFT|TODO/.test(t);topics.push(o);
  for(const c of o.controls||[]) if(!(html.includes('id="'+c+'"')||html.includes("mk('"+c+"'"))) errs.push(f+': control '+c+' not in code');
}
const covered=new Set(topics.flatMap(t=>t.controls||[]));
const missing=[...html.matchAll(/<button[^>]*id="([^"]+)"/g),...html.matchAll(/mk\('(gp\w+)'/g)].map(x=>x[1]).filter(i=>!covered.has(i));
missing.forEach(i=>errs.push('control without topic: '+i));
const qf=path.join(dir,'tests/queries.json');
if(fs.existsSync(qf)){const idx=s=>topics.map(t=>[t,(t.title+' '+(t.keywords||[]).join(' ')+' '+t.body).toLowerCase()]);
  for(const q of JSON.parse(fs.readFileSync(qf))){const ws=q.q.toLowerCase().split(/\s+/);
    const top=idx().map(([t,s])=>[t,ws.filter(w=>s.includes(w)).length]).sort((a,b)=>(b[1]-a[1])||((b[0].type==='workflow')-(a[0].type==='workflow'))).slice(0,3).map(x=>x[0].id);
    if(!top.includes(q.expect)) errs.push('search test failed: "'+q.q+'" expected '+q.expect+' got '+top);}}
fs.writeFileSync(path.join(dir,'help.json'),JSON.stringify({app:'Zeuglodon Interpreter',appVersion:ver,built:new Date().toISOString().slice(0,10),
  copyright:'Copyright (c) 2026 Gal Hartman. All rights reserved.',topics},null,1));
console.log(topics.length+' topics, '+topics.filter(t=>t.draft).length+' draft');
if(errs.length){console.error(errs.join('\n'));process.exit(1);}
