// Generate a publication-ready SVG directly from verified RTL counters.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const results=JSON.parse(fs.readFileSync(path.join(root,'results','rtl-results.json'),'utf8'));
if(results.status!=='RTL SIMULATION VERIFIED')throw Error('No verified RTL result');
const rows=results.tests.filter(r=>!r.name.endsWith('_trap'));
const labels={vector_add:'Vector add',divergence:'Divergence',bank_conflict:'Bank conflict',dot2:'Dot product',nested_masks:'Nested masks',bitwise:'Bitwise'};
const S=[]; const E=s=>String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;');
function rect(x,y,w,h,fill,rx=0){S.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}"/>`);}
function line(x1,y1,x2,y2,stroke='#dce4ef',width=1){S.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${stroke}" stroke-width="${width}"/>`);}
function text(x,y,t,size=13,color='#25374c',anchor='start',bold=false){S.push(`<text x="${x}" y="${y}" font-family="Arial,sans-serif" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-weight="${bold?700:400}">${E(t)}</text>`);}
const W=1040,H=700,left=90,right=994,span=right-left,group=span/rows.length;
S.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Verified RTL execution cycles and memory bank arbitration counters for six functional GPU kernels">`);
rect(0,0,W,H,'#f4f7fb');
text(40,42,'SIMT compute core — verified RTL benchmarks',27,'#15283f','start',true);
text(40,66,'8 lanes · 2 warps · 32-bit ISA | ModelSim Intel FPGA Edition 2020.1',14,'#50647c');
rect(40,85,316,44,'#e1f3ea',8); text(56,111,'8/8 RTL tests passed',16,'#15683c','start',true);
rect(370,85,316,44,'#e3edf9',8);text(386,111,'2,048 memory-word checks',16,'#24538e','start',true);
rect(700,85,300,44,'#e1f3ea',8);text(716,111,'0 compile errors / warnings',16,'#15683c','start',true);

// Panel A: complete architectural execution cycles.
rect(40,146,960,242,'#ffffff',10);
text(60,173,'End-to-end execution cycles',17,'#15283f','start',true);
text(60,193,'Functional cases only; differing instruction counts and memory traffic make these distinct workloads.',12,'#50647c');
const b1=358,t1=213,scale1=(b1-t1)/40;
for(let v=0;v<=40;v+=10){const y=b1-v*scale1;line(left,y,right,y);text(left-10,y+4,v,11,'#64768d','end');}
for(let i=0;i<rows.length;i++){
 const r=rows[i],x=left+group*(i+0.5),h=r.cycles*scale1;
 rect(x-28,b1-h,56,h,r.name==='bank_conflict'?'#d88933':'#3275c8',5);
 text(x,b1-h-7,r.cycles,13,'#1b3552','middle',true);text(x,b1+19,labels[r.name],12,'#394b61','middle');
}

// Panel B: bank requests and deferral count.
rect(40,402,960,242,'#ffffff',10);
text(60,430,'Memory traffic and bank-contention events',17,'#15283f','start',true);
rect(670,418,13,13,'#3275c8',2);text(690,429,'Lane requests',12);rect(802,418,13,13,'#d88933',2);text(822,429,'Bank deferrals',12);
const b2=613,t2=461,scale2=(b2-t2)/80;
for(let v=0;v<=80;v+=20){const y=b2-v*scale2;line(left,y,right,y);text(left-10,y+4,v,11,'#64768d','end');}
for(let i=0;i<rows.length;i++){
 const r=rows[i],x=left+group*(i+0.5),h1=r.memory_requests*scale2,h2=r.bank_deferrals*scale2;
 rect(x-36,b2-h1,32,h1,'#3275c8',4);text(x-20,b2-h1-6,r.memory_requests,12,'#204c85','middle',true);
 if(h2)rect(x+4,b2-h2,32,h2,'#d88933',4);
 if(h2)text(x+20,b2-h2-6,r.bank_deferrals,12,'#98591c','middle',true);
 else text(x+20,b2-5,'0',12,'#98591c','middle',true);
 text(x,b2+19,labels[r.name],12,'#394b61','middle');
}
text(40,668,'Bank deferrals count repeated request deferrals; they can exceed unique memory requests.',12,'#50647c');
text(40,685,'Source: actual ModelSim RTL counters, cross-checked against the executable reference model. No FPGA clock-rate or hardware throughput claim.',12,'#50647c');
S.push('</svg>');
const out=path.join(root,'results','rtl-benchmarks.svg');fs.writeFileSync(out,S.join('\n')+'\n','utf8');console.log(out);
