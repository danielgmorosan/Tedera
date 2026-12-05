// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "./interfaces/IATSEquity.sol";

/**
 * @title TederaMarket
 * @notice Shared primary-sale and dividend-payout contract for property tokens
 *         issued with Hedera's Asset Tokenization Studio (ATS).
 *
 * One deployment serves every property. Issuers never need permission from
 * Tedera: anyone who is DEFAULT_ADMIN of an ATS equity can list it here.
 *
 * Flow for an issuer:
 *   1. Create the equity with the ATS SDK (they become its admin).
 *   2. Grant this contract ROLE_ISSUER on the equity (ATS SDK `Role.grantRole`).
 *   3. Call `createListing`.
 *
 * Shares are minted to buyers at purchase time through ATS `issue`, so supply
 * always equals shares actually sold, and every ATS compliance rule (control
 * list, KYC, pause, max supply) is enforced by the token itself.
 *
 * Dividends are declared in ATS (`setDividend`, with a record date). The
 * declared amount is interpreted as HBAR per whole share. The issuer funds the
 * payout here, and each holder claims what ATS reports for their balance at
 * the record-date snapshot, so moving tokens after the record date cannot
 * earn a second payout.
 *
 * Units: on Hedera, `msg.value` and balances inside the EVM are in tinybars
 * (1 HBAR = 1e8 tinybars).
 */
contract TederaMarket is ReentrancyGuard {
    // ATS role identifiers (packages/ats/contracts/contracts/constants/roles.sol)
    bytes32 public constant DEFAULT_ADMIN_ROLE = 0x00;
    bytes32 public constant ROLE_ISSUER = 0x5eeaf5602c75bf26e73b5206d0bd6ee82f621166255e5fd73cc06bc7bd84a95f;

    uint256 public constant TINYBARS_PER_HBAR = 1e8;
    /// @notice Issuers may reclaim unclaimed dividend funds this long after the execution date.
    uint256 public constant UNCLAIMED_DIVIDEND_GRACE = 365 days;

    struct Listing {
        address issuer;
        uint256 pricePerShare; // tinybars per whole share
        uint256 maxShares; // whole shares offered in the primary sale
        uint256 sharesSold; // whole shares
        uint64 saleEnd; // unix seconds, 0 = no deadline
        bool active;
    }

    struct DividendPool {
        uint256 funded; // tinybars deposited
        uint256 paid; // tinybars paid out
        bool reclaimed;
        mapping(address => bool) claimed;
    }

    mapping(address => Listing) public listings; // token => listing
    mapping(address => uint256) public proceeds; // issuer => withdrawable tinybars
    mapping(address => mapping(uint256 => DividendPool)) private _pools; // token => dividendId => pool

    event ListingCreated(
        address indexed token,
        address indexed issuer,
        uint256 pricePerShare,
        uint256 maxShares,
        uint64 saleEnd
    );
    event ListingUpdated(address indexed token, uint256 pricePerShare, uint64 saleEnd, bool active);
    event SharesPurchased(address indexed token, address indexed buyer, uint256 shares, uint256 cost);
    event ProceedsWithdrawn(address indexed issuer, uint256 amount);
    event DividendFunded(address indexed token, uint256 indexed dividendId, address indexed funder, uint256 amount);
    event DividendClaimed(address indexed token, uint256 indexed dividendId, address indexed holder, uint256 amount);
    event DividendReclaimed(address indexed token, uint256 indexed dividendId, address indexed issuer, uint256 amount);

    error NotTokenAdmin();
    error NotListingIssuer();
    error MarketNotIssuer();
    error ListingExists();
    error ListingNotFound();
    error InvalidParams();
    error SaleClosed();
    error NotEnoughShares(uint256 available, uint256 requested);
    error InsufficientPayment(uint256 required, uint256 sent);
    error NothingToClaim();
    error DividendNotPayable();
    error DividendUnderfunded(uint256 available, uint256 owed);
    error TooEarly();
    error TransferFailed();

    modifier onlyListingIssuer(address token) {
        if (listings[token].issuer == address(0)) revert ListingNotFound();
        if (listings[token].issuer != msg.sender) revert NotListingIssuer();
        _;
    }

    // ---------------------------------------------------------------------
    // Listings
    // ---------------------------------------------------------------------

    function createListing(address token, uint256 pricePerShare, uint256 maxShares, uint64 saleEnd) external {
        if (token == address(0) || pricePerShare == 0 || maxShares == 0) revert InvalidParams();
        if (saleEnd != 0 && saleEnd <= block.timestamp) revert InvalidParams();
        if (listings[token].issuer != address(0)) revert ListingExists();

        IATSEquity equity = IATSEquity(token);
        if (!equity.hasRole(DEFAULT_ADMIN_ROLE, msg.sender)) revert NotTokenAdmin();
        if (!equity.hasRole(ROLE_ISSUER, address(this))) revert MarketNotIssuer();

        listings[token] = Listing({
            issuer: msg.sender,
            pricePerShare: pricePerShare,
            maxShares: maxShares,
            sharesSold: 0,
            saleEnd: saleEnd,
            active: true
        });

        emit ListingCreated(token, msg.sender, pricePerShare, maxShares, saleEnd);
    }

    function updateListing(
        address token,
        uint256 pricePerShare,
        uint64 saleEnd,
        bool active
    ) external onlyListingIssuer(token) {
        if (pricePerShare == 0) revert InvalidParams();
        Listing storage l = listings[token];
        l.pricePerShare = pricePerShare;
        l.saleEnd = saleEnd;
        l.active = active;
        emit ListingUpdated(token, pricePerShare, saleEnd, active);
    }

    function isSaleOpen(address token) public view returns (bool) {
        Listing storage l = listings[token];
        if (l.issuer == address(0) || !l.active) return false;
        if (l.saleEnd != 0 && block.timestamp > l.saleEnd) return false;
        return l.sharesSold < l.maxShares;
    }

    function remainingShares(address token) external view returns (uint256) {
        Listing storage l = listings[token];
        return l.maxShares - l.sharesSold;
    }

    /// @notice Cost in tinybars for `shares` whole shares.
    function quote(address token, uint256 shares) public view returns (uint256) {
        return shares * listings[token].pricePerShare;
    }

    /**
     * @notice Buy `shares` whole shares. Send at least `quote(token, shares)` tinybars;
     *         any excess is refunded. Reverts if the token's compliance rules
     *         reject the buyer (e.g. not whitelisted, KYC missing, paused).
     */
    function buy(address token, uint256 shares) external payable nonReentrant {
        Listing storage l = listings[token];
        if (!isSaleOpen(token)) revert SaleClosed();
        if (shares == 0) revert InvalidParams();
        uint256 available = l.maxShares - l.sharesSold;
        if (shares > available) revert NotEnoughShares(available, shares);

        uint256 cost = shares * l.pricePerShare;
        if (msg.value < cost) revert InsufficientPayment(cost, msg.value);

        l.sharesSold += shares;
        proceeds[l.issuer] += cost;

        IATSEquity equity = IATSEquity(token);
        equity.issue(msg.sender, shares * (10 ** uint256(equity.decimals())), "");

        if (msg.value > cost) _send(msg.sender, msg.value - cost);

        emit SharesPurchased(token, msg.sender, shares, cost);
    }

    function withdrawProceeds() external nonReentrant {
        uint256 amount = proceeds[msg.sender];
        if (amount == 0) revert NothingToClaim();
        proceeds[msg.sender] = 0;
        _send(msg.sender, amount);
        emit ProceedsWithdrawn(msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Dividends
    // ---------------------------------------------------------------------

    /// @notice Deposit HBAR to pay ATS dividend `dividendId`. Can be called more than once.
    function fundDividend(address token, uint256 dividendId) external payable onlyListingIssuer(token) {
        if (msg.value == 0) revert InvalidParams();
        DividendPool storage pool = _pools[token][dividendId];
        if (pool.reclaimed) revert DividendNotPayable();
        pool.funded += msg.value;
        emit DividendFunded(token, dividendId, msg.sender, msg.value);
    }

    function dividendPool(
        address token,
        uint256 dividendId
    ) external view returns (uint256 funded, uint256 paid, bool reclaimed) {
        DividendPool storage pool = _pools[token][dividendId];
        return (pool.funded, pool.paid, pool.reclaimed);
    }

    function hasClaimed(address token, uint256 dividendId, address holder) external view returns (bool) {
        return _pools[token][dividendId].claimed[holder];
    }

    /// @notice Tinybars `holder` is entitled to for `dividendId`, based on the ATS record-date snapshot.
    function dividendOwed(address token, uint256 dividendId, address holder) public view returns (uint256) {
        IATSEquity.DividendAmountFor memory a = IATSEquity(token).getDividendAmountFor(dividendId, holder);
        if (!a.recordDateReached || a.denominator == 0) return 0;
        return (a.numerator * TINYBARS_PER_HBAR) / a.denominator;
    }

    /// @notice What `holder` can claim right now (0 if already claimed or not yet payable).
    function claimable(address token, uint256 dividendId, address holder) external view returns (uint256) {
        DividendPool storage pool = _pools[token][dividendId];
        if (pool.claimed[holder] || pool.reclaimed) return 0;
        IATSEquity.DividendFor memory d = IATSEquity(token).getDividendFor(dividendId, holder);
        if (d.isDisabled || block.timestamp < d.executionDate) return 0;
        return dividendOwed(token, dividendId, holder);
    }

    function claimDividend(address token, uint256 dividendId) external nonReentrant {
        uint256 amount = _claim(token, dividendId, msg.sender);
        if (amount == 0) revert NothingToClaim();
        _send(msg.sender, amount);
    }

    /// @notice Claim several dividends of one token in a single transaction.
    function claimDividends(address token, uint256[] calldata dividendIds) external nonReentrant {
        uint256 total;
        for (uint256 i = 0; i < dividendIds.length; i++) {
            total += _claim(token, dividendIds[i], msg.sender);
        }
        if (total == 0) revert NothingToClaim();
        _send(msg.sender, total);
    }

    /// @notice After the grace period, the issuer can take back what holders never claimed.
    function reclaimUnclaimed(address token, uint256 dividendId) external nonReentrant onlyListingIssuer(token) {
        DividendPool storage pool = _pools[token][dividendId];
        if (pool.reclaimed) revert NothingToClaim();
        IATSEquity.DividendFor memory d = IATSEquity(token).getDividendFor(dividendId, msg.sender);
        if (!d.isDisabled && block.timestamp < d.executionDate + UNCLAIMED_DIVIDEND_GRACE) revert TooEarly();

        uint256 amount = pool.funded - pool.paid;
        pool.reclaimed = true;
        if (amount > 0) _send(msg.sender, amount);
        emit DividendReclaimed(token, dividendId, msg.sender, amount);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    /// @dev Marks the claim and returns the amount; returns 0 (without reverting) for
    ///      dividends that are already claimed or have nothing owed, so batch claims
    ///      skip them. Reverts only for states the caller must not ignore.
    function _claim(address token, uint256 dividendId, address holder) private returns (uint256) {
        DividendPool storage pool = _pools[token][dividendId];
        if (pool.claimed[holder]) return 0;
        if (pool.reclaimed) revert DividendNotPayable();

        IATSEquity.DividendFor memory d = IATSEquity(token).getDividendFor(dividendId, holder);
        if (d.isDisabled) revert DividendNotPayable();
        if (block.timestamp < d.executionDate) revert TooEarly();

        uint256 owed = dividendOwed(token, dividendId, holder);
        if (owed == 0) return 0;

        uint256 available = pool.funded - pool.paid;
        if (available < owed) revert DividendUnderfunded(available, owed);

        pool.claimed[holder] = true;
        pool.paid += owed;
        emit DividendClaimed(token, dividendId, holder, owed);
        return owed;
    }

    function _send(address to, uint256 amount) private {
        (bool ok, ) = payable(to).call{ value: amount }("");
        if (!ok) revert TransferFailed();
    }
}
