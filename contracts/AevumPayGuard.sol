// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title AevumPayGuard — Confirmation-of-Payee (CoP), Milestone Invoice Escrow & AI Spend Guardrails
/// @notice Built natively for QDay Aevum Testnet (Chain ID 44005 / 0xabe5) and official tUSD8 (6 decimals).
/// @dev Eliminates address-poisoning losses via atomic payee-name hash verification, enforces per-day
///      spending caps for autonomous AI payment agents, and includes a forward-compatible commitment
///      slot for QDay Phase-2 ML-DSA-65 (FIPS 204, 1952-byte public key) hybrid verification.
contract AevumPayGuard {
    /// @notice Official tUSD8 ERC-20 test stablecoin on QDay Aevum Testnet (6 decimals).
    address public constant DEFAULT_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 public constant AEVUM_TESTNET_CHAIN_ID = 44005;
    uint256 public constant PQ_ML_DSA_65_PUBKEY_BYTES = 1952;

    enum InvoiceStatus {
        None,
        Open,
        PaidDirect,
        FundedEscrow,
        Released,
        Refunded,
        Cancelled
    }

    struct PayeeProfile {
        bytes32 legalNameHash;       // keccak256(normalized legal entity name) for Confirmation-of-Payee
        bytes32 pqPubKeyCommitment;  // Optional keccak256(1952-byte ML-DSA-65 public key) for QDay Phase 2
        string handle;               // Human-readable merchant handle (e.g. "@optiwave-photonics")
        uint64 registeredAt;
        bool active;
    }

    struct Invoice {
        address issuer;
        address designatedPayer;     // address(0) allows any payer
        uint128 amount;              // tUSD8 base units (6 decimals: 1_000_000 = 1.00 tUSD8)
        uint64 dueAt;
        uint64 fundedAt;
        bool requiresEscrow;
        InvoiceStatus status;
        bytes32 memoHash;            // Purchase-order / line-item integrity hash
        address actualPayer;
    }

    struct AgentPolicy {
        address operatorAgent;
        uint128 maxPerTx;
        uint128 dailyCap;
        uint128 spentToday;
        uint64 currentDayIndex;
        bool enabled;
    }

    address private _customToken;
    uint256 private _unlocked = 1;
    uint256 public nextInvoiceId = 1;

    mapping(address => PayeeProfile) public payees;
    mapping(bytes32 => address) public handleToPayee;
    mapping(uint256 => Invoice) public invoices;
    mapping(address => AgentPolicy) public treasuryAgentPolicies;

    event PayeeRegistered(address indexed account, string handle, bytes32 indexed legalNameHash, bytes32 pqCommitment);
    event InvoiceCreated(
        uint256 indexed invoiceId,
        address indexed issuer,
        address indexed designatedPayer,
        uint128 amount,
        bool requiresEscrow,
        uint64 dueAt,
        bytes32 memoHash
    );
    event InvoiceSettledDirect(uint256 indexed invoiceId, address indexed payer, address indexed issuer, uint128 amount);
    event InvoiceEscrowFunded(uint256 indexed invoiceId, address indexed payer, uint128 amount);
    event EscrowReleased(uint256 indexed invoiceId, address indexed payer, address indexed issuer, uint128 amount);
    event EscrowRefunded(uint256 indexed invoiceId, address indexed payer, uint128 amount);
    event AgentPolicyConfigured(address indexed principal, address indexed agent, uint128 maxPerTx, uint128 dailyCap);

    error ReentrancyBlocked();
    error UnregisteredPayee(address payee);
    error PayeeMismatchBlocked(bytes32 expectedNameHash, bytes32 actualNameHash);
    error HandleAlreadyTaken();
    error InvalidAmount();
    error InvalidInvoiceState(InvoiceStatus current);
    error UnauthorizedCaller();
    error InvoiceExpired(uint64 dueAt, uint64 currentTimestamp);
    error EscrowNotYetRefundable(uint64 dueAt, uint64 currentTimestamp);
    error AgentPolicyViolation(string reason);
    error SafeERC20TransferFailed();
    error InvalidPQKeyLength(uint256 providedLength);

    modifier nonReentrant() {
        if (_unlocked == 2) revert ReentrancyBlocked();
        _unlocked = 2;
        _;
        _unlocked = 1;
    }

    constructor(address tokenOverride) {
        if (tokenOverride != address(0)) {
            _customToken = tokenOverride;
        }
    }

    /// @notice Returns active settlement stablecoin (defaults to QDay Aevum tUSD8).
    function activeToken() public view returns (address) {
        return _customToken == address(0) ? DEFAULT_TUSD8 : _customToken;
    }

    /// @notice Exposes live EVM chain ID and QDay Aevum readiness metadata for on-chain probing.
    function networkDiagnostics()
        external
        view
        returns (uint256 liveChainId, bool isAevumTestnet, address settlementStablecoin, uint256 invoiceCounter)
    {
        liveChainId = block.chainid;
        isAevumTestnet = (block.chainid == AEVUM_TESTNET_CHAIN_ID);
        settlementStablecoin = activeToken();
        invoiceCounter = nextInvoiceId == 0 ? 1 : nextInvoiceId;
    }

    /// @notice Pure/view helper to hash normalized payee names consistently on-chain and off-chain.
    function computeNameHash(string calldata normalizedLegalName) external pure returns (bytes32) {
        return keccak256(bytes(normalizedLegalName));
    }

    /// @notice Register or update caller's Confirmation-of-Payee (CoP) identity and optional PQ key commitment.
    function registerPayee(
        string calldata handle,
        bytes32 legalNameHash,
        bytes32 pqPubKeyCommitment
    ) external {
        if (legalNameHash == bytes32(0) || bytes(handle).length < 2) revert InvalidAmount();
        bytes32 handleKey = keccak256(bytes(handle));
        address existingOwner = handleToPayee[handleKey];
        if (existingOwner != address(0) && existingOwner != msg.sender) {
            revert HandleAlreadyTaken();
        }

        handleToPayee[handleKey] = msg.sender;
        payees[msg.sender] = PayeeProfile({
            legalNameHash: legalNameHash,
            pqPubKeyCommitment: pqPubKeyCommitment,
            handle: handle,
            registeredAt: uint64(block.timestamp),
            active: true
        });

        emit PayeeRegistered(msg.sender, handle, legalNameHash, pqPubKeyCommitment);
    }

    /// @notice Verify a payee's CoP hash before signing or broadcasting a tUSD8 transfer.
    function verifyConfirmationOfPayee(
        address payeeAddress,
        bytes32 expectedLegalNameHash
    ) public view returns (bool verified, bytes32 registeredHash, string memory handle) {
        PayeeProfile storage profile = payees[payeeAddress];
        if (!profile.active) {
            return (false, bytes32(0), "");
        }
        return (profile.legalNameHash == expectedLegalNameHash, profile.legalNameHash, profile.handle);
    }

    /// @notice Validate QDay Phase-2 ML-DSA-65 (1952-byte) public key preimage against stored commitment.
    function verifyPQKeyPreimage(address payeeAddress, bytes calldata mlDsa65PublicKey) external view returns (bool) {
        if (mlDsa65PublicKey.length != PQ_ML_DSA_65_PUBKEY_BYTES) {
            revert InvalidPQKeyLength(mlDsa65PublicKey.length);
        }
        return payees[payeeAddress].pqPubKeyCommitment == keccak256(mlDsa65PublicKey);
    }

    /// @notice Configure daily and per-transaction tUSD8 limits for an autonomous AI payment agent.
    function configureAgentSpendPolicy(address agent, uint128 maxPerTx, uint128 dailyCap, bool enabled) external {
        if (enabled && (agent == address(0) || maxPerTx == 0 || dailyCap < maxPerTx)) {
            revert AgentPolicyViolation("INVALID_CAPS");
        }
        uint64 today = uint64(block.timestamp / 1 days);
        AgentPolicy storage pol = treasuryAgentPolicies[msg.sender];
        pol.operatorAgent = agent;
        pol.maxPerTx = maxPerTx;
        pol.dailyCap = dailyCap;
        if (pol.currentDayIndex != today) {
            pol.currentDayIndex = today;
            pol.spentToday = 0;
        }
        pol.enabled = enabled;
        emit AgentPolicyConfigured(msg.sender, agent, maxPerTx, dailyCap);
    }

    /// @notice Issue a new tUSD8 commercial invoice (instant settlement or milestone escrow).
    function createInvoice(
        address designatedPayer,
        uint128 amount,
        uint64 dueAt,
        bool requiresEscrow,
        bytes32 memoHash
    ) external returns (uint256 invoiceId) {
        if (!payees[msg.sender].active) revert UnregisteredPayee(msg.sender);
        if (amount == 0) revert InvalidAmount();
        if (dueAt <= block.timestamp) revert InvoiceExpired(dueAt, uint64(block.timestamp));

        invoiceId = nextInvoiceId++;
        invoices[invoiceId] = Invoice({
            issuer: msg.sender,
            designatedPayer: designatedPayer,
            amount: amount,
            dueAt: dueAt,
            fundedAt: 0,
            requiresEscrow: requiresEscrow,
            status: InvoiceStatus.Open,
            memoHash: memoHash,
            actualPayer: address(0)
        });

        emit InvoiceCreated(invoiceId, msg.sender, designatedPayer, amount, requiresEscrow, dueAt, memoHash);
    }

    /// @notice Settle or escrow-fund an open invoice with atomic Confirmation-of-Payee protection.
    function payInvoiceWithCoP(
        uint256 invoiceId,
        bytes32 expectedPayeeNameHash
    ) external nonReentrant {
        _executePayment(msg.sender, msg.sender, invoiceId, expectedPayeeNameHash);
    }

    /// @notice Allow an authorized AI Agent to pay a principal's approved invoice within daily tUSD8 caps.
    function payInvoiceAsAgent(
        address treasuryPrincipal,
        uint256 invoiceId,
        bytes32 expectedPayeeNameHash
    ) external nonReentrant {
        AgentPolicy storage pol = treasuryAgentPolicies[treasuryPrincipal];
        if (!pol.enabled || pol.operatorAgent != msg.sender) {
            revert AgentPolicyViolation("UNAUTHORIZED_AGENT");
        }
        Invoice storage inv = invoices[invoiceId];
        if (inv.amount > pol.maxPerTx) {
            revert AgentPolicyViolation("EXCEEDS_PER_TX_CAP");
        }
        uint64 today = uint64(block.timestamp / 1 days);
        if (pol.currentDayIndex != today) {
            pol.currentDayIndex = today;
            pol.spentToday = 0;
        }
        if (pol.spentToday + inv.amount > pol.dailyCap) {
            revert AgentPolicyViolation("EXCEEDS_DAILY_CAP");
        }
        pol.spentToday += inv.amount;

        _executePayment(treasuryPrincipal, treasuryPrincipal, invoiceId, expectedPayeeNameHash);
    }

    function _executePayment(
        address tokenSource,
        address recordedPayer,
        uint256 invoiceId,
        bytes32 expectedPayeeNameHash
    ) internal {
        Invoice storage inv = invoices[invoiceId];
        if (inv.status != InvoiceStatus.Open) revert InvalidInvoiceState(inv.status);
        if (block.timestamp > inv.dueAt) revert InvoiceExpired(inv.dueAt, uint64(block.timestamp));
        if (inv.designatedPayer != address(0) && inv.designatedPayer != recordedPayer) {
            revert UnauthorizedCaller();
        }

        PayeeProfile storage payee = payees[inv.issuer];
        if (!payee.active) revert UnregisteredPayee(inv.issuer);
        if (payee.legalNameHash != expectedPayeeNameHash) {
            revert PayeeMismatchBlocked(expectedPayeeNameHash, payee.legalNameHash);
        }

        inv.actualPayer = recordedPayer;
        inv.fundedAt = uint64(block.timestamp);
        address token = activeToken();

        if (inv.requiresEscrow) {
            inv.status = InvoiceStatus.FundedEscrow;
            _safeTransferFrom(token, tokenSource, address(this), inv.amount);
            emit InvoiceEscrowFunded(invoiceId, recordedPayer, inv.amount);
        } else {
            inv.status = InvoiceStatus.PaidDirect;
            _safeTransferFrom(token, tokenSource, inv.issuer, inv.amount);
            emit InvoiceSettledDirect(invoiceId, recordedPayer, inv.issuer, inv.amount);
        }
    }

    /// @notice Payer releases escrowed tUSD8 to merchant upon milestone delivery confirmation.
    function releaseEscrow(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = invoices[invoiceId];
        if (inv.status != InvoiceStatus.FundedEscrow) revert InvalidInvoiceState(inv.status);
        if (msg.sender != inv.actualPayer) revert UnauthorizedCaller();

        inv.status = InvoiceStatus.Released;
        _safeTransfer(activeToken(), inv.issuer, inv.amount);
        emit EscrowReleased(invoiceId, inv.actualPayer, inv.issuer, inv.amount);
    }

    /// @notice Refund escrowed tUSD8 back to payer if merchant voluntarily cancels or deadline expires + 24h grace.
    function refundEscrow(uint256 invoiceId) external nonReentrant {
        Invoice storage inv = invoices[invoiceId];
        if (inv.status != InvoiceStatus.FundedEscrow) revert InvalidInvoiceState(inv.status);

        bool byMerchant = (msg.sender == inv.issuer);
        bool byPayerAfterGrace = (msg.sender == inv.actualPayer && block.timestamp > uint256(inv.dueAt) + 1 days);
        if (!byMerchant && !byPayerAfterGrace) {
            revert EscrowNotYetRefundable(inv.dueAt, uint64(block.timestamp));
        }

        inv.status = InvoiceStatus.Refunded;
        _safeTransfer(activeToken(), inv.actualPayer, inv.amount);
        emit EscrowRefunded(invoiceId, inv.actualPayer, inv.amount);
    }

    function _safeTransfer(address token, address to, uint256 value) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0xa9059cbb, to, value));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert SafeERC20TransferFailed();
        }
    }

    function _safeTransferFrom(address token, address from, address to, uint256 value) private {
        (bool ok, bytes memory data) = token.call(abi.encodeWithSelector(0x23b872dd, from, to, value));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert SafeERC20TransferFailed();
        }
    }
}
