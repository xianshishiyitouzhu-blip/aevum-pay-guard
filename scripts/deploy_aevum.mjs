#!/usr/bin/env node
/**
 * One-Command Deployment Helper for QDay Aevum Testnet (Chain ID 44005 / 0xabe5).
 * Supports either:
 *   1. Zero-key Browser Wallet Deployment via `npm start` -> "Deploy AevumPayGuard via Wallet" button
 *   2. Standard Hardhat / Foundry / Viem CLI broadcast once funded via https://faucet.qday.info/en
 */
import { AEVUM_NETWORK, fetchLiveAevumTelemetry, loadCompiledArtifact } from "../src/aevum_rpc.mjs";

const artifact = loadCompiledArtifact();
const telemetry = await fetchLiveAevumTelemetry();

console.log(
  JSON.stringify(
    {
      network: AEVUM_NETWORK.chainName,
      chainId: telemetry.chainId,
      chainIdHex: telemetry.chainIdHex,
      latestBlock: telemetry.latestBlock,
      officialTusd8: telemetry.tUSD8,
      faucet: AEVUM_NETWORK.faucetUrl,
      compiledContract: {
        name: artifact.contractName,
        compiler: artifact.compilerVersion,
        evmVersion: artifact.evmVersion,
        creationBytes: (artifact.bytecode.length - 2) / 2,
        constructorArgDefaultTusd8: "0x" + "0".repeat(64),
      },
      foundryDeployCommand:
        "forge create contracts/AevumPayGuard.sol:AevumPayGuard --rpc-url https://rpc-test.qday.info --chain-id 44005 --evm-version paris --constructor-args 0x0000000000000000000000000000000000000000 --private-key $AEVUM_DEPLOYER_PRIVATE_KEY",
      browserDeployCommand:
        "npm start  # Open http://127.0.0.1:8795 and click 'Deploy AevumPayGuard via Wallet' in MetaMask",
    },
    null,
    2
  )
);
