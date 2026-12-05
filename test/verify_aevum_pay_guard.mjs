#!/usr/bin/env node
/**
 * End-to-End Automated Verification & Zero-Leak Gate for AevumPay Guard
 * Suites:
 *   [1/5] Compiled Solidity Artifact & Paris-EVM Bytecode Integrity
 *   [2/5] Live QDay Aevum Testnet RPC (Chain 44005 / tUSD8 6-decimal) + Remote EVM Bytecode Execution
 *   [3/5] Confirmation-of-Payee Poisoning Shield, Escrow Lifecycle & AI Spend Cap Engine
 *   [4/5] Native MCP JSON-RPC 2.0 Stdio AI Assistant Child-Process Suite
 *   [5/5] Web Workbench HTTP API, Frontend VM Syntax & Zero-Secret/Path Hygiene Gate
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import {
  AEVUM_NETWORK,
  fetchLiveAevumTelemetry,
  loadCompiledArtifact,
  simulateContractOnLiveAevumNode,
} from "../src/aevum_rpc.mjs";
import { AevumPayGuardEngine } from "../src/guard_engine.mjs";
import { createAevumGuardServer } from "../src/server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

async function suite1ArtifactIntegrity() {
  const artifact = loadCompiledArtifact();
  assert.equal(artifact.contractName, "AevumPayGuard");
  assert.equal(artifact.evmVersion, "paris");
  assert.ok(artifact.bytecode.startsWith("0x6080604052"), "Valid Solidity creation header");
  const computedSha = crypto.createHash("sha256").update(artifact.bytecode).digest("hex");
  assert.equal(computedSha, artifact.bytecodeSha256);
  const fnNames = artifact.abi.filter((x) => x.type === "function").map((x) => x.name);
  for (const reqFn of [
    "registerPayee",
    "verifyConfirmationOfPayee",
    "verifyPQKeyPreimage",
    "createInvoice",
    "payInvoiceWithCoP",
    "payInvoiceAsAgent",
    "releaseEscrow",
    "refundEscrow",
    "networkDiagnostics",
  ]) {
    assert.ok(fnNames.includes(reqFn), `Missing ABI function: ${reqFn}`);
  }
  return { abiFunctions: fnNames.length, runtimeBytes: (artifact.deployedBytecode.length - 2) / 2 };
}

async function suite2LiveAevumRpcAndRemoteEvm() {
  const telemetry = await fetchLiveAevumTelemetry("0x0000000000000000000000000000000000000001");
  assert.equal(telemetry.chainId, 44005);
  assert.equal(telemetry.chainIdHex.toLowerCase(), "0xabe5");
  assert.ok(telemetry.latestBlock > 4_800_000, `Unexpected block height: ${telemetry.latestBlock}`);
  assert.equal(telemetry.tUSD8.symbol, "tUSD8");
  assert.equal(telemetry.tUSD8.decimals, 6, "Official Aevum tUSD8 uses 6 decimals on-chain");

  const sim = await simulateContractOnLiveAevumNode("optiwave photonics ltd");
  assert.equal(sim.liveChainId, 44005);
  assert.equal(sim.isAevumTestnet, true);
  assert.equal(sim.settlementStablecoin.toLowerCase(), AEVUM_NETWORK.tUSD8.address.toLowerCase());
  assert.equal(sim.keccakParityVerified, true, "Local pure-JS Keccak-256 must match Aevum EVM keccak256");

  return {
    latestBlock: telemetry.latestBlock,
    tUsd8Supply: telemetry.tUSD8.totalSupplyFormatted,
    remoteEvmVerified: true,
  };
}

async function suite3GuardEngineWorkflows() {
  const eng = new AevumPayGuardEngine();
  const payer = "0x71C044E2b91882A3310dF9821E44c00912aB6601";
  const agent = "0xA19900B2c34419E880012F44d91200E331aC0402";

  // 1) Lookalike vanity address-poisoning detection
  const poisonCheck = eng.analyzePayeeAndPoisoning({
    recipientAddress: "0x8A4F91009912bc77004182e110aF9921c8009C21",
    expectedLegalName: "OptiWave Photonics Ltd",
  });
  assert.equal(poisonCheck.copOutcome, "BLOCKED_ADDRESS_POISONING");
  assert.equal(poisonCheck.safeToPay, false);
  assert.equal(poisonCheck.lookalikeWarnings.length, 1);

  // 2) Wrong expected name triggers atomic PayeeMismatchBlocked revert
  assert.throws(
    () =>
      eng.payInvoice({
        invoiceId: 1,
        payerAddress: payer,
        expectedLegalName: "Wrong Counterparty Corp",
      }),
    /PayeeMismatchBlocked/
  );

  // 3) Valid AI-agent-assisted escrow funding within per-tx (1500) & daily (3000) caps
  const funded = eng.payInvoice({
    invoiceId: 1, // 1250.00 tUSD8
    payerAddress: payer,
    agentAddress: agent,
    expectedLegalName: "OptiWave Photonics Ltd",
    viaAgent: true,
  });
  assert.equal(funded.invoice.status, "FundedEscrow");
  assert.equal(funded.onChainBundle.length, 2);

  // 4) Release escrow upon delivery confirmation
  const released = eng.releaseEscrow({ invoiceId: 1, callerAddress: payer });
  assert.equal(released.invoice.status, "Released");

  // 5) Over-per-tx-cap invoice blocked for AI agent (> 1500 tUSD8)
  const bigInv = eng.createInvoice({
    issuer: "0x8A4F91c0274B3E88d15F4cA019B2e77D00419C21",
    designatedPayer: payer,
    amountTusd8: "1900.00",
    requiresEscrow: true,
    memo: "Oversized PO",
  });
  assert.throws(
    () =>
      eng.payInvoice({
        invoiceId: bigInv.invoiceId,
        payerAddress: payer,
        agentAddress: agent,
        expectedLegalName: "OptiWave Photonics Ltd",
        viaAgent: true,
      }),
    /EXCEEDS_PER_TX_CAP/
  );

  // 6) Human payer funds & later refunds expired escrow
  eng.payInvoice({
    invoiceId: bigInv.invoiceId,
    payerAddress: payer,
    expectedLegalName: "OptiWave Photonics Ltd",
    viaAgent: false,
  });
  const refunded = eng.refundEscrow({ invoiceId: bigInv.invoiceId, callerAddress: payer, forceExpired: true });
  assert.equal(refunded.invoice.status, "Refunded");

  return { workflowsVerified: 6 };
}

async function suite4McpStdioServer() {
  const mcpPath = path.join(REPO_ROOT, "src", "mcp_server.mjs");
  const child = spawn(process.execPath, [mcpPath], { stdio: ["pipe", "pipe", "pipe"] });

  const responses = [];
  let buf = "";
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (line) responses.push(JSON.parse(line));
    }
  });

  const send = (obj) => child.stdin.write(JSON.stringify(obj) + "\n");
  const waitCount = async (n) => {
    const t0 = Date.now();
    while (responses.length < n) {
      if (Date.now() - t0 > 12000) throw new Error("MCP response timeout");
      await new Promise((r) => setTimeout(r, 30));
    }
  };

  try {
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    await waitCount(1);
    assert.equal(responses[0].result.serverInfo.name, "aevum-pay-guard-mcp");

    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    await waitCount(2);
    assert.equal(responses[1].result.tools.length, 5);

    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "verify_confirmation_of_payee",
        arguments: {
          recipientAddress: "0x8A4F91009912bc77004182e110aF9921c8009C21",
          expectedLegalName: "OptiWave Photonics Ltd",
        },
      },
    });
    await waitCount(3);
    const parsed = JSON.parse(responses[2].result.content[0].text);
    assert.equal(parsed.copOutcome, "BLOCKED_ADDRESS_POISONING");
    return { mcpTools: 5, stdioVerified: true };
  } finally {
    child.kill();
  }
}

async function suite5HttpUiAndZeroLeakScan() {
  // Frontend JS syntax verification
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "public", "app.js"), "utf8");
  new vm.Script(appJs, { filename: "public/app.js" });

  // Live HTTP API test
  const { server } = createAevumGuardServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  try {
    const rHtml = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(rHtml.status, 200);
    const html = await rHtml.text();
    assert.ok(html.includes("AevumPay Guard"));

    const rState = await fetch(`http://127.0.0.1:${port}/api/state`);
    const stJson = await rState.json();
    assert.equal(stJson.ok, true);
    assert.equal(stJson.state.network.chainId, 44005);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // Recursive zero-secret / zero-local-path / pure-English scan across entire repo
  const forbidden = [
    /[A-Za-z]:[\\/]+Users[\\/]+/i,
    new RegExp("anti" + "gravity", "i"),
    /trac1[0-9a-z]{30,}/,
    /sk_(?:live|test)_[0-9a-zA-Z]+/,
    new RegExp("\\{TO" + "DO\\}|TO" + "DO:"),
    /[\u4e00-\u9fff]/,
  ];

  let scanned = 0;
  const selfPath = fileURLToPath(import.meta.url);
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (path.resolve(full) !== path.resolve(selfPath)) {
        const txt = fs.readFileSync(full, "utf8");
        for (const rx of forbidden) {
          if (rx.test(txt)) {
            throw new Error(`Hygiene violation (${rx}) in ${path.relative(REPO_ROOT, full)}`);
          }
        }
        scanned++;
      }
    }
  }
  walk(REPO_ROOT);
  return { httpRoutes: "PASS", frontendJsSyntax: "PASS", filesScannedClean: scanned };
}

const s1 = await suite1ArtifactIntegrity();
const s2 = await suite2LiveAevumRpcAndRemoteEvm();
const s3 = await suite3GuardEngineWorkflows();
const s4 = await suite4McpStdioServer();
const s5 = await suite5HttpUiAndZeroLeakScan();

console.log(
  JSON.stringify(
    {
      overall: "ALL_5_SUITES_PASSED",
      suite1_solidity: s1,
      suite2_live_aevum_rpc: s2,
      suite3_guard_workflows: s3,
      suite4_mcp_assistant: s4,
      suite5_http_and_hygiene: s5,
    },
    null,
    2
  )
);
