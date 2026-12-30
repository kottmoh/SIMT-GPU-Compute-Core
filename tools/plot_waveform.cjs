// Extract a zoomed, actual RTL waveform from the ModelSim VCD.
const fs=require('node:fs');const path=require('node:path');
const root=path.resolve(__dirname,'..');
const vcd=fs.readFileSync(path.join(root,'results','rtl-waveform.vcd'),'utf8');
const signals=new Map(),changes=new Map(),scopes=[];let time=0;
for(const raw of vcd.split(/\r?\n/)){
 const line=raw.trim(); if(!line)continue;
 if(line.startsWith('$scope ')){scopes.push(line.split(/\s+/)[2]);continue;}
 if(line.startsWith('$upscope')){scopes.pop();continue;}
 if(line.startsWith('$var ')){const a=line.split(/\s+/);signals.set(scopes.concat(a[4]).join('.'),a[3]);if(!changes.has(a[3]))changes.set(a[3],[]);continue;}
 if(line.startsWith('#')){time=Number(line.slice(1));continue;}
 let m=line.match(/^([01xz])(.+)$/i);if(m&&changes.has(m[2])){changes.get(m[2]).push([time,m[1]]);continue;}
 m=line.match(/^b([01xz]+)\s+(.+)$/i);if(m&&changes.has(m[2]))changes.get(m[2]).push([time,m[1]]);
}
function ev(name){const id=signals.get('tb_simt_core.'+name);if(!id)throw Error('Missing signal '+name);return changes.get(id);}
function valueAt(arr,t){let val='x';for(const a of arr){if(a[0]>t)break;val=a[1];}return val;}
const startEvents=ev('start').filter(x=>x[1]==='1');const doneEvents=ev('done').filter(x=>x[1]==='1');
if(startEvents.length!==8||doneEvents.length!==8)throw Error(`Expected 8 start/done edges, got ${startEvents.length}/${doneEvents.length}`);
const st=startEvents[2][0],en=doneEvents.find(x=>x[0]>st)[0];
// ModelSim VCD $timescale is 1ps; preserve observed values and display ns.
if(!/\$timescale\s+1ps\s+\$end/.test(vcd))throw Error('Unexpected VCD timescale');
const begin=st-5000,end=en+10000;
const W=1200,H=696,L=192,R=1150,S=[];const E=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
const X=t=>L+(t-begin)/(end-begin)*(R-L);
function txt(x,y,s,sz=13,col='#25374c',anchor='start',bold=false){S.push(`<text x="${x}" y="${y}" font-size="${sz}" font-family="Arial,sans-serif" fill="${col}" text-anchor="${anchor}" font-weight="${bold?700:400}">${E(s)}</text>`);}
function line(x1,y1,x2,y2,color='#d8e0eb',w=1,dash=''){S.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${w}" ${dash?`stroke-dasharray="${dash}"`:''}/>`);}
function rect(x,y,w,h,fill,rx=0){S.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`);}
function step(arr,converter,yMax,yMin,max,color){
 const val=(v)=>{const n=converter(v);return yMin-(Number.isFinite(n)?n:0)/max*(yMin-yMax);};
 let old=valueAt(arr,begin),d=`M ${X(begin)} ${val(old)}`;
 for(const [t,v] of arr){if(t<=begin||t>end)continue;d+=` H ${X(t)} V ${val(v)}`;old=v;}
 d+=` H ${X(end)}`;S.push(`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round"/>`);
}
const num=v=>/^[01]+$/.test(v)?parseInt(v,2):NaN;const ones=v=>/^[01]+$/.test(v)?(v.match(/1/g)||[]).length:NaN;
S.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Actual ModelSim timing diagram for the strided bank-conflict test">`);
rect(0,0,W,H,'#f4f7fb');rect(30,93,1140,566,'white',10);
txt(35,40,'SIMT compute core — actual RTL timing capture',27,'#15283f','start',true);
txt(35,65,'Bank-conflict test (case 2) | 31 cycles · 32 memory requests · 56 cumulative deferrals',15,'#415b72');
const top=120,bottom=627;
for(let t=st;t<=end;t+=20000){const x=X(t);line(x,top,x,bottom,'#e1e7ef');txt(x,bottom+19,(t-st)/1000+'',11,'#637890','middle');}
line(X(st),top,X(st),bottom,'#2873c0',1.5,'4 4');line(X(en),top,X(en),bottom,'#158157',1.5,'4 4');
txt(X(st)+4,113,'Start',12,'#2365a8');txt(X(en)-4,113,'Done',12,'#158157','end');
const digital=[['Clock','clk'],['Start','start'],['Running','running'],['Memory busy','dut.mem_busy'],['Done','done']];
for(let i=0;i<digital.length;i++){const [label,key]=digital[i],top=130+i*47,bottom=top+24;txt(L-15,top+16,label,13,'#2c4156','end',true);line(L,bottom,R,bottom,'#e1e7ef');step(ev(key),num,top,bottom,1,'#16855a');}
const panels=[['Pending lanes','dut.mem_pending',ones,8,'#3275c8'],['Mem. requests','memory_requests',num,32,'#3275c8'],['Bank deferrals','bank_deferrals',num,56,'#d88933']];
for(let i=0;i<panels.length;i++){const [label,key,conv,max,col]=panels[i],yt=371+i*77,yb=yt+53;txt(L-15,yt+18,label,13,'#2c4156','end',true);txt(L-5,yt+1,max,10,'#64748b','end');txt(L-5,yb+3,'0',10,'#64748b','end');line(L,yt,R,yt);line(L,yb,R,yb);step(ev(key),conv,yt,yb,max,col);}
txt((L+R)/2,654,'Time relative to test start (ns)',13,'#34475d','middle');txt(35,683,'Source: actual ModelSim VCD, case 2. Time scale is the testbench clock, not measured FPGA Fmax.',12,'#50647c');
S.push('</svg>');
const out=path.join(root,'results','rtl-bank-conflict-waveform.svg');fs.writeFileSync(out,S.join('\n')+'\n');
console.log(`Captured case 2 start=${st/1000} ns, done=${en/1000} ns, observed interval ${(en-st)/1000} ns`);console.log(out);
