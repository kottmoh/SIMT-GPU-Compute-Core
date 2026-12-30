// Parse the actual ModelSim transcript and cross-check the reported RTL counters.
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const log=fs.readFileSync(path.join(root,'results','rtl-verification.log'),'utf8');
const expected=JSON.parse(fs.readFileSync(path.join(root,'results','reference-results.json'),'utf8'));
const rows=[...log.matchAll(/RTL PASS case=(\d+) cycles=(\d+) issued=(\d+) lane_slots=(\d+) memory_requests=(\d+) service_cycles=(\d+) bank_deferrals=(\d+)/g)].map(x=>({id:+x[1],cycles:+x[2],issued:+x[3],lane_slots:+x[4],memory_requests:+x[5],memory_service_cycles:+x[6],bank_deferrals:+x[7]}));
if(!/Errors:\s*0,\s*Warnings:\s*0/.test(log)||!log.includes('RTL TEST SUMMARY: 8/8 cases passed, 0 failures')||rows.length!==expected.tests.length||new Set(rows.map(x=>x.id)).size!==rows.length)throw Error('Missing successful verification evidence');
for(const row of rows){
  const e=expected.tests.find(x=>x.id===row.id);
  if(!e||Object.keys(row).some(k=>row[k]!==e[k]))throw Error(`RTL counter mismatch for case ${row.id}`);
  row.name=e.name;row.checked_memory_words=e.checked_memory_words;
}
const result={status:'RTL SIMULATION VERIFIED',simulator:'ModelSim Intel FPGA Edition 2020.1',compiler_errors:0,compiler_warnings:0,tests_passed:rows.length,tests_total:expected.tests.length,checked_memory_words:rows.reduce((n,r)=>n+r.checked_memory_words,0),verification_scope:'Functional and counter comparison only; no FPGA synthesis, timing, resource utilization or hardware measurement.',tests:rows};
fs.writeFileSync(path.join(root,'results','rtl-results.json'),JSON.stringify(result,null,2)+'\n');
console.log(`Verified ${rows.length}/${expected.tests.length} RTL cases against reference counters: ${result.checked_memory_words} memory words, 0 compile errors, 0 warnings.`);
