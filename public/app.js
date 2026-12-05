/* AevumPay Guard — Interactive Client & EIP-1193/3085 Wallet Bridge */

const DEFAULT_PRINCIPAL = "0x71C044E2b91882A3310dF9821E44c00912aB6601";
const DEFAULT_AGENT = "0xA19900B2c34419E880012F44d91200E331aC0402";

let appState = null;
let contractArtifact = null;

function toast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window.__t);
  window.__t = setTimeout(() => el.classList.remove("show"), 2800);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function apiPost(route, payload = {}) {
  const r = await fetch(route, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return await r.json();
}

function showPayload(title, obj) {
  document.getElementById("calldataBox").textContent = `// ${title}\n` + JSON.stringify(obj, null, 2);
}

async function refreshTelemetry() {
  try {
    const r = await fetch("/api/aevum/telemetry");
    const d = await r.json();
    if (d.ok) {
      const t = d.telemetry;
      document.getElementById("statBlock").textContent = `#${t.latestBlock.toLocaleString()} (${t.chainIdHex})`;
      document.getElementById("statRpc").textContent = `Chain ${t.chainId} · Gas ${t.gasPriceGwei} Gwei`;
      document.getElementById("statSupply").textContent = `${Number(t.tUSD8.totalSupplyFormatted).toLocaleString()} ${t.tUSD8.symbol}`;
    }
  } catch {
    document.getElementById("statBlock").textContent = "Offline Sandbox Mode";
  }
}

function renderState(state) {
  appState = state;
  const pol = state.agentPolicies?.[0];
  if (pol) {
    document.getElementById("statAgentCap").textContent = `${pol.spentTodayFormatted} / ${pol.dailyCapFormatted} tUSD8`;
    document.getElementById("statAgentPerTx").textContent = `Max ${pol.maxPerTxFormatted} tUSD8 / tx · Active`;
  }

  // Payee directory
  document.getElementById("payeeListContainer").innerHTML = state.payees
    .map(
      (p) => `
    <div class="payee-row">
      <div style="display:flex; justify-content:space-between; font-weight:700;">
        <span style="color:var(--cyan);">${esc(p.handle)}</span>
        <span class="pill pill-emerald">CoP Verified</span>
      </div>
      <div style="font-weight:600; margin:2px 0;">${esc(p.legalNameDisplay)}</div>
      <div style="font-family:var(--mono); font-size:11px; color:var(--muted);">${esc(p.address)}</div>
      <div style="font-family:var(--mono); font-size:10.5px; color:#a5b4fc; margin-top:2px;">PQ: ${esc(p.pqScheme)}</div>
    </div>`
    )
    .join("");

  // Issuer dropdown
  const sel = document.getElementById("invIssuerSelect");
  sel.innerHTML = state.payees
    .map((p) => `<option value="${esc(p.address)}">${esc(p.handle)} — ${esc(p.legalNameDisplay)}</option>`)
    .join("");

  // Invoices
  document.getElementById("invoicesContainer").innerHTML = state.invoices
    .map((inv) => {
      let badgeCls = "pill-amber";
      if (inv.status === "PaidDirect" || inv.status === "Released") badgeCls = "pill-emerald";
      if (inv.status === "Refunded") badgeCls = "pill-rose";

      let actions = "";
      if (inv.status === "Open") {
        actions = `
          <button class="btn btn-sm btn-emerald" onclick="payInvoiceAction(${inv.invoiceId}, false, false)">✓ Pay with Verified CoP</button>
          <button class="btn btn-sm btn-cyan" onclick="payInvoiceAction(${inv.invoiceId}, true, false)">🤖 Pay via AI Agent</button>
          <button class="btn btn-sm btn-danger" onclick="payInvoiceAction(${inv.invoiceId}, false, true)">🧪 Test Wrong-Name Revert</button>
        `;
      } else if (inv.status === "FundedEscrow") {
        actions = `
          <button class="btn btn-sm btn-emerald" onclick="releaseEscrowAction(${inv.invoiceId})">🔓 Confirm Delivery &amp; Release tUSD8</button>
          <button class="btn btn-sm btn-danger" onclick="refundEscrowAction(${inv.invoiceId})">↩️ Refund Escrow</button>
        `;
      }

      return `
      <div class="invoice-card">
        <div class="inv-top">
          <div>
            <strong>Invoice #${inv.invoiceId}</strong> · <span style="color:var(--cyan);">${esc(inv.issuerHandle)}</span>
            <span class="pill ${badgeCls}" style="margin-left:6px;">${esc(inv.status)}</span>
            <span class="pill" style="margin-left:4px;">${inv.requiresEscrow ? "Milestone Escrow" : "Instant Direct"}</span>
          </div>
          <div class="inv-amt">${esc(inv.amountFormatted)} tUSD8</div>
        </div>
        <div style="font-size:12px; color:var(--muted);">${esc(inv.memo)}</div>
        <div style="font-family:var(--mono); font-size:11px; color:#64748b; margin-top:3px;">
          Merchant: ${esc(inv.issuerLegalName)} (${esc(inv.issuer.slice(0, 10))}...${esc(inv.issuer.slice(-6))})
        </div>
        ${actions ? `<div class="inv-actions">${actions}</div>` : ""}
      </div>`;
    })
    .join("");
}

function presetLegitCheck() {
  document.getElementById("copAddrInput").value = "0x8A4F91c0274B3E88d15F4cA019B2e77D00419C21";
  document.getElementById("copNameInput").value = "OptiWave Photonics Ltd";
  runCopCheck();
}

function presetPoisonAttack() {
  document.getElementById("copAddrInput").value = "0x8A4F91009912bc77004182e110aF9921c8009C21";
  document.getElementById("copNameInput").value = "OptiWave Photonics Ltd";
  runCopCheck();
}

async function runCopCheck() {
  const recipientAddress = document.getElementById("copAddrInput").value.trim();
  const expectedLegalName = document.getElementById("copNameInput").value.trim();
  const d = await apiPost("/api/cop/check", { recipientAddress, expectedLegalName });
  const box = document.getElementById("copResultBox");
  box.style.display = "block";

  if (!d.ok) {
    box.className = "alert-box alert-poison";
    box.textContent = d.error;
    return;
  }

  const r = d.result;
  if (r.safeToPay) {
    box.className = "alert-box alert-safe";
    box.innerHTML = `
      <div style="font-weight:800; margin-bottom:4px;">✅ ${esc(r.copOutcome)} — Safe to Settle tUSD8</div>
      <div>${esc(r.reason)}</div>
      <div style="font-family:var(--mono); font-size:11px; margin-top:4px;">On-Chain Name Hash: ${esc(r.registeredHash)}</div>
    `;
  } else {
    box.className = "alert-box alert-poison";
    box.innerHTML = `
      <div style="font-weight:800; margin-bottom:4px;">🛑 ${esc(r.copOutcome)} — Payment Atomically Blocked!</div>
      <div>${esc(r.reason)}</div>
      ${
        r.lookalikeWarnings?.length
          ? `<div style="font-family:var(--mono); font-size:11px; margin-top:5px;">Spoofed Prefix/Suffix Match: ${esc(r.lookalikeWarnings[0].matchedPrefix)}...${esc(r.lookalikeWarnings[0].matchedSuffix)} vs Genuine ${esc(r.lookalikeWarnings[0].genuineAddress)}</div>`
          : ""
      }
    `;
  }
  showPayload("Confirmation-of-Payee Diagnostic Result", r);
}

async function registerNewPayee() {
  const address = document.getElementById("regAddr").value.trim();
  const handle = document.getElementById("regHandle").value.trim();
  const legalName = document.getElementById("regLegal").value.trim();
  const d = await apiPost("/api/payees/register", { address, handle, legalName, enablePostQuantumCommitment: true });
  if (!d.ok) return toast(`Error: ${d.error}`);
  renderState(d.state);
  showPayload(`Registered Merchant ${d.payee.handle} (Chain 44005 Calldata)`, d.payee.txTemplate);
  toast(`Registered ${d.payee.handle} in CoP Directory!`);
}

async function createNewInvoice() {
  const issuer = document.getElementById("invIssuerSelect").value;
  const amountTusd8 = document.getElementById("invAmountInput").value.trim();
  const requiresEscrow = document.getElementById("invEscrowSelect").value === "true";
  const memo = document.getElementById("invMemoInput").value.trim();
  const d = await apiPost("/api/invoices/create", {
    issuer,
    designatedPayer: DEFAULT_PRINCIPAL,
    amountTusd8,
    requiresEscrow,
    memo,
  });
  if (!d.ok) return toast(`Error: ${d.error}`);
  renderState(d.state);
  showPayload(`Created Invoice #${d.invoice.invoiceId} Calldata`, d.invoice.txTemplate);
  toast(`Created Invoice #${d.invoice.invoiceId} (${d.invoice.amountFormatted} tUSD8)`);
}

async function payInvoiceAction(invoiceId, viaAgent, simulateWrongName) {
  const inv = appState.invoices.find((x) => x.invoiceId === invoiceId);
  if (!inv) return;
  const expectedLegalName = simulateWrongName ? "Spoofed Offshore Shell LLC" : inv.issuerLegalName;
  const d = await apiPost("/api/invoices/pay", {
    invoiceId,
    payerAddress: DEFAULT_PRINCIPAL,
    agentAddress: DEFAULT_AGENT,
    expectedLegalName,
    viaAgent,
  });
  if (!d.ok) {
    showPayload(`Atomic Revert Triggered on Invoice #${invoiceId}`, { reverted: true, reason: d.error });
    return toast(`🛑 Guard Blocked Tx: ${d.error}`);
  }
  renderState(d.state);
  showPayload(`2-Step tUSD8 Approve + Settlement Calldata (Invoice #${invoiceId})`, d.outcome.onChainBundle);
  toast(`✅ Invoice #${invoiceId} -> ${d.outcome.invoice.status}`);
}

async function releaseEscrowAction(invoiceId) {
  const d = await apiPost("/api/invoices/release", { invoiceId, callerAddress: DEFAULT_PRINCIPAL });
  if (!d.ok) return toast(d.error);
  renderState(d.state);
  showPayload(`Released Milestone Escrow #${invoiceId}`, d.outcome.txTemplate);
  toast(`🔓 Released ${d.outcome.invoice.amountFormatted} tUSD8 to merchant!`);
}

async function refundEscrowAction(invoiceId) {
  const d = await apiPost("/api/invoices/refund", { invoiceId, callerAddress: DEFAULT_PRINCIPAL, forceExpired: true });
  if (!d.ok) return toast(d.error);
  renderState(d.state);
  showPayload(`Refunded Escrow #${invoiceId}`, d.outcome.txTemplate);
  toast(`↩️ Refunded ${d.outcome.invoice.amountFormatted} tUSD8 back to payer.`);
}

async function runLiveEvmSimulation() {
  toast("Executing compiled AevumPayGuard bytecode on live QDay Aevum RPC...");
  const d = await apiPost("/api/aevum/simulate-evm", { merchantName: "optiwave photonics ltd" });
  if (!d.ok) return toast(`RPC Error: ${d.error}`);
  showPayload("LIVE QDay Aevum Testnet Node (https://rpc-test.qday.info) EVM Execution Proof", d.simulation);
  toast(`⚡ Verified on Live Aevum Chain ${d.simulation.liveChainId}!`);
}

async function addAevumToWallet() {
  if (!window.ethereum) {
    return toast("Install MetaMask or an EIP-1193 browser wallet to add Chain 44005.");
  }
  try {
    await window.ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: "0xabe5",
          chainName: "QDay Aevum Testnet",
          nativeCurrency: { name: "Testnet QDAY", symbol: "tQDAY", decimals: 18 },
          rpcUrls: ["https://rpc-test.qday.info"],
          blockExplorerUrls: ["https://explorer-test.qday.info"],
        },
      ],
    });
    toast("Added QDay Aevum Testnet (44005 / 0xabe5) to wallet!");
  } catch (err) {
    toast(err.message || "Wallet rejected request.");
  }
}

async function deployViaWallet() {
  if (!window.ethereum) {
    showPayload("CLI / Browser Deployment Ready (Creation Bytecode Prefix)", {
      note: "Open inside a browser with MetaMask funded via https://faucet.qday.info/en to broadcast 1-click deployment.",
      chainId: 44005,
      chainIdHex: "0xabe5",
      compiler: contractArtifact?.compilerVersion,
      bytecodePrefix: contractArtifact?.creationBytecode?.slice(0, 140) + "...",
    });
    return toast("No injected wallet detected — displayed deployment payload below.");
  }
  try {
    const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
    await addAevumToWallet();
    const txHash = await window.ethereum.request({
      method: "eth_sendTransaction",
      params: [
        {
          from: accounts[0],
          data: contractArtifact.creationBytecode + "0".repeat(64), // constructor(address(0)) -> defaults to official tUSD8
        },
      ],
    });
    showPayload("Broadcasted AevumPayGuard Deployment Transaction!", {
      deployer: accounts[0],
      txHash,
      explorerUrl: `https://explorer-test.qday.info/tx/${txHash}`,
    });
    toast(`🚀 Deployment broadcasted: ${txHash.slice(0, 14)}...`);
  } catch (err) {
    toast(err.message || "Deployment cancelled.");
  }
}

function copyCalldata() {
  navigator.clipboard?.writeText(document.getElementById("calldataBox").textContent);
  toast("Copied payload to clipboard!");
}

async function bootstrap() {
  const r = await fetch("/api/state");
  const d = await r.json();
  if (d.ok) {
    contractArtifact = d.contractArtifact;
    document.getElementById("statSha").textContent = `SHA256: ${d.contractArtifact.bytecodeSha256.slice(0, 18)}...`;
    renderState(d.state);
    presetPoisonAttack();
  }
  await refreshTelemetry();
}

window.addEventListener("DOMContentLoaded", bootstrap);
