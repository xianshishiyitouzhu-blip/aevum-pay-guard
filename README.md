# 🛡️ AevumPay Guard

**Post-Quantum-Ready Confirmation-of-Payee (`CoP`), Milestone Invoice Escrow & Native MCP AI Payment Assistant for `tUSD8` on QDay Aevum Testnet**

Built for **Aevum Builder Challenge #1** (`QDay Network` · Chain ID `44005` / `0xabe5` · `tUSD8` `0x456569838f1d43009A91ebA4263147Afd7233483`).

---

## 1. The Problem We Solve

Stablecoin B2B settlement and autonomous AI agent payments face three critical operational failures today:
1. **Vanity Address-Poisoning & Irreversible Mis-Sends**: Attackers generate lookalike addresses matching the first and last 4–6 hex characters of a supplier's wallet (`0x8A4F91...9C21`) to poison transaction history and hijack clipboard pastes. Unlike UK Faster Payments or EU SEPA Instant, standard ERC-20 transfers lack **Confirmation of Payee (CoP)**.
2. **Counterparty Delivery Risk on Commercial Invoices**: Businesses paying upfront in stablecoins have zero recourse if goods or cloud milestones are delayed, while suppliers hesitate to ship before funds are locked.
3. **Unbounded AI Treasury Keys**: Giving an AI agent raw wallet signing authority risks catastrophic balance drainage from prompt injection or hallucinated amounts.

**AevumPay Guard** solves all three in **one atomic, end-to-end `tUSD8` payment flow** natively tailored to QDay Aevum's EVM + Post-Quantum roadmap.

---

## 2. System Architecture

```mermaid
flowchart TB
    subgraph Clients["Human & Agentic Payment Interfaces"]
        UI["Interactive Web Workbench (EIP-3085 / MetaMask)"]
        MCP["Native MCP Stdio Server (Claude / Cursor AI Assistant)"]
    end

    subgraph Guard["AevumPay Guard Core (Zero External Runtime Deps)"]
        COP["Lookalike Vanity Poisoning Scanner + Keccak-256 CoP Engine"]
        ABI["Deterministic Paris-EVM ABI Calldata & Bundle Builder"]
    end

    subgraph Chain["QDay Aevum Testnet (Chain ID 44005 / 0xabe5)"]
        SC["AevumPayGuard.sol (CoP Registry + Milestone Escrow + AI Daily Caps)"]
        TUSD["Official tUSD8 ERC-20 (0x4565...3483 · 6 Decimals)"]
        PQ["Phase-2 FIPS-204 ML-DSA-65 (1952B PubKey) Commitment Slot"]
    end

    UI --> COP
    MCP --> COP
    COP --> ABI
    ABI -->|"eth_sendTransaction / eth_call stateOverride"| SC
    SC -->|"SafeERC20 (6 Decimals)"| TUSD
    SC -.->|"Forward-Compatible Hybrid Hook"| PQ
```

---

## 3. Core End-to-End `tUSD8` Payment Workflows

1. **Merchant CoP Onboarding + Post-Quantum Commitment (`registerPayee`)**
   - Suppliers bind a human-readable handle (`@optiwave-photonics`), `keccak256(normalizedLegalName)`, and an optional **1,952-byte FIPS-204 `ML-DSA-65` public-key hash commitment** aligned with QDay's Phase-2 post-quantum lattice precompile specification.
2. **Pre-Flight Vanity Address-Poisoning Detection + Atomic On-Chain CoP Settlement (`payInvoiceWithCoP`)**
   - Off-chain scanner flags prefix/suffix lookalike spoofing (`BLOCKED_ADDRESS_POISONING`).
   - On-chain `AevumPayGuard.sol` verifies `payee.legalNameHash == expectedPayeeNameHash` inside the settlement transaction—atomically reverting with `PayeeMismatchBlocked` before a single unit of `tUSD8` can leave the payer.
3. **Milestone Escrow Lifecycle (`FundedEscrow -> Released | Refunded`)**
   - Payer locks `tUSD8` (`6` decimals) into `AevumPayGuard.sol` (`nonReentrant` + low-level `SafeERC20`) and releases funds upon delivery (`releaseEscrow`), or reclaims funds after `dueAt + 24h` grace (`refundEscrow`).
4. **Policy-Capped Autonomous AI Treasury Payments (`payInvoiceAsAgent` + MCP Server)**
   - Principals assign an AI operator address strict `maxPerTx` and rolling 24h `dailyCap` limits in `tUSD8`. Claude Desktop or Cursor invokes `src/mcp_server.mjs` over JSON-RPC 2.0 `stdio` to audit payees and settle approved invoices within hard on-chain guardrails.

---

## 4. QDay Aevum Infrastructure Integration Details

| Parameter | Verified Value |
| :--- | :--- |
| **Network Name** | `QDay Aevum Testnet` (CDK L2 anchored to Quantum-Resistant Abelian L1) |
| **Chain ID** | `44005` (`0xabe5`) |
| **RPC Endpoint** | `https://rpc-test.qday.info` |
| **Block Explorer** | `https://explorer-test.qday.info` |
| **Test Stablecoin (`tUSD8`)** | `0x456569838f1d43009A91ebA4263147Afd7233483` (`decimals = 6` verified on-chain) |
| **Solidity Compiler** | `solc 0.8.28` (`evmVersion = "paris"` for 100% L2 opcode compatibility, `0` warnings) |

---

## 5. Quick Start (Zero `npm install` Required — Runs in 2 Seconds)

AevumPay Guard uses **100% pure Node.js (v20+) standard library modules**—zero third-party runtime dependencies to install.

### 1. Run the Full 5-Suite Verification & Live Aevum Testnet RPC Probe
```bash
npm test
```
This executes:
- Compiled `AevumPayGuard.sol` (`solc 0.8.28`) artifact & SHA-256 integrity checks;
- **Live QDay Aevum Testnet RPC (`44005`) telemetry** + **live remote EVM `eth_call` (`stateOverride`) execution** of `AevumPayGuard` bytecode directly on `https://rpc-test.qday.info`;
- CoP vanity address-poisoning block, `tUSD8` escrow release/refund, and AI daily-cap enforcement;
- Child-process **MCP JSON-RPC 2.0 `stdio` AI Assistant** handshake and tool calls;
- Full HTTP workbench API & frontend syntax checks.

### 2. Launch the Interactive Web Workbench
```bash
npm start
# Open http://127.0.0.1:8795
```
From the top bar you can:
- Click **`⚡ Probe Live Aevum EVM Node`** to execute `AevumPayGuard` bytecode on the live QDay RPC;
- Click **`🦊 Add Aevum Network (EIP-3085)`** to add Chain `44005` (`0xabe5`) to MetaMask in one click;
- Fund test `tQDAY` & `tUSD8` at `https://faucet.qday.info/en` and click **`🚀 Deploy AevumPayGuard via Wallet`** to broadcast on-chain!

### 3. Run via Docker
```bash
docker build -t aevum-pay-guard .
docker run --rm -p 8795:8795 aevum-pay-guard
```

### 4. Attach Native AI Assistant to Claude Desktop / Cursor (`.cursor/mcp.json`)
```json
{
  "mcpServers": {
    "aevum-pay-guard": {
      "command": "node",
      "args": ["/path/to/aevum-pay-guard/src/mcp_server.mjs"]
    }
  }
}
```

---

## License
MIT License — Open-source submission for **Aevum Builder Challenge #1**.
