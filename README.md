# Multi-Warp SIMT GPU Compute Core

A configurable educational, 32-bit integer SIMT accelerator design with an eight-lane execution datapath, two independent warp contexts, a custom instruction set, execution masks, and a bank-arbitrated memory engine. The project includes an independent executable reference model and a self-checking SystemVerilog testbench. It is not a commercial GPU or a graphics-rendering accelerator.

**Current verification status:** the JavaScript cycle-level reference model passed 8/8 tests against independently calculated expected values. The SystemVerilog RTL compiled successfully in **ModelSim Intel FPGA Edition 2020.1**, with **zero errors and zero warnings**, and the self-checking RTL testbench passed **8/8 cases**, comparing 2,048 memory words, trap outcomes and all six architectural counters against the reference model. FPGA synthesis, timing closure and on-board measurements have not yet been performed.

## Architecture

```text
  Program loader ----- 64-word instruction memory
                                |
                     round-robin warp scheduler
                          /            \
              Warp 0: PC, masks       Warp 1: PC, masks
              8 x 16 registers        8 x 16 registers
                          \            /
                        8-lane 32-bit ALUs
                                |
                         load/store queue
                                |
                    one-request-per-bank arbiter
                                |
              Bank0 Bank1 ... Bank7 (256 total words)
```

### Default configuration

| Parameter | Value |
|---|---:|
| Execution lanes | 8 |
| Warp contexts | 2 |
| Lane register file | 16 x 32-bit writable registers |
| Instruction memory | 64 x 32-bit words |
| Shared data memory | 256 x 32-bit words |
| Data memory banks | 8 |
| Nested predicate-mask stack | 4 |

The scheduler issues at most one instruction per cycle. The eight active lanes execute arithmetic concurrently in the architectural model. Two warp contexts interleave execution, and a warp awaiting an outstanding memory operation is stalled until its data are ready. The other warp may issue an unrelated arithmetic or mask instruction. A single memory engine arbitrates up to eight requests per service cycle, with one request per bank; requests in the same bank are deferred. The RTL is a functional microarchitecture prototype, not an optimized high-frequency pipeline.

## Instruction set

The 32-bit instruction format is `opcode[31:28] | rd[27:24] | rs1[23:20] | rs2[19:16] | imm16[15:0]`. Immediates are sign-extended, memory addresses are word addresses, and integer arithmetic wraps modulo 2^32. All 16 registers are writable. `TID` returns `warp_id * LANES + lane_id`.

| Opcode | Name | Semantics |
|---|---|---|
| 0 | NOP | No operation |
| 1 | MOVI | rd = sign-extended imm16 |
| 2 | TID | rd = global thread ID |
| 3 | ADD | rd = rs1 + rs2 |
| 4 | MUL | rd = low 32 bits of rs1 * rs2 |
| 5 | XOR | rd = rs1 xor rs2 |
| 6 | AND | rd = rs1 and rs2 |
| 7 | SLT | rd = signed(rs1) < signed(rs2) |
| 8 | ADDI | rd = rs1 + imm16 |
| 9 | LD | rd = MEM[rs1 + imm16] |
| A | ST | MEM[rs1 + imm16] = rs2 |
| B | MASK_PUSH | Save current active mask, enter region where rs1 != 0 |
| C | MASK_ELSE | Enter complementary region under saved parent mask |
| D | MASK_POP | Restore saved parent mask |
| E | OR | rd = rs1 or rs2 |
| F | HALT | Stop the current warp |

Arithmetic and memory instructions execute only for active lanes. Mask-stack commands execute at warp level even if the active mask is empty. Mask overflow/underflow, unbalanced HALT and out-of-range active-lane memory accesses trap. Same-bank requests are serviced in increasing lane order, so colliding stores have a defined serial ordering. Treat concurrent conflicting stores as a program-level hazard where possible.

## Reproduce reference-model tests

Requirements: Node.js 18 or newer. No npm packages or network access are required.

From the repository root:

```sh
node tools/reference.cjs
```

The script generates deterministic instruction and memory images in `tests/`, checks all 256 memory words for each of the eight cases against independently specified formulas, and emits machine-readable `results/reference-results.json` and a bank-conflict trace. It exits nonzero if any check fails.

The test suite covers vector addition, predicated execution, bank contention, two-term integer dot products, nested masks and signed comparisons, bitwise operations, invalid memory addresses and mask-stack underflow. Formula-derived expected values are independent of register-file update logic. All cycle metrics are **reference-model estimates**, not measured clock rates or FPGA hardware performance.

## RTL verification

Install a compatible modern SystemVerilog simulator (ModelSim/Questa or another tool). From the project root, first regenerate all test images using Node.js, then run:

```sh
vsim -c -do tools/run_modelsim.do
```

`tb/tb_simt_core.sv` loads programs and initial memory through the host ports, runs the accelerator until done, checks the trap condition, compares every memory word, and compares all six counters against the reference model. The testbench reports the number of passing RTL cases and fails on mismatches. The tested configuration passed every case in ModelSim; see `results/rtl-verification.log` and `results/rtl-results.json`. If using a different simulator, compile `rtl/simt_core.sv` and `tb/tb_simt_core.sv` with SystemVerilog support and run the testbench from the repository root.

If using the ModelSim graphical interface, open this repository as the current directory and run `do tools/run_modelsim_gui.do`. This does not close the simulator and records the transcript in `results/rtl-verification.log`. After running, `node tools/parse_rtl_results.cjs` checks the logged RTL counters against the reference results and emits the structured verification report.

The expected status per case is generated as a plain text file in the order: fault, cycles, issued instructions, active lane slots, memory requests, memory service cycles, bank deferrals.

## Metrics and interpretation

![Verified ModelSim execution-cycle and memory-traffic benchmark graph](results/rtl-benchmarks.svg)

The chart is generated from the actual logged RTL results, not assumed GPU performance. Recreate it with `node tools/plot_results.cjs` after parsing the verification transcript. To inspect the real hardware waveforms, run `do tools/run_waveform.do` inside ModelSim's GUI; it adds scheduler, memory-arbitration and counter signals and exports a VCD. The capture is a separate reproducible verification step.

![Zoomed timing diagram from the actual ModelSim VCD for the bank-conflict test](results/rtl-bank-conflict-waveform.svg)

The timing diagram uses the captured VCD for the strided load/store kernel. Eight pending lanes are progressively serviced under same-bank contention; the cumulative deferral count reaches the measured value of 56. The simulation time is the testbench time base, not a physical clock-frequency result. Regenerate the zoomed diagram with `node tools/plot_waveform.cjs` after a successful waveform capture.

- `cycles`: elapsed architectural clock steps from start to completion/trap; includes a completion-observation cycle.
- `issued`: per-warp instructions issued, including mask and control operations.
- `lane_slots`: count of active lane positions at instruction issue, including control instructions; **not** FLOPs or arithmetic throughput.
- `memory_requests`: active-lane load/store requests accepted.
- `memory_service_cycles`: cycles the shared memory engine services requests.
- `bank_deferrals`: sum of requests deferred by same-bank conflicts on each service cycle. This is a contention count, not a cache miss count.

## Current limits and future extensions

1. No cache hierarchy, global memory interface, commercial GPU instruction compatibility, CUDA/OpenCL compiler, floating-point datapath or graphics pipeline.
2. Memory bank arbitration is implemented; a true cache-line coalescer and cache are **not** implemented in this version.
3. Warp-level load interlocking is modeled; a fine-grained dependency scoreboard is a future improvement.
4. No arbitrary branch instruction or loop control; instruction streams are straight-line and nested predicated regions.
5. The default configuration is functionally verified in RTL simulation. Timing, resource usage, scalability and physical hardware behavior still require FPGA synthesis, constraints and board testing. A board-level wrapper and clock constraints are not included.
6. A useful next benchmark is a GEMM kernel based on an expanded ISA, compared against a scalar baseline with identical memory assumptions. It must not claim speedup until valid cycle measurements exist.

## Resume status

After personally reviewing, running and understanding the project, it is reasonable to describe the work as an *RTL-simulated SIMT architecture prototype*, not physical FPGA hardware. An honest interim résumé bullet is:

> Developed an eight-lane, two-warp SIMT compute-core prototype with a custom 32-bit ISA, nested execution masks, round-robin scheduling and bank-arbitrated memory; verified all eight functional/trap tests and 2,048 memory-word checks in ModelSim against a cycle-level reference model.

Add synthesis, Fmax, resource utilization or hardware performance only after those stages have been independently executed and verified. Review and adapt all code yourself before publishing or claiming it as your portfolio work.

## Repository layout

```text
rtl/simt_core.sv          RTL implementation
tb/tb_simt_core.sv        Self-checking RTL testbench
tools/reference.cjs       Independent cycle-level model and generator
tools/run_modelsim.do     ModelSim/Questa simulation script
tools/run_modelsim_gui.do ModelSim graphical simulation script and log capture
tools/parse_rtl_results.cjs Parse/cross-check actual ModelSim results
tools/plot_results.cjs    Generate benchmark graph from verified RTL counters
tools/run_waveform.do     ModelSim waveform display and VCD export
tools/plot_waveform.cjs   Extract a zoomed graph from the actual VCD
tests/                    Deterministic programs, input/expected memory, counters
results/                  Reference/RTL verification results, transcript and trace
```
