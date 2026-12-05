#!/usr/bin/env node
/**
 *Deterministic Solidity Compiler Script for AevumPayGuard.sol
 * Compiles with `evmVersion: "paris"` for 100% opcode compatibility on CDK-based Aevum Testnet (Chain 44005).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function loadSolc() {
  const customPath = process.env.SOLC_MODULE_PATH;
  const req = createRequire(import.meta.url);
  if (customPath) return req(customPath);
  return req("solc");
}

const solc = loadSolc();
const contractPath = path.join(repoRoot, "contracts", "AevumPayGuard.sol");
const source = fs.readFileSync(contractPath, "utf8");

const input = {
  language: "Solidity",
  sources: {
    "AevumPayGuard.sol": { content: source },
  },
  settings: {
    evmVersion: "paris",
    optimizer: { enabled: true, runs: 200 },
    outputSelection: {
      "*": {
        "*": ["abi", "evm.bytecode.object", "evm.deployedBytecode.object"],
      },
    },
  },
};

const output = JSON.parse(solc.compile(JSON.stringify(input)));
const errors = output.errors || [];
for (const err of errors) {
  console.error(`[${err.severity.toUpperCase()}] ${err.formattedMessage}`);
}
if (errors.some((e) => e.severity === "error" || e.severity === "warning")) {
  process.exit(1);
}

const compiled = output.contracts["AevumPayGuard.sol"]["AevumPayGuard"];
const creationHex = "0x" + compiled.evm.bytecode.object;
const runtimeHex = "0x" + compiled.evm.deployedBytecode.object;

const artifact = {
  contractName: "AevumPayGuard",
  compilerVersion: solc.version(),
  evmVersion: "paris",
  networkTarget: {
    name: "QDay Aevum Testnet",
    chainId: 44005,
    chainIdHex: "0xabe5",
    rpcUrl: "https://rpc-test.qday.info",
    defaultStablecoin: "0x456569838f1d43009A91ebA4263147Afd7233483",
    stablecoinSymbol: "tUSD8",
    stablecoinDecimals: 6,
  },
  bytecodeSha256: crypto.createHash("sha256").update(creationHex).digest("hex"),
  abi: compiled.abi,
  bytecode: creationHex,
  deployedBytecode: runtimeHex,
};

const outPath = path.join(repoRoot, "artifacts", "AevumPayGuard.json");
fs.writeFileSync(outPath, JSON.stringify(artifact, null, 2) + "\n", "utf8");
console.log(
  JSON.stringify({
    status: "COMPILED_ZERO_WARNINGS",
    compiler: artifact.compilerVersion,
    abiEntries: artifact.abi.length,
    creationBytes: (creationHex.length - 2) / 2,
    runtimeBytes: (runtimeHex.length - 2) / 2,
    sha256: artifact.bytecodeSha256,
  })
);
