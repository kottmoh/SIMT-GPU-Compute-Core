# Open this from ModelSim's graphical Transcript, in the project directory.
# +acc retains internal signals for inspection. The simulator is not closed.
transcript file results/rtl-waveform.log
transcript on
if {![file exists work]} {vlib work}
vlog -sv rtl/simt_core.sv tb/tb_simt_core.sv
vsim -onfinish stop -voptargs=+acc work.tb_simt_core
catch {delete wave *}
add wave -divider {Host control}
add wave sim:/tb_simt_core/clk sim:/tb_simt_core/start sim:/tb_simt_core/running sim:/tb_simt_core/done sim:/tb_simt_core/fault
add wave -divider {Warp scheduling}
add wave -radix unsigned sim:/tb_simt_core/dut/rr sim:/tb_simt_core/dut/candidate
add wave -radix hexadecimal sim:/tb_simt_core/dut/instr
add wave -radix binary sim:/tb_simt_core/dut/halted sim:/tb_simt_core/dut/waiting
add wave -divider {Banked memory}
add wave sim:/tb_simt_core/dut/mem_busy
add wave -radix binary sim:/tb_simt_core/dut/mem_pending
add wave -radix unsigned sim:/tb_simt_core/memory_requests sim:/tb_simt_core/memory_service_cycles sim:/tb_simt_core/bank_deferrals
add wave -divider {Execution counters}
add wave -radix unsigned sim:/tb_simt_core/cycles sim:/tb_simt_core/issued sim:/tb_simt_core/lane_slots
vcd file results/rtl-waveform.vcd
vcd add sim:/tb_simt_core/clk sim:/tb_simt_core/start sim:/tb_simt_core/running sim:/tb_simt_core/done sim:/tb_simt_core/fault
vcd add sim:/tb_simt_core/dut/rr sim:/tb_simt_core/dut/candidate sim:/tb_simt_core/dut/instr sim:/tb_simt_core/dut/mem_busy sim:/tb_simt_core/dut/mem_pending
vcd add sim:/tb_simt_core/cycles sim:/tb_simt_core/issued sim:/tb_simt_core/lane_slots sim:/tb_simt_core/memory_requests sim:/tb_simt_core/memory_service_cycles sim:/tb_simt_core/bank_deferrals
run -all
vcd flush
wave zoom full
