// Configurable 32-bit SIMT compute core. This is an educational accelerator,
// not an implementation of a commercial GPU ISA.
module simt_core #(
    parameter integer LANES = 8,
    parameter integer WARPS = 2,
    parameter integer REG_COUNT = 16,
    parameter integer IMEM_WORDS = 64,
    parameter integer DMEM_WORDS = 256,
    parameter integer BANKS = 8,
    parameter integer MASK_DEPTH = 4
) (
    input  logic clk, rst, start,
    output logic running, done, fault,
    input  logic imem_we,
    input  logic [$clog2(IMEM_WORDS)-1:0] imem_addr,
    input  logic [31:0] imem_wdata,
    input  logic dmem_we,
    input  logic [$clog2(DMEM_WORDS)-1:0] dmem_addr,
    input  logic [31:0] dmem_wdata,
    input  logic [$clog2(DMEM_WORDS)-1:0] dmem_raddr,
    output logic [31:0] dmem_rdata,
    output logic [63:0] cycles, issued, lane_slots,
    output logic [63:0] memory_requests, memory_service_cycles,
    output logic [63:0] bank_deferrals
);
    localparam logic [3:0] NOP=0, MOVI=1, TID=2, ADD=3,
       MUL=4, XOR_OP=5, AND_OP=6, SLT=7, ADDI=8,
       LD=9, ST=10, MASK_PUSH=11, MASK_ELSE=12, MASK_POP=13,
       OR_OP=14, HALT=15;

    logic [31:0] imem [0:IMEM_WORDS-1];
    // Physical bank mapping: word address modulo BANKS.
    logic [31:0] dmem [0:BANKS-1][0:(DMEM_WORDS+BANKS-1)/BANKS-1];
    logic [31:0] rf [0:WARPS-1][0:LANES-1][0:REG_COUNT-1];
    integer pc [0:WARPS-1];
    logic [LANES-1:0] active [0:WARPS-1];
    logic [LANES-1:0] parent_mask [0:WARPS-1][0:MASK_DEPTH-1];
    logic [LANES-1:0] predicate_mask [0:WARPS-1][0:MASK_DEPTH-1];
    integer depth [0:WARPS-1];
    logic [WARPS-1:0] halted, waiting;
    integer rr;

    // Memory engine captures all addresses and store values at issue time.
    // One request per physical bank per cycle; collisions defer later lanes.
    logic mem_busy, mem_store;
    integer mem_owner, mem_dest;
    logic [LANES-1:0] mem_pending;
    integer mem_word [0:LANES-1];
    logic [31:0] mem_value [0:LANES-1];

    integer candidate, k, idx;
    logic [31:0] instr;
    logic [3:0] op, rd, rs1, rs2;
    logic signed [31:0] imm;

    // Skip halted/waiting warps and memory instructions if the engine is busy.
    always_comb begin
        candidate = -1;
        idx = 0;
        for (k=0; k<WARPS; k=k+1) begin
            idx = (rr+k) % WARPS;
            if (candidate == -1 && !halted[idx] && !waiting[idx]) begin
                if (pc[idx] >= 0 && pc[idx] < IMEM_WORDS) begin
                    if (!mem_busy || ((imem[pc[idx]][31:28] != LD) &&
                        (imem[pc[idx]][31:28] != ST)))
                        candidate = idx;
                end else candidate = idx; // Trap out-of-bounds fetch.
            end
        end
        instr = 32'hf0000000;
        if (candidate >= 0 && pc[candidate] >= 0 && pc[candidate] < IMEM_WORDS)
            instr = imem[pc[candidate]];
        op = instr[31:28]; rd = instr[27:24];
        rs1 = instr[23:20]; rs2 = instr[19:16];
        imm = {{16{instr[15]}},instr[15:0]};
    end

    always_comb begin
        dmem_rdata = dmem[dmem_raddr % BANKS][dmem_raddr / BANKS];
    end

    integer w, l, r, s;
    integer addr, b, pending_count, served_count, active_count;
    logic [BANKS-1:0] used;
    logic [LANES-1:0] next_pending, pred;
    logic issue_fault;

    // Sequential execution, with independent memory service and warp issue.
    always @(posedge clk) begin
        if (rst) begin
            running <= 0; done <= 0; fault <= 0;
            cycles <= 0; issued <= 0; lane_slots <= 0;
            memory_requests <= 0; memory_service_cycles <= 0;
            bank_deferrals <= 0;
            halted <= '0; waiting <= '0; rr <= 0;
            mem_busy <= 0; mem_store <= 0; mem_pending <= '0;
            mem_owner <= 0; mem_dest <= 0;
            for (w=0; w<WARPS; w=w+1) begin
                pc[w] <= 0; active[w] <= '1; depth[w] <= 0;
                for (s=0; s<MASK_DEPTH; s=s+1) begin
                    parent_mask[w][s] <= '0; predicate_mask[w][s] <= '0;
                end
                for (l=0; l<LANES; l=l+1)
                    for (r=0; r<REG_COUNT; r=r+1) rf[w][l][r] <= 0;
            end
        end else if (!running) begin
            if (imem_we) imem[imem_addr] <= imem_wdata;
            if (dmem_we) dmem[dmem_addr % BANKS][dmem_addr / BANKS] <= dmem_wdata;
            if (start) begin
                running <= 1; done <= 0; fault <= 0;
                cycles <= 0; issued <= 0; lane_slots <= 0;
                memory_requests <= 0; memory_service_cycles <= 0;
                bank_deferrals <= 0; waiting <= '0; halted <= '0;
                rr <= 0; mem_busy <= 0; mem_pending <= '0;
                for (w=0; w<WARPS; w=w+1) begin
                    pc[w] <= 0; active[w] <= '1; depth[w] <= 0;
                    for (l=0; l<LANES; l=l+1)
                        for (r=0; r<REG_COUNT; r=r+1) rf[w][l][r] <= 0;
                end
            end
        end else begin
            cycles <= cycles + 1;

            // Bank arbitration and memory completion.
            if (mem_busy) begin
                next_pending = mem_pending; used = '0;
                served_count = 0; pending_count = 0;
                for (l=0; l<LANES; l=l+1) begin
                    if (mem_pending[l]) begin
                        pending_count = pending_count + 1;
                        b = mem_word[l] % BANKS;
                        if (!used[b]) begin
                            used[b] = 1; served_count = served_count+1;
                            if (mem_store)
                                dmem[b][mem_word[l]/BANKS] <= mem_value[l];
                            else
                                rf[mem_owner][l][mem_dest] <= dmem[b][mem_word[l]/BANKS];
                            next_pending[l] = 0;
                        end
                    end
                end
                mem_pending <= next_pending;
                memory_service_cycles <= memory_service_cycles + 1;
                bank_deferrals <= bank_deferrals + (pending_count - served_count);
                if (next_pending == '0) begin
                    mem_busy <= 0;
                    waiting[mem_owner] <= 0;
                end
            end

            if (candidate >= 0) begin
                w = candidate;
                issue_fault = 0;
                pred = '0;
                active_count = 0;
                for (l=0; l<LANES; l=l+1) begin
                    if (active[w][l]) active_count = active_count+1;
                    if (rf[w][l][rs1] != 0) pred[l] = 1;
                end
                if (pc[w] < 0 || pc[w] >= IMEM_WORDS) issue_fault = 1;
                if (op == MASK_PUSH && depth[w] >= MASK_DEPTH) issue_fault = 1;
                if ((op == MASK_ELSE || op == MASK_POP) && depth[w] <= 0) issue_fault = 1;
                if (op == HALT && depth[w] != 0) issue_fault = 1;
                if (op == LD || op == ST) begin
                    for (l=0; l<LANES; l=l+1) begin
                        addr = $signed(rf[w][l][rs1]) + imm;
                        if (active[w][l] && (addr < 0 || addr >= DMEM_WORDS)) issue_fault = 1;
                    end
                end

                if (issue_fault) begin
                    fault <= 1; running <= 0; done <= 1;
                    mem_busy <= 0;
                end else begin
                    issued <= issued+1;
                    lane_slots <= lane_slots + active_count;
                    rr <= (w+1) % WARPS;
                    pc[w] <= pc[w]+1;
                    case (op)
                        HALT: halted[w] <= 1;
                        MASK_PUSH: begin
                            parent_mask[w][depth[w]] <= active[w];
                            predicate_mask[w][depth[w]] <= pred;
                            active[w] <= active[w] & pred;
                            depth[w] <= depth[w]+1;
                        end
                        MASK_ELSE: active[w] <= parent_mask[w][depth[w]-1] & ~predicate_mask[w][depth[w]-1];
                        MASK_POP: begin
                            active[w] <= parent_mask[w][depth[w]-1];
                            depth[w] <= depth[w]-1;
                        end
                        LD, ST: begin
                            if (active[w] != '0) begin
                                mem_busy <= 1; mem_store <= (op==ST);
                                mem_owner <= w; mem_dest <= rd;
                                mem_pending <= active[w]; waiting[w] <= 1;
                                memory_requests <= memory_requests+active_count;
                                for (l=0; l<LANES; l=l+1) begin
                                    mem_word[l] <= $signed(rf[w][l][rs1]) + imm;
                                    mem_value[l] <= rf[w][l][rs2];
                                end
                            end
                        end
                        default: begin
                            for (l=0; l<LANES; l=l+1) if (active[w][l]) begin
                                case (op)
                                    MOVI: rf[w][l][rd] <= imm;
                                    TID: rf[w][l][rd] <= w*LANES+l;
                                    ADD: rf[w][l][rd] <= rf[w][l][rs1]+rf[w][l][rs2];
                                    MUL: rf[w][l][rd] <= rf[w][l][rs1]*rf[w][l][rs2];
                                    XOR_OP: rf[w][l][rd] <= rf[w][l][rs1]^rf[w][l][rs2];
                                    AND_OP: rf[w][l][rd] <= rf[w][l][rs1]&rf[w][l][rs2];
                                    OR_OP: rf[w][l][rd] <= rf[w][l][rs1]|rf[w][l][rs2];
                                    SLT: rf[w][l][rd] <= ($signed(rf[w][l][rs1]) < $signed(rf[w][l][rs2])) ? 32'd1 : 32'd0;
                                    ADDI: rf[w][l][rd] <= rf[w][l][rs1]+imm;
                                    default: ; // NOP
                                endcase
                            end
                        end
                    endcase
                end
            end
            if ((&halted) && !mem_busy) begin
                running <= 0; done <= 1;
            end
        end
    end

    initial begin
        if (REG_COUNT != 16) $fatal(1,"Version 1 requires 16 registers per lane");
        if (LANES<1 || WARPS<1 || BANKS<1 || MASK_DEPTH<1) $fatal(1,"Invalid configuration");
    end
endmodule
