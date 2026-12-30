"use strict";
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');

// Independent, cycle-level JavaScript reference model for the public ISA.
const OP = {NOP:0,MOVI:1,TID:2,ADD:3,MUL:4,XOR:5,AND:6,SLT:7,
            ADDI:8,LD:9,ST:10,PUSH:11,ELSE:12,POP:13,OR:14,HALT:15};
const C = {lanes:8,warps:2,regs:16,imem:64,dmem:256,banks:8,maskDepth:4};
const u = x => x >>> 0;
const signed = x => x | 0;
const mask = (n) => (1<<n)-1;
const all = mask(C.lanes);
function enc(op,rd=0,a=0,b=0,imm=0){
  if (typeof op === 'string') op=OP[op];
  if (![op,rd,a,b].every(x=>Number.isInteger(x)&&x>=0&&x<16)) throw Error('Bad field');
  if (!Number.isInteger(imm)||imm< -32768||imm>32767) throw Error('Bad immediate');
  return u((op<<28)|(rd<<24)|(a<<20)|(b<<16)|(imm&65535));
}
function decode(n){return {op:n>>>28,rd:(n>>>24)&15,a:(n>>>20)&15,b:(n>>>16)&15,imm:(n<<16)>>16};}
function blank(){return Array(C.dmem).fill(0);}
function simulate(program,image,{trace=false}={}){
  const memory=image.map(u);
  const warp=Array.from({length:C.warps},()=>({pc:0,halt:false,wait:false,active:all,stack:[],r:Array.from({length:C.lanes},()=>Array(C.regs).fill(0))}));
  let rr=0, mem=null, fault=false, done=false;
  const metrics={cycles:0,issued:0,lane_slots:0,memory_requests:0,memory_service_cycles:0,bank_deferrals:0};
  const history=[];
  while (!done && metrics.cycles<10000){
    const oldMem=mem;
    const oldAllHalted=warp.every(w=>w.halt);
    let candidate=-1, instruction=null;
    for(let k=0;k<C.warps;k++){
      const j=(rr+k)%C.warps,w=warp[j];
      if(w.halt||w.wait) continue;
      const ins=w.pc<program.length ? decode(program[w.pc]) : {op:OP.HALT,rd:0,a:0,b:0,imm:0};
      if(oldMem&&(ins.op===OP.LD||ins.op===OP.ST))continue;
      candidate=j;instruction=ins;break;
    }
    metrics.cycles++;
    let serviced=0;
    if(oldMem){
      const bankUsed=new Set(),remaining=[];
      for(const q of oldMem.pending){
        const bank=q.addr%C.banks;
        if(bankUsed.has(bank)){remaining.push(q);continue;}
        bankUsed.add(bank); serviced++;
        if(oldMem.store) memory[q.addr]=u(q.value);
        else warp[oldMem.owner].r[q.lane][oldMem.dest]=u(memory[q.addr]);
      }
      metrics.memory_service_cycles++;
      metrics.bank_deferrals+=remaining.length;
      if(remaining.length===0){warp[oldMem.owner].wait=false;mem=null;}
      else {oldMem.pending=remaining;mem=oldMem;}
    }
    if(candidate>=0){
      const w=warp[candidate],{op,rd,a,b,imm}=instruction;
      const lanes=Array.from({length:C.lanes},(_,j)=>j).filter(j=>w.active&(1<<j));
      const badPC=w.pc<0||w.pc>=C.imem;
      const badMask=(op===OP.PUSH&&w.stack.length>=C.maskDepth)||
         ([OP.ELSE,OP.POP].includes(op)&&w.stack.length===0)||
         (op===OP.HALT&&w.stack.length!==0);
      const addresses=lanes.map(l=>signed(w.r[l][a])+imm);
      const badMem=[OP.LD,OP.ST].includes(op)&&addresses.some(v=>v<0||v>=C.dmem);
      if(badPC||badMask||badMem){fault=true;done=true;mem=null;}
      else {
        metrics.issued++;metrics.lane_slots+=lanes.length;
        w.pc++;rr=(candidate+1)%C.warps;
        if(op===OP.HALT)w.halt=true;
        else if(op===OP.PUSH){
          const p=w.r.reduce((m,r,j)=>m|(r[a]!==0?1<<j:0),0);
          w.stack.push({parent:w.active,p});w.active&=p;
        } else if(op===OP.ELSE){const top=w.stack.at(-1);w.active=top.parent&~top.p&all;}
        else if(op===OP.POP)w.active=w.stack.pop().parent;
        else if(op===OP.LD||op===OP.ST){
          if(lanes.length){
            mem={owner:candidate,store:op===OP.ST,dest:rd,pending:lanes.map((l,i)=>({lane:l,addr:addresses[i],value:w.r[l][b]}))};
            w.wait=true;metrics.memory_requests+=lanes.length;
          }
        } else for(const l of lanes){
          const r=w.r[l];let v;
          switch(op){
            case OP.MOVI:v=imm;break;
            case OP.TID:v=candidate*C.lanes+l;break;
            case OP.ADD:v=r[a]+r[b];break;
            case OP.MUL:v=Math.imul(r[a],r[b]);break;
            case OP.XOR:v=r[a]^r[b];break;
            case OP.AND:v=r[a]&r[b];break;
            case OP.OR:v=r[a]|r[b];break;
            case OP.SLT:v=signed(r[a])<signed(r[b])?1:0;break;
            case OP.ADDI:v=r[a]+imm;break;
            default:continue;
          }
          r[rd]=u(v);
        }
      }
    }
    if(oldAllHalted&&!oldMem)done=true;
    if(trace)history.push({cycle:metrics.cycles,issuedWarp:candidate,serviced,waiting:warp.map(x=>x.wait),active:warp.map(x=>x.active)});
  }
  if(!done)throw Error('Reference timed out');
  return {memory,metrics,fault,history};
}

function makeCases(){
  const cases=[];
  function add(name,description,program,initial,expected,expectedFault=false){
    cases.push({name,description,program,initial,expected,expectedFault});
  }
  const N=C.lanes*C.warps;

  // The expected arrays are computed from independent mathematical formulas,
  // not copied from the simulator's register/memory transitions.
  {
    const m=blank();for(let i=0;i<N;i++){m[i]=u(i*3-5);m[32+i]=7*i+2;}
    const e=m.slice();for(let i=0;i<N;i++)e[64+i]=u(m[i]+m[32+i]);
    add('vector_add','16 signed/unsigned modulo-32-bit vector additions',[
      enc('TID',1),enc('LD',2,1,0,0),enc('LD',3,1,0,32),
      enc('ADD',4,2,3),enc('ST',0,1,4,64),enc('HALT')],m,e);
  }
  {
    const m=blank(),e=m.slice();for(let i=0;i<N;i++)e[96+i]=i%2?100:200;
    add('divergence','Both paths of a predicated SIMT region, across both warps',[
      enc('TID',1),enc('MOVI',2,0,0,1),enc('AND',3,1,2),enc('PUSH',0,3),
      enc('MOVI',4,0,0,100),enc('ELSE'),enc('MOVI',4,0,0,200),enc('POP'),
      enc('ST',0,1,4,96),enc('HALT')],m,e);
  }
  {
    const m=blank();for(let i=0;i<N;i++)m[8*i]=1000+i*11;
    const e=m.slice();for(let i=0;i<N;i++)e[160+i]=m[8*i]+1;
    add('bank_conflict','Stride-8 access creates unique addresses in one bank per warp',[
      enc('TID',1),enc('MOVI',2,0,0,8),enc('MUL',3,1,2),enc('LD',4,3),
      enc('ADDI',4,4,0,1),enc('ST',0,1,4,160),enc('HALT')],m,e);
  }
  {
    const m=blank();for(let i=0;i<N;i++){m[i]=i+1;m[32+i]=u(3-i);m[64+i]=i+2;m[96+i]=4+i;}
    const e=m.slice();for(let i=0;i<N;i++)e[128+i]=u(Math.imul(m[i],m[32+i])+Math.imul(m[64+i],m[96+i]));
    add('dot2','Sixteen independent two-term integer dot products',[
      enc('TID',1),enc('LD',2,1,0,0),enc('LD',3,1,0,32),enc('MUL',4,2,3),
      enc('LD',5,1,0,64),enc('LD',6,1,0,96),enc('MUL',7,5,6),enc('ADD',8,4,7),
      enc('ST',0,1,8,128),enc('HALT')],m,e);
  }
  {
    const m=blank(),e=m.slice();for(let i=0;i<N;i++)e[128+i]=i%2?(i<8?30:40):20;
    add('nested_masks','Nested predicate regions, signed comparison and restoration',[
      enc('TID',1),enc('MOVI',2,0,0,1),enc('AND',3,1,2),enc('MOVI',4,0,0,8),enc('SLT',5,1,4),
      enc('PUSH',0,3),enc('PUSH',0,5),enc('MOVI',6,0,0,30),enc('ELSE'),enc('MOVI',6,0,0,40),
      enc('POP'),enc('ELSE'),enc('MOVI',6,0,0,20),enc('POP'),enc('ST',0,1,6,128),enc('HALT')],m,e);
  }
  {
    const m=blank(),e=m.slice();for(let i=0;i<N;i++)e[180+i]=u(((i|16)^3)-7);
    add('bitwise','OR, XOR and signed immediate arithmetic',[
      enc('TID',1),enc('MOVI',2,0,0,16),enc('OR',3,1,2),enc('MOVI',4,0,0,3),enc('XOR',5,3,4),
      enc('ADDI',6,5,0,-7),enc('ST',0,1,6,180),enc('HALT')],m,e);
  }
  {
    const m=blank();add('bounds_trap','Out-of-bounds active-lane memory access traps',[
      enc('MOVI',1,0,0,256),enc('LD',2,1),enc('HALT')],m,m.slice(),true);
  }
  {
    const m=blank();add('mask_trap','Mask-stack underflow traps',[
      enc('POP'),enc('HALT')],m,m.slice(),true);
  }
  return cases;
}

function hex(arr){return arr.map(x=>u(x).toString(16).padStart(8,'0')).join('\n')+'\n';}
function main(){
  const testdir=path.join(root,'tests'),resdir=path.join(root,'results');
  fs.mkdirSync(testdir,{recursive:true});fs.mkdirSync(resdir,{recursive:true});
  const results=[];
  for(const [i,t] of makeCases().entries()){
    const program=t.program.concat(Array(C.imem-t.program.length).fill(enc('HALT')));
    const result=simulate(program,t.initial,{trace:i===2});
    const mismatch=result.memory.findIndex((x,j)=>x!==u(t.expected[j]));
    if(mismatch!==-1||result.fault!==t.expectedFault) throw Error(`${t.name}: expected formula mismatch at ${mismatch}`);
    if(t.name==='bank_conflict'&&result.metrics.bank_deferrals===0)throw Error('Arbitration test did not generate bank conflicts');
    fs.writeFileSync(path.join(testdir,`case${i}_program.hex`),hex(program));
    fs.writeFileSync(path.join(testdir,`case${i}_initial.hex`),hex(t.initial));
    fs.writeFileSync(path.join(testdir,`case${i}_expected.hex`),hex(t.expected));
    // Additional single-line machine-readable expected status/counters for RTL TB.
    const fields=[Number(t.expectedFault),...Object.values(result.metrics)];
    fs.writeFileSync(path.join(testdir,`case${i}_metrics.txt`),fields.join(' ')+'\n');
    if(i===2)fs.writeFileSync(path.join(resdir,'bank-conflict-trace.json'),JSON.stringify(result.history,null,2));
    results.push({id:i,name:t.name,description:t.description,status:'PASS (reference model vs independent expected formula)',fault:result.fault,...result.metrics,checked_memory_words:C.dmem});
    console.log(`${t.name.padEnd(16)} PASS   cycles=${result.metrics.cycles}   lanes=${result.metrics.lane_slots}   bank_deferrals=${result.metrics.bank_deferrals}`);
  }
  fs.writeFileSync(path.join(resdir,'reference-results.json'),JSON.stringify({status:'REFERENCE MODEL VERIFIED; SEE SEPARATE RTL VERIFICATION RESULTS',configuration:C,tests:results},null,2)+'\n');
  console.log(`PASS ${results.length}/${results.length} reference tests; ${results.length*C.dmem} memory words checked.`);
}
if(require.main===module)main();
module.exports={OP,C,enc,decode,simulate,makeCases};
