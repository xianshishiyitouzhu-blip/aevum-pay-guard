#!/usr/bin/env node
/**
 * Native AI Payment Assistant — Model Context Protocol (MCP) JSON-RPC 2.0 Stdio Server
 * Gives Claude Desktop, Cursor, and autonomous treasury agents safe, policy-capped access to
 * QDay Aevum Testnet (Chain 44005 / tUSD8) with mandatory Confirmation-of-Payee protection.
 */
import readline from "node:readline";
import {
  fetchLiveAevumTelemetry,
  simulateContractOnLiveAevumNode,
} from "./aevum_rpc.mjs";
import { AevumPayGuardEngine } from "./guard_engine.mjs";

const engine = new AevumPayGuardEngine();

const TOOLS = [
  {
    name: "aevum_network_telemetry",
    description:
      "Query live QDay Aevum Testnet RPC (Chain 44005 / 0xabe5) block height, gas price, official tUSD8 supply, and optional wallet balances.",
    inputSchema: {
      type: "object",
      properties: {
        walletAddress: {
          type: "string",
          description: "Optional 0x EVM address to query live tQDAY and tUSD8 (6 decimals) balances",
        },
      },
    },
    annotations: { title: "Live Aevum RPC Telemetry", readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "verify_confirmation_of_payee",
    description:
      "Run Confirmation-of-Payee (CoP) cryptographic name-hash check and vanity address-poisoning lookalike detection BEFORE paying.",
    inputSchema: {
      type: "object",
      required: ["recipientAddress", "expectedLegalName"],
      properties: {
        recipientAddress: { type: "string", description: "Candidate 0x recipient address" },
        expectedLegalName: { type: "string", description: "Expected supplier legal name (e.g. OptiWave Photonics Ltd)" },
      },
    },
    annotations: { title: "CoP & Address-Poisoning Guard", readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "simulate_guard_on_aevum_evm",
    description:
      "Execute compiled AevumPayGuard Solidity bytecode directly on the live QDay Aevum Testnet EVM node via eth_call stateOverride.",
    inputSchema: {
      type: "object",
      properties: {
        merchantName: { type: "string", default: "OptiWave Photonics Ltd" },
      },
    },
    annotations: { title: "Live Aevum EVM Bytecode Simulation", readOnlyHint: true, destructiveHint: false },
  },
  {
    name: "create_tusd8_invoice",
    description:
      "Create an audited tUSD8 commercial invoice (direct settlement or milestone escrow) with ABI-encoded Aevum Testnet calldata.",
    inputSchema: {
      type: "object",
      required: ["issuer", "amountTusd8", "memo"],
      properties: {
        issuer: { type: "string", description: "Registered payee 0x address" },
        amountTusd8: { type: "string", description: "Human-readable tUSD8 amount (e.g. '250.00')" },
        requiresEscrow: { type: "boolean", default: true },
        memo: { type: "string", description: "Purchase order / line-item reference" },
      },
    },
    annotations: { title: "Create tUSD8 Invoice", readOnlyHint: false, destructiveHint: false },
  },
  {
    name: "agent_pay_invoice_with_cop",
    description:
      "Execute an AI-agent-authorized tUSD8 payment enforcing both Confirmation-of-Payee and per-tx / daily treasury spend caps.",
    inputSchema: {
      type: "object",
      required: ["invoiceId", "payerAddress", "agentAddress", "expectedLegalName"],
      properties: {
        invoiceId: { type: "integer" },
        payerAddress: { type: "string", description: "Principal treasury 0x address" },
        agentAddress: { type: "string", description: "Authorized AI operator 0x address" },
        expectedLegalName: { type: "string", description: "Expected merchant legal entity name for CoP check" },
      },
    },
    annotations: { title: "Policy-Guarded AI Payment", readOnlyHint: false, destructiveHint: false },
  },
];

async function dispatchTool(name, args = {}) {
  if (name === "aevum_network_telemetry") {
    return await fetchLiveAevumTelemetry(args.walletAddress || "");
  }
  if (name === "verify_confirmation_of_payee") {
    return engine.analyzePayeeAndPoisoning({
      recipientAddress: args.recipientAddress,
      expectedLegalName: args.expectedLegalName,
    });
  }
  if (name === "simulate_guard_on_aevum_evm") {
    return await simulateContractOnLiveAevumNode(args.merchantName || "OptiWave Photonics Ltd");
  }
  if (name === "create_tusd8_invoice") {
    return engine.createInvoice({
      issuer: args.issuer,
      amountTusd8: args.amountTusd8,
      requiresEscrow: args.requiresEscrow ?? true,
      memo: args.memo || "",
    });
  }
  if (name === "agent_pay_invoice_with_cop") {
    return engine.payInvoice({
      invoiceId: args.invoiceId,
      payerAddress: args.payerAddress,
      agentAddress: args.agentAddress,
      expectedLegalName: args.expectedLegalName,
      viaAgent: true,
    });
  }
  throw new Error(`Unknown MCP tool: ${name}`);
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on("line", async (rawLine) => {
  const line = rawLine.trim();
  if (!line) return;

  let msg;
  try {
    msg = JSON.parse(line);
  } catch (err) {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: err.message } }) + "\n"
    );
    return;
  }

  if (msg.id === undefined || msg.id === null) return;

  try {
    if (msg.method === "initialize") {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: {
            protocolVersion: msg.params?.protocolVersion || "2024-11-05",
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "aevum-pay-guard-mcp", version: "1.0.0" },
          },
        }) + "\n"
      );
      return;
    }

    if (msg.method === "tools/list") {
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } }) + "\n");
      return;
    }

    if (msg.method === "tools/call") {
      try {
        const out = await dispatchTool(msg.params?.name, msg.params?.arguments || {});
        process.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], isError: false },
          }) + "\n"
        );
      } catch (toolErr) {
        process.stdout.write(
          JSON.stringify({
            jsonrpc: "2.0",
            id: msg.id,
            result: {
              content: [{ type: "text", text: JSON.stringify({ error: toolErr.message }) }],
              isError: true,
            },
          }) + "\n"
        );
      }
      return;
    }

    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32601, message: `Method not found: ${msg.method}` },
      }) + "\n"
    );
  } catch (fatal) {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32603, message: fatal.message } }) + "\n"
    );
  }
});
