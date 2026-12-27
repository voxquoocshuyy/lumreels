import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';
import {runHF} from '../../engine/lib.mjs';
const [,,sceneArg,times,out,cols]=process.argv,scene=path.resolve(sceneArg);const d=out+'.d';fs.rmSync(d,{recursive:true,force:true});fs.mkdirSync(d,{recursive:true});
const r=await runHF(['snapshot',scene,'--at',times,'--no-end','-o',d,'--json'],{cwd:scene});
const f=fs.readdirSync(d).filter(x=>x.endsWith('.png')).sort((a,b)=>parseFloat(a.match(/([\d.]+)s/)?.[1]??0)-parseFloat(b.match(/([\d.]+)s/)?.[1]??0));if(!f.length){console.log(r.out.slice(-1500));process.exit(1)}
console.log(f.join(' '));const a=[];f.forEach(x=>a.push('-i',path.join(d,x)));const n=f.length,c=+cols;
const lay=f.map((_,i)=>`${(i%c)*360}_${Math.floor(i/c)*640}`).join('|');
execFileSync('ffmpeg',['-v','error','-y',...a,'-filter_complex',f.map((_,i)=>`[${i}:v]scale=360:640[v${i}]`).join(';')+';'+f.map((_,i)=>`[v${i}]`).join('')+`xstack=inputs=${n}:layout=${lay}:fill=black`,'-frames:v','1',out]);
