#!/usr/bin/env node
/**
 * Zero-Dependency HTTP Server & Interactive Web Workbench for AevumPay Guard
 * Launch: `node src/server.mjs` -> http://127.0.0.1:8795
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  fetchLiveAevumTelemetry,
  loadCompiledArtifact,
  simulateContractOnLiveAevumNode,
} from "./aevum_rpc.mjs";
import { AevumPayGuardEngine } from "./guard_engine.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "..", "public");

const MIME_MAP = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
};

export function createAevumGuardServer() {
  const engine = new AevumPayGuardEngine();
  const artifact = loadCompiledArtifact();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const route = url.pathname;

    const sendJson = (status, obj) => {
      const body = Buffer.from(JSON.stringify(obj), "utf8");
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      });
      res.end(body);
    };

    const readBody = () =>
      new Promise((resolve, reject) => {
        const chunks = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          if (!raw) return resolve({});
          try {
            resolve(JSON.parse(raw));
          } catch (err) {
            reject(err);
          }
        });
        req.on("error", reject);
      });

    try {
      if (req.method === "GET" && route === "/api/state") {
        return sendJson(200, {
          ok: true,
          state: engine.getSnapshot(),
          contractArtifact: {
            contractName: artifact.contractName,
            compilerVersion: artifact.compilerVersion,
            evmVersion: artifact.evmVersion,
            bytecodeSha256: artifact.bytecodeSha256,
            creationBytecode: artifact.bytecode,
            abi: artifact.abi,
          },
        });
      }

      if (req.method === "GET" && route === "/api/aevum/telemetry") {
        const wallet = url.searchParams.get("wallet") || "";
        const telemetry = await fetchLiveAevumTelemetry(wallet);
        return sendJson(200, { ok: true, telemetry });
      }

      if (req.method === "POST" && route === "/api/aevum/simulate-evm") {
        const body = await readBody();
        const sim = await simulateContractOnLiveAevumNode(body.merchantName || "OptiWave Photonics Ltd");
        return sendJson(200, { ok: true, simulation: sim });
      }

      if (req.method === "POST" && route === "/api/cop/check") {
        const body = await readBody();
        const result = engine.analyzePayeeAndPoisoning(body);
        return sendJson(200, { ok: true, result });
      }

      if (req.method === "POST" && route === "/api/payees/register") {
        const body = await readBody();
        const payee = engine.registerPayee(body);
        return sendJson(200, { ok: true, payee, state: engine.getSnapshot() });
      }

      if (req.method === "POST" && route === "/api/invoices/create") {
        const body = await readBody();
        const invoice = engine.createInvoice(body);
        return sendJson(200, { ok: true, invoice, state: engine.getSnapshot() });
      }

      if (req.method === "POST" && route === "/api/invoices/pay") {
        const body = await readBody();
        const outcome = engine.payInvoice(body);
        return sendJson(200, { ok: true, outcome, state: engine.getSnapshot() });
      }

      if (req.method === "POST" && route === "/api/invoices/release") {
        const body = await readBody();
        const outcome = engine.releaseEscrow(body);
        return sendJson(200, { ok: true, outcome, state: engine.getSnapshot() });
      }

      if (req.method === "POST" && route === "/api/invoices/refund") {
        const body = await readBody();
        const outcome = engine.refundEscrow(body);
        return sendJson(200, { ok: true, outcome, state: engine.getSnapshot() });
      }

      if (req.method === "POST" && route === "/api/agent/policy") {
        const body = await readBody();
        const policy = engine.configureAgentPolicy(body);
        return sendJson(200, { ok: true, policy, state: engine.getSnapshot() });
      }

      // Static frontend assets
      if (req.method === "GET") {
        const rel = route === "/" ? "index.html" : route.replace(/^\/+/, "");
        const filePath = path.resolve(PUBLIC_DIR, rel);
        if (filePath.startsWith(PUBLIC_DIR) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase();
          const data = fs.readFileSync(filePath);
          res.writeHead(200, {
            "Content-Type": MIME_MAP[ext] || "application/octet-stream",
            "Content-Length": data.length,
            "Cache-Control": "no-store",
          });
          return res.end(data);
        }
      }

      return sendJson(404, { ok: false, error: `Route not found: ${route}` });
    } catch (err) {
      return sendJson(400, { ok: false, error: err.message });
    }
  });

  return { server, engine };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 8795);
  const host = process.env.HOST || "127.0.0.1";
  const { server } = createAevumGuardServer();
  server.listen(port, host, () => {
    console.log("======================================================================");
    console.log("  AevumPay Guard — Stablecoin CoP, Escrow & AI Spend Studio (v1.0.0)");
    console.log(`  Local Demo Workbench : http://${host}:${port}`);
    console.log("  Target Chain         : QDay Aevum Testnet (Chain ID 44005 / 0xabe5)");
    console.log("  Settlement Token     : tUSD8 (0x456569838f1d43009A91ebA4263147Afd7233483)");
    console.log("======================================================================");
  });
}
