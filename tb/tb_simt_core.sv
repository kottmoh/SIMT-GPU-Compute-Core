`timescale 1ns/1ps
module tb_simt_core;
    localparam integer IM=64, DM=256, CASES=8;
    logic clk=0, rst=0, start=0, running, done, fault;
    logic imem_we=0, dmem_we=0;
    logic [$clog2(IM)-1:0] imem_addr=0;
    logic [$clog2(DM)-1:0] dmem_addr=0, dmem_raddr=0;
    logic [31:0] imem_wdata=0, dmem_wdata=0, dmem_rdata;
    logic [63:0] cycles, issued, lane_slots, memory_requests,
        memory_service_cycles, bank_deferrals;

    simt_core dut(.*);
    always #5 clk=~clk;

    logic [31:0] prog [0:IM-1];
    logic [31:0] init_mem [0:DM-1];
    logic [31:0] expect_mem [0:DM-1];
    integer id, i, count, fd, rc, expected_fault;
    longint unsigned e_cycles, e_issued, e_lanes, e_requests, e_service, e_deferrals;
    integer failures=0, passes=0;
    string pfile, ifile_name, efile, mfile;

    task automatic fail(input string message);
        begin failures=failures+1; $display("FAIL case %0d: %s",id,message); end
    endtask

    initial begin
        for(id=0;id<CASES;id=id+1) begin
            pfile=$sformatf("tests/case%0d_program.hex",id);
            ifile_name=$sformatf("tests/case%0d_initial.hex",id);
            efile=$sformatf("tests/case%0d_expected.hex",id);
            mfile=$sformatf("tests/case%0d_metrics.txt",id);
            $readmemh(pfile,prog);
            $readmemh(ifile_name,init_mem);
            $readmemh(efile,expect_mem);
            fd=$fopen(mfile,"r");
            if(fd==0) $fatal(1,"Missing metrics file %s",mfile);
            rc=$fscanf(fd,"%d %d %d %d %d %d %d",expected_fault,e_cycles,e_issued,e_lanes,e_requests,e_service,e_deferrals);
            $fclose(fd);
            if(rc!=7) $fatal(1,"Invalid metrics file %s",mfile);

            @(negedge clk); rst=1; start=0; imem_we=0; dmem_we=0;
            repeat(2) @(negedge clk);
            rst=0;
            for(i=0;i<IM;i=i+1) begin
                @(negedge clk); imem_we=1; imem_addr=i; imem_wdata=prog[i];
            end
            @(negedge clk); imem_we=0;
            for(i=0;i<DM;i=i+1) begin
                @(negedge clk); dmem_we=1; dmem_addr=i; dmem_wdata=init_mem[i];
            end
            @(negedge clk); dmem_we=0; start=1;
            @(negedge clk); start=0;
            count=0;
            while(!done && count<10000) begin
                @(negedge clk); count=count+1;
            end
            if(!done) $fatal(1,"Case %0d timed out",id);

            count=failures;
            if(fault !== (expected_fault != 0)) fail("Expected trap status differs");
            for(i=0;i<DM;i=i+1) begin
                dmem_raddr=i; #1;
                if(dmem_rdata !== expect_mem[i]) begin
                    $display("Expected memory[%0d]=%08x, got %08x",i,expect_mem[i],dmem_rdata);
                    fail("Memory value mismatch");
                end
            end
            if(cycles !== e_cycles) fail($sformatf("cycles expected %0d got %0d",e_cycles,cycles));
            if(issued !== e_issued) fail("issued mismatch");
            if(lane_slots !== e_lanes) fail("lane slots mismatch");
            if(memory_requests !== e_requests) fail("memory requests mismatch");
            if(memory_service_cycles !== e_service) fail("memory service cycle mismatch");
            if(bank_deferrals !== e_deferrals) fail("bank deferral mismatch");
            if(failures==count) begin
                passes=passes+1;
                $display("RTL PASS case=%0d cycles=%0d issued=%0d lane_slots=%0d memory_requests=%0d service_cycles=%0d bank_deferrals=%0d",id,cycles,issued,lane_slots,memory_requests,memory_service_cycles,bank_deferrals);
            end
        end
        $display("RTL TEST SUMMARY: %0d/%0d cases passed, %0d failures",passes,CASES,failures);
        if(failures>0) $fatal(1,"Validation failed");
        $finish;
    end
endmodule
