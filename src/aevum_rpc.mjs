/**
 * Zero-Dependency Ethereum Keccak-256, ABI Codec & Live QDay Aevum Testnet RPC Bridge.
 * Verified against live QDay Aevum Testnet:
 *   - RPC URL  : https://rpc-test.qday.info
 *   - Chain ID : 44005 (0xabe5)
 *   - tUSD8    : 0x456569838f1d43009A91ebA4263147Afd7233483 (6 decimals)
 */
import { execFile } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
dns.setDefaultResultOrder("ipv4first");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARTIFACT_PATH = path.resolve(__dirname, "..", "artifacts", "AevumPayGuard.json");

export const AEVUM_NETWORK = {
  chainName: "QDay Aevum Testnet",
  chainId: 44005,
  chainIdHex: "0xabe5",
  rpcUrl: process.env.AEVUM_RPC_URL || "https://rpc-test.qday.info",
  explorerUrl: "https://explorer-test.qday.info",
  faucetUrl: "https://faucet.qday.info/en",
  nativeCurrency: { name: "Testnet QDAY", symbol: "tQDAY", decimals: 18 },
  tUSD8: {
    address: "0x456569838f1d43009A91ebA4263147Afd7233483",
    symbol: "tUSD8",
    decimals: 6,
  },
};

// ============================================================================
// Pure JS Keccak-256 (Original Ethereum 0x01 domain padding, NOT NIST SHA3 0x06)
// ============================================================================

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

const ROTC = [
  1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14,
  27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44,
];

const PILN = [
  10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4,
  15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1,
];

const MASK64 = 0xffffffffffffffffn;

function rotl64(x, n) {
  const s = BigInt(n);
  return ((x << s) | (x >> (64n - s))) & MASK64;
}

function keccakF1600(state) {
  const bc = new Array(5).fill(0n);
  for (let round = 0; round < 24; round++) {
    for (let i = 0; i < 5; i++) {
      bc[i] = state[i] ^ state[i + 5] ^ state[i + 10] ^ state[i + 15] ^ state[i + 20];
    }
    for (let i = 0; i < 5; i++) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) state[j + i] ^= t;
    }
    let t = state[1];
    for (let i = 0; i < 24; i++) {
      const j = PILN[i];
      const tmp = state[j];
      state[j] = rotl64(t, ROTC[i]);
      t = tmp;
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i++) bc[i] = state[j + i];
      for (let i = 0; i < 5; i++) {
        state[j + i] ^= (~bc[(i + 1) % 5] & MASK64) & bc[(i + 2) % 5];
      }
    }
    state[0] ^= RC[round];
  }
}

export function keccak256Bytes(input) {
  const bytes =
    typeof input === "string"
      ? input.startsWith("0x")
        ? Buffer.from(input.slice(2), "hex")
        : Buffer.from(input, "utf8")
      : Buffer.from(input);

  const rate = 136; // (1600 - 512) / 8
  const paddedLen = Math.ceil((bytes.length + 1) / rate) * rate;
  const buf = Buffer.alloc(paddedLen, 0);
  bytes.copy(buf, 0);
  buf[bytes.length] ^= 0x01;
  buf[paddedLen - 1] ^= 0x80;

  const state = new Array(25).fill(0n);
  for (let offset = 0; offset < paddedLen; offset += rate) {
    for (let i = 0; i < 17; i++) {
      state[i] ^= buf.readBigUInt64LE(offset + i * 8);
    }
    keccakF1600(state);
  }

  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) {
    out.writeBigUInt64LE(state[i], i * 8);
  }
  return out;
}

export function keccak256Hex(input) {
  return "0x" + keccak256Bytes(input).toString("hex");
}

export function fnSelector(signature) {
  return "0x" + keccak256Bytes(Buffer.from(signature, "utf8")).subarray(0, 4).toString("hex");
}

// ============================================================================
// Minimal EVM ABI Encoder / Decoder
// ============================================================================

export function encodeUint256(val) {
  return BigInt(val).toString(16).padStart(64, "0");
}

export function encodeAddress(addr) {
  return String(addr).toLowerCase().replace(/^0x/, "").padStart(64, "0");
}

export function encodeBytes32(hex32) {
  return String(hex32).toLowerCase().replace(/^0x/, "").padEnd(64, "0").slice(0, 64);
}

export function encodeCall(signature, types, values) {
  const sel = fnSelector(signature).slice(2);
  const headParts = [];
  const tailParts = [];
  let dynamicOffset = types.length * 32;

  for (let i = 0; i < types.length; i++) {
    const t = types[i];
    const v = values[i];
    if (t === "address") {
      headParts.push(encodeAddress(v));
    } else if (t === "bool") {
      headParts.push(encodeUint256(v ? 1n : 0n));
    } else if (t.startsWith("uint")) {
      headParts.push(encodeUint256(BigInt(v)));
    } else if (t === "bytes32") {
      headParts.push(encodeBytes32(v));
    } else if (t === "string" || t === "bytes") {
      const raw =
        t === "string"
          ? Buffer.from(String(v), "utf8")
          : Buffer.from(String(v).replace(/^0x/, ""), "hex");
      headParts.push(encodeUint256(dynamicOffset));
      const lenWord = encodeUint256(raw.length);
      const paddedLen = Math.ceil(raw.length / 32) * 32;
      const bodyBuf = Buffer.alloc(paddedLen, 0);
      raw.copy(bodyBuf, 0);
      const tailChunk = lenWord + bodyBuf.toString("hex");
      tailParts.push(tailChunk);
      dynamicOffset += 32 + paddedLen;
    } else {
      throw new Error(`Unsupported ABI type: ${t}`);
    }
  }
  return "0x" + sel + headParts.join("") + tailParts.join("");
}

export function decodeAbiString(hexResult) {
  const clean = hexResult.replace(/^0x/, "");
  if (clean.length < 128) return "";
  const offset = Number(BigInt("0x" + clean.slice(0, 64))) * 2;
  const strLen = Number(BigInt("0x" + clean.slice(offset, offset + 64)));
  const strHex = clean.slice(offset + 64, offset + 64 + strLen * 2);
  return Buffer.from(strHex, "hex").toString("utf8");
}

export function formatUnits(rawBigInt, decimals = 6) {
  const b = BigInt(rawBigInt);
  const base = 10n ** BigInt(decimals);
  const whole = b / base;
  const frac = (b % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}.00`;
}

export function parseTusd8Units(humanAmount) {
  const [wholePart, fracPart = ""] = String(humanAmount).trim().split(".");
  const cleanFrac = (fracPart + "000000").slice(0, 6);
  return BigInt(wholePart || "0") * 1_000_000n + BigInt(cleanFrac);
}

export function loadCompiledArtifact() {
  return JSON.parse(fs.readFileSync(ARTIFACT_PATH, "utf8"));
}

// ============================================================================
// Live QDay Aevum Testnet JSON-RPC Client (Batch + Retry + Windows TLS Fallback)
// ============================================================================

async function postJsonWithResilience(url, payloadObj, timeoutMs = 10000) {
  const bodyStr = JSON.stringify(payloadObj);
  let lastErr;

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: bodyStr,
        signal: controller.signal,
      });
      clearTimeout(timer);
      return await resp.json();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      await new Promise((r) => setTimeout(r, 180 * (attempt + 1)));
    }
  }

  // Fallback for Windows environments with transient Node undici TLS resets (uses OS Schannel curl.exe)
  if (process.platform === "win32") {
    const { stdout } = await execFileAsync(
      "curl.exe",
      ["-sS", "--max-time", "12", "-H", "Content-Type: application/json", "-d", bodyStr, url],
      { timeout: 14000 }
    );
    return JSON.parse(stdout);
  }

  throw lastErr;
}

export async function aevumRpcCall(method, params = [], timeoutMs = 10000) {
  const json = await postJsonWithResilience(
    AEVUM_NETWORK.rpcUrl,
    { jsonrpc: "2.0", id: 1, method, params },
    timeoutMs
  );
  if (json.error) {
    throw new Error(`Aevum RPC Error (${json.error.code}): ${json.error.message}`);
  }
  return json.result;
}

export async function aevumRpcBatch(calls, timeoutMs = 12000) {
  const batchPayload = calls.map((c, idx) => ({
    jsonrpc: "2.0",
    id: idx + 1,
    method: c.method,
    params: c.params || [],
  }));
  const rawResp = await postJsonWithResilience(AEVUM_NETWORK.rpcUrl, batchPayload, timeoutMs);
  if (!Array.isArray(rawResp)) {
    // Fallback to sequential calls if an upstream proxy disables JSON-RPC batching
    const seq = [];
    for (const c of calls) {
      seq.push(await aevumRpcCall(c.method, c.params || [], timeoutMs));
    }
    return seq;
  }
  const byId = new Map(rawResp.map((item) => [item.id, item]));
  return batchPayload.map((req) => {
    const item = byId.get(req.id);
    if (!item || item.error) {
      throw new Error(`Aevum Batch RPC Error on ${req.method}: ${item?.error?.message || "missing"}`);
    }
    return item.result;
  });
}

export async function fetchLiveAevumTelemetry(walletAddress = "") {
  const tusd = AEVUM_NETWORK.tUSD8.address;
  const calls = [
    { method: "eth_chainId", params: [] },
    { method: "eth_blockNumber", params: [] },
    { method: "eth_gasPrice", params: [] },
    { method: "eth_call", params: [{ to: tusd, data: "0x313ce567" }, "latest"] },
    { method: "eth_call", params: [{ to: tusd, data: "0x95d89b41" }, "latest"] },
    { method: "eth_call", params: [{ to: tusd, data: "0x18160ddd" }, "latest"] },
  ];

  const hasWallet = Boolean(walletAddress && /^0x[0-9a-fA-F]{40}$/.test(walletAddress));
  if (hasWallet) {
    const balData = encodeCall("balanceOf(address)", ["address"], [walletAddress]);
    calls.push({ method: "eth_getBalance", params: [walletAddress, "latest"] });
    calls.push({ method: "eth_call", params: [{ to: tusd, data: balData }, "latest"] });
  }

  const results = await aevumRpcBatch(calls);
  const [chainIdHex, blockHex, gasPriceHex, decHex, symHex, supHex] = results;

  const decimals = Number(BigInt(decHex));
  const totalSupplyRaw = BigInt(supHex);

  let walletBalances = null;
  if (hasWallet) {
    const nativeHex = results[6];
    const tokenHex = results[7];
    walletBalances = {
      address: walletAddress,
      tQDAY: formatUnits(BigInt(nativeHex), 18),
      tUSD8: formatUnits(BigInt(tokenHex), decimals),
      rawTusd8: BigInt(tokenHex).toString(),
    };
  }

  return {
    online: true,
    rpcUrl: AEVUM_NETWORK.rpcUrl,
    chainId: Number(BigInt(chainIdHex)),
    chainIdHex,
    latestBlock: Number(BigInt(blockHex)),
    gasPriceGwei: formatUnits(BigInt(gasPriceHex), 9),
    tUSD8: {
      address: tusd,
      symbol: decodeAbiString(symHex),
      decimals,
      totalSupplyFormatted: formatUnits(totalSupplyRaw, decimals),
      totalSupplyRaw: totalSupplyRaw.toString(),
    },
    walletBalances,
  };
}

/**
 * Execute compiled `AevumPayGuard.sol` runtime bytecode directly inside the LIVE
 * QDay Aevum Testnet EVM node via `eth_call` stateOverride!
 */
export async function simulateContractOnLiveAevumNode(merchantName = "OptiWave Photonics Ltd") {
  const artifact = loadCompiledArtifact();
  const simTarget = "0x0000000000000000000000000000000000AE7001";
  const stateOverride = { [simTarget]: { code: artifact.deployedBytecode } };

  const diagData = fnSelector("networkDiagnostics()");
  const hashData = encodeCall("computeNameHash(string)", ["string"], [merchantName]);

  const [diagHex, onChainNameHash] = await aevumRpcBatch([
    { method: "eth_call", params: [{ to: simTarget, data: diagData }, "latest", stateOverride] },
    { method: "eth_call", params: [{ to: simTarget, data: hashData }, "latest", stateOverride] },
  ]);

  const raw = diagHex.replace(/^0x/, "");
  const liveChainId = Number(BigInt("0x" + raw.slice(0, 64)));
  const isAevumTestnet = BigInt("0x" + raw.slice(64, 128)) === 1n;
  const settlementStablecoin = "0x" + raw.slice(128 + 24, 192);
  const invoiceCounter = Number(BigInt("0x" + raw.slice(192, 256)));
  const localKeccak = keccak256Hex(merchantName);

  return {
    simulatedOnRpc: AEVUM_NETWORK.rpcUrl,
    ephemeralContractAddress: simTarget,
    runtimeBytecodeBytes: (artifact.deployedBytecode.length - 2) / 2,
    liveChainId,
    isAevumTestnet,
    settlementStablecoin,
    invoiceCounter,
    merchantName,
    onChainKeccakHash: onChainNameHash.toLowerCase(),
    localKeccakHash: localKeccak.toLowerCase(),
    keccakParityVerified: onChainNameHash.toLowerCase() === localKeccak.toLowerCase(),
  };
}
