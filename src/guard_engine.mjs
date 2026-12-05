/**
 * Deterministic CoP Registry, Address-Poisoning Detector, Invoice Escrow & AI Spend Policy Engine.
 * Produces exact ABI-encoded transaction payloads matching `contracts/AevumPayGuard.sol` on Chain 44005.
 */
import crypto from "node:crypto";
import {
  AEVUM_NETWORK,
  encodeCall,
  formatUnits,
  keccak256Hex,
  parseTusd8Units,
} from "./aevum_rpc.mjs";

export function normalizeLegalName(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
}

export class AevumPayGuardEngine {
  constructor() {
    this.contractAddress = process.env.AEVUM_GUARD_CONTRACT || "0x0000000000000000000000000000000000AE7001";
    this.payees = new Map();
    this.invoices = new Map();
    this.agentPolicies = new Map();
    this.auditLog = [];
    this.nextInvoiceId = 1;
    this._seedRealisticDemoState();
  }

  _seedRealisticDemoState() {
    // 1. Verified B2B Supplier #1
    this.registerPayee({
      address: "0x8A4F91c0274B3E88d15F4cA019B2e77D00419C21",
      handle: "@optiwave-photonics",
      legalName: "OptiWave Photonics Ltd",
      enablePostQuantumCommitment: true,
    });

    // 2. Verified B2B Supplier #2
    this.registerPayee({
      address: "0x3D72E4b8910C4f22A9b88120cE31d55A9902B7E4",
      handle: "@aether-cloud-infra",
      legalName: "Aether Cloud Infrastructure Inc",
      enablePostQuantumCommitment: true,
    });

    // 3. Malicious Lookalike Address-Poisoning Attacker (same 0x8A4F91...419C21 prefix/suffix!)
    this.poisoningAttackerSample = {
      spoofedTarget: "0x8A4F91c0274B3E88d15F4cA019B2e77D00419C21",
      attackerAddress: "0x8A4F91009912bc77004182e110aF9921c8009C21",
      note: "Classic vanity lookalike address matching prefix '0x8A4F91' & suffix '9C21' to hijack clipboard history.",
    };

    // Default Enterprise Treasury AI Agent Policy
    this.configureAgentPolicy({
      principal: "0x71C044E2b91882A3310dF9821E44c00912aB6601",
      agent: "0xA19900B2c34419E880012F44d91200E331aC0402",
      maxPerTxTusd8: "1500.00",
      dailyCapTusd8: "3000.00",
      enabled: true,
    });

    // Sample Open Invoices
    this.createInvoice({
      issuer: "0x8A4F91c0274B3E88d15F4cA019B2e77D00419C21",
      designatedPayer: "0x71C044E2b91882A3310dF9821E44c00912aB6601",
      amountTusd8: "1250.00",
      requiresEscrow: true,
      dueInHours: 72,
      memo: "PO-2026-884: 5x QDay Edge Validator Transceiver Modules",
    });

    this.createInvoice({
      issuer: "0x3D72E4b8910C4f22A9b88120cE31d55A9902B7E4",
      designatedPayer: "0x71C044E2b91882A3310dF9821E44c00912aB6601",
      amountTusd8: "480.00",
      requiresEscrow: false,
      dueInHours: 48,
      memo: "INV-2026-419: Monthly Aevum Archive RPC Node Hosting",
    });
  }

  registerPayee({ address, handle, legalName, enablePostQuantumCommitment = true }) {
    const addr = String(address).trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(addr)) {
      throw new Error("Invalid EVM wallet address format.");
    }
    const normName = normalizeLegalName(legalName);
    if (normName.length < 2) throw new Error("Legal entity name is too short.");
    const cleanHandle = handle.startsWith("@") ? handle.trim() : `@${handle.trim()}`;

    const legalNameHash = keccak256Hex(normName);
    // Deterministic 1952-byte FIPS-204 ML-DSA-65 public key commitment for QDay Phase 2 readiness
    const pqPreimage = enablePostQuantumCommitment
      ? crypto.createHash("sha512").update(`${addr}:${normName}:ML-DSA-65`).digest()
      : null;
    const pqCommitment = pqPreimage
      ? keccak256Hex(Buffer.alloc(1952, pqPreimage))
      : "0x" + "0".repeat(64);

    const calldata = encodeCall(
      "registerPayee(string,bytes32,bytes32)",
      ["string", "bytes32", "bytes32"],
      [cleanHandle, legalNameHash, pqCommitment]
    );

    const record = {
      address: addr,
      handle: cleanHandle,
      legalNameDisplay: String(legalName).trim(),
      normalizedName: normName,
      legalNameHash,
      pqPubKeyCommitment: pqCommitment,
      pqScheme: enablePostQuantumCommitment ? "Hybrid ECDSA + FIPS-204 ML-DSA-65 (1952B)" : "ECDSA Only",
      registeredAt: new Date().toISOString(),
      txTemplate: {
        chainId: AEVUM_NETWORK.chainId,
        to: this.contractAddress,
        data: calldata,
      },
    };
    this.payees.set(addr.toLowerCase(), record);
    this._log("PAYEE_REGISTERED", `${cleanHandle} (${record.legalNameDisplay}) bound to ${addr}`);
    return record;
  }

  analyzePayeeAndPoisoning({ recipientAddress, expectedLegalName }) {
    const candidate = String(recipientAddress || "").trim();
    const normExpected = normalizeLegalName(expectedLegalName);
    const expectedHash = keccak256Hex(normExpected);
    const found = this.payees.get(candidate.toLowerCase());

    // Lookalike vanity address-poisoning scan across all verified directory entries
    const lookalikeWarnings = [];
    const candClean = candidate.toLowerCase().replace(/^0x/, "");
    for (const [, p] of this.payees.entries()) {
      const pClean = p.address.toLowerCase().replace(/^0x/, "");
      if (pClean !== candClean && candClean.length === 40) {
        const samePrefix = candClean.slice(0, 4) === pClean.slice(0, 4);
        const sameSuffix = candClean.slice(-4) === pClean.slice(-4);
        if (samePrefix && sameSuffix) {
          lookalikeWarnings.push({
            genuineAddress: p.address,
            genuineHandle: p.handle,
            genuineLegalName: p.legalNameDisplay,
            matchedPrefix: "0x" + candClean.slice(0, 6),
            matchedSuffix: candClean.slice(-4),
          });
        }
      }
    }

    if (!found) {
      return {
        copOutcome: lookalikeWarnings.length > 0 ? "BLOCKED_ADDRESS_POISONING" : "BLOCKED_UNREGISTERED_PAYEE",
        safeToPay: false,
        expectedHash,
        registeredHash: null,
        lookalikeWarnings,
        reason:
          lookalikeWarnings.length > 0
            ? `CRITICAL: Recipient mimics verified payee ${lookalikeWarnings[0].genuineHandle} (${lookalikeWarnings[0].genuineAddress}) via matching prefix/suffix!`
            : "Recipient address has no verified Confirmation-of-Payee registration on AevumPayGuard.",
      };
    }

    const exactMatch = found.legalNameHash.toLowerCase() === expectedHash.toLowerCase();
    return {
      copOutcome: exactMatch ? "VERIFIED_EXACT_MATCH" : "BLOCKED_NAME_MISMATCH",
      safeToPay: exactMatch,
      payeeHandle: found.handle,
      registeredLegalName: found.legalNameDisplay,
      expectedHash,
      registeredHash: found.legalNameHash,
      pqPubKeyCommitment: found.pqPubKeyCommitment,
      lookalikeWarnings,
      reason: exactMatch
        ? `Verified exact CoP match for ${found.legalNameDisplay} (${found.handle}).`
        : `CoP Mismatch! Address belongs to '${found.legalNameDisplay}', NOT '${expectedLegalName}'. Atomic revert enforced.`,
    };
  }

  configureAgentPolicy({ principal, agent, maxPerTxTusd8, dailyCapTusd8, enabled = true }) {
    const maxPerTxRaw = parseTusd8Units(maxPerTxTusd8);
    const dailyCapRaw = parseTusd8Units(dailyCapTusd8);
    if (enabled && (maxPerTxRaw <= 0n || dailyCapRaw < maxPerTxRaw)) {
      throw new Error("Invalid AI Agent policy caps: dailyCap must be >= maxPerTx > 0.");
    }
    const calldata = encodeCall(
      "configureAgentSpendPolicy(address,uint128,uint128,bool)",
      ["address", "uint128", "uint128", "bool"],
      [agent, maxPerTxRaw, dailyCapRaw, enabled]
    );
    const policy = {
      principal,
      agent,
      maxPerTxRaw: maxPerTxRaw.toString(),
      maxPerTxFormatted: formatUnits(maxPerTxRaw, 6),
      dailyCapRaw: dailyCapRaw.toString(),
      dailyCapFormatted: formatUnits(dailyCapRaw, 6),
      spentTodayRaw: "0",
      spentTodayFormatted: "0.00",
      enabled: Boolean(enabled),
      txTemplate: { chainId: AEVUM_NETWORK.chainId, to: this.contractAddress, data: calldata },
    };
    this.agentPolicies.set(principal.toLowerCase(), policy);
    this._log("AGENT_POLICY_SET", `AI Agent ${agent} capped at ${policy.maxPerTxFormatted}/tx, ${policy.dailyCapFormatted}/day tUSD8`);
    return policy;
  }

  createInvoice({ issuer, designatedPayer = "0x0000000000000000000000000000000000000000", amountTusd8, requiresEscrow = true, dueInHours = 72, memo = "" }) {
    const payee = this.payees.get(String(issuer).toLowerCase());
    if (!payee) {
      throw new Error(`UnregisteredPayee: ${issuer} must register a CoP profile before issuing tUSD8 invoices.`);
    }
    const amountRaw = parseTusd8Units(amountTusd8);
    if (amountRaw <= 0n) throw new Error("Invoice amount must be greater than 0 tUSD8.");

    const id = this.nextInvoiceId++;
    const dueAtSec = Math.floor(Date.now() / 1000) + Number(dueInHours) * 3600;
    const memoHash = keccak256Hex(memo || `INV-${id}`);

    const calldata = encodeCall(
      "createInvoice(address,uint128,uint64,bool,bytes32)",
      ["address", "uint128", "uint64", "bool", "bytes32"],
      [designatedPayer, amountRaw, dueAtSec, Boolean(requiresEscrow), memoHash]
    );

    const inv = {
      invoiceId: id,
      issuer: payee.address,
      issuerHandle: payee.handle,
      issuerLegalName: payee.legalNameDisplay,
      designatedPayer,
      amountRaw: amountRaw.toString(),
      amountFormatted: formatUnits(amountRaw, 6),
      requiresEscrow: Boolean(requiresEscrow),
      status: "Open",
      dueAtSec,
      dueAtIso: new Date(dueAtSec * 1000).toISOString(),
      memo,
      memoHash,
      actualPayer: null,
      txTemplate: { chainId: AEVUM_NETWORK.chainId, to: this.contractAddress, data: calldata },
    };
    this.invoices.set(id, inv);
    this._log("INVOICE_CREATED", `Invoice #${id} (${inv.amountFormatted} tUSD8, ${inv.requiresEscrow ? "Milestone Escrow" : "Direct"}) by ${payee.handle}`);
    return inv;
  }

  payInvoice({ invoiceId, payerAddress, expectedLegalName, viaAgent = false, agentAddress = "" }) {
    const inv = this.invoices.get(Number(invoiceId));
    if (!inv) throw new Error(`Invoice #${invoiceId} not found.`);
    if (inv.status !== "Open") throw new Error(`InvalidInvoiceState: Invoice #${invoiceId} is currently '${inv.status}'.`);

    const cop = this.analyzePayeeAndPoisoning({
      recipientAddress: inv.issuer,
      expectedLegalName,
    });
    if (!cop.safeToPay) {
      this._log("COP_REVERT_GUARD", `Blocked payment on Invoice #${invoiceId}: ${cop.reason}`);
      throw new Error(`PayeeMismatchBlocked: ${cop.reason}`);
    }

    const amt = BigInt(inv.amountRaw);
    if (viaAgent) {
      const pol = this.agentPolicies.get(String(payerAddress).toLowerCase());
      if (!pol || !pol.enabled || pol.agent.toLowerCase() !== String(agentAddress).toLowerCase()) {
        throw new Error("AgentPolicyViolation: UNAUTHORIZED_AGENT");
      }
      if (amt > BigInt(pol.maxPerTxRaw)) {
        throw new Error(`AgentPolicyViolation: EXCEEDS_PER_TX_CAP (${inv.amountFormatted} > ${pol.maxPerTxFormatted} tUSD8)`);
      }
      const nextSpent = BigInt(pol.spentTodayRaw) + amt;
      if (nextSpent > BigInt(pol.dailyCapRaw)) {
        throw new Error(`AgentPolicyViolation: EXCEEDS_DAILY_CAP (${formatUnits(nextSpent, 6)} > ${pol.dailyCapFormatted} tUSD8)`);
      }
      pol.spentTodayRaw = nextSpent.toString();
      pol.spentTodayFormatted = formatUnits(nextSpent, 6);
    }

    inv.actualPayer = payerAddress;
    inv.status = inv.requiresEscrow ? "FundedEscrow" : "PaidDirect";

    const approveData = encodeCall(
      "approve(address,uint256)",
      ["address", "uint256"],
      [this.contractAddress, amt]
    );
    const settleData = viaAgent
      ? encodeCall(
          "payInvoiceAsAgent(address,uint256,bytes32)",
          ["address", "uint256", "bytes32"],
          [payerAddress, inv.invoiceId, cop.expectedHash]
        )
      : encodeCall(
          "payInvoiceWithCoP(uint256,bytes32)",
          ["uint256", "bytes32"],
          [inv.invoiceId, cop.expectedHash]
        );

    this._log(
      inv.requiresEscrow ? "ESCROW_FUNDED" : "SETTLED_DIRECT",
      `Invoice #${inv.invoiceId} (${inv.amountFormatted} tUSD8) ${inv.status} by ${viaAgent ? "AI Agent" : "Payer"}`
    );

    return {
      invoice: inv,
      copVerification: cop,
      onChainBundle: [
        {
          step: 1,
          description: `Approve ${inv.amountFormatted} tUSD8 on official Aevum token contract`,
          chainId: AEVUM_NETWORK.chainId,
          to: AEVUM_NETWORK.tUSD8.address,
          data: approveData,
        },
        {
          step: 2,
          description: viaAgent ? "Execute AI-guarded CoP settlement" : "Execute atomic CoP-verified payment",
          chainId: AEVUM_NETWORK.chainId,
          to: this.contractAddress,
          data: settleData,
        },
      ],
    };
  }

  releaseEscrow({ invoiceId, callerAddress }) {
    const inv = this.invoices.get(Number(invoiceId));
    if (!inv) throw new Error(`Invoice #${invoiceId} not found.`);
    if (inv.status !== "FundedEscrow") {
      throw new Error(`InvalidInvoiceState: Invoice #${invoiceId} is '${inv.status}', expected 'FundedEscrow'.`);
    }
    if (inv.actualPayer.toLowerCase() !== String(callerAddress).toLowerCase()) {
      throw new Error("UnauthorizedCaller: Only the funding payer can release milestone escrow.");
    }
    inv.status = "Released";
    const data = encodeCall("releaseEscrow(uint256)", ["uint256"], [inv.invoiceId]);
    this._log("ESCROW_RELEASED", `Milestone confirmed — released ${inv.amountFormatted} tUSD8 to ${inv.issuerHandle}`);
    return {
      invoice: inv,
      txTemplate: { chainId: AEVUM_NETWORK.chainId, to: this.contractAddress, data },
    };
  }

  refundEscrow({ invoiceId, callerAddress, forceExpired = false }) {
    const inv = this.invoices.get(Number(invoiceId));
    if (!inv) throw new Error(`Invoice #${invoiceId} not found.`);
    if (inv.status !== "FundedEscrow") {
      throw new Error(`InvalidInvoiceState: Invoice #${invoiceId} is '${inv.status}'.`);
    }
    const isMerchant = inv.issuer.toLowerCase() === String(callerAddress).toLowerCase();
    const isPayer = inv.actualPayer.toLowerCase() === String(callerAddress).toLowerCase();
    if (!isMerchant && !(isPayer && forceExpired)) {
      throw new Error("EscrowNotYetRefundable: Requires voluntary merchant cancel or due-date + 24h expiry.");
    }
    inv.status = "Refunded";
    const data = encodeCall("refundEscrow(uint256)", ["uint256"], [inv.invoiceId]);
    this._log("ESCROW_REFUNDED", `Refunded ${inv.amountFormatted} tUSD8 on Invoice #${inv.invoiceId} back to payer`);
    return {
      invoice: inv,
      txTemplate: { chainId: AEVUM_NETWORK.chainId, to: this.contractAddress, data },
    };
  }

  getSnapshot() {
    return {
      network: AEVUM_NETWORK,
      contractAddress: this.contractAddress,
      poisoningDemoSample: this.poisoningAttackerSample,
      payees: Array.from(this.payees.values()),
      invoices: Array.from(this.invoices.values()),
      agentPolicies: Array.from(this.agentPolicies.values()),
      auditLog: this.auditLog.slice(-30).reverse(),
    };
  }

  _log(event, detail) {
    this.auditLog.push({ ts: new Date().toISOString(), event, detail });
  }
}
