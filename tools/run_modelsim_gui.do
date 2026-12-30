# Use inside the ModelSim graphical Transcript. Unlike the batch script,
# this script does not close ModelSim after the run.
transcript file results/rtl-verification.log
transcript on
if {![file exists work]} {vlib work}
vlog -sv rtl/simt_core.sv tb/tb_simt_core.sv
vsim -onfinish stop work.tb_simt_core
run -all
