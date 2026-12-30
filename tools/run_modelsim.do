onerror {quit -code 1}
onbreak {quit -code 1}
if {![file exists work]} {vlib work}
vlog -sv rtl/simt_core.sv tb/tb_simt_core.sv
vsim -onfinish stop work.tb_simt_core
run -all
quit -code 0
