// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

import "../interfaces/IATSEquity.sol";

/**
 * @dev Test double for an ATS equity diamond. Implements just enough of the
 *      ATS behaviour TederaMarket depends on: roles, issue() with a compliance
 *      blocklist, and dividends that snapshot balances at the record date.
 *      NOT for deployment.
 */
contract MockATSEquity is IATSEquity {
    bytes32 constant DEFAULT_ADMIN_ROLE = 0x00;
    bytes32 constant ROLE_ISSUER = 0x5eeaf5602c75bf26e73b5206d0bd6ee82f621166255e5fd73cc06bc7bd84a95f;

    uint8 public override decimals;
    uint256 public override totalSupply;
    mapping(address => uint256) public override balanceOf;
    mapping(bytes32 => mapping(address => bool)) private _roles;
    mapping(address => bool) public blocked;

    struct MockDividend {
        uint256 recordDate;
        uint256 executionDate;
        uint256 amount;
        uint8 amountDecimals;
        bool disabled;
        bool snapshotTaken;
        mapping(address => uint256) snapshot;
    }
    mapping(uint256 => MockDividend) private _dividends;
    uint256 public dividendCount;
    address[] private _holders;
    mapping(address => bool) private _known;

    constructor(uint8 decimals_) {
        decimals = decimals_;
        _roles[DEFAULT_ADMIN_ROLE][msg.sender] = true;
    }

    function hasRole(bytes32 role, address account) external view override returns (bool) {
        return _roles[role][account];
    }

    function grantRole(bytes32 role, address account) external {
        require(_roles[DEFAULT_ADMIN_ROLE][msg.sender], "not admin");
        _roles[role][account] = true;
    }

    function setBlocked(address account, bool isBlocked) external {
        blocked[account] = isBlocked;
    }

    function issue(address holder, uint256 value, bytes calldata) external override {
        require(_roles[ROLE_ISSUER][msg.sender], "not issuer");
        require(!blocked[holder], "compliance: blocked");
        _track(holder);
        balanceOf[holder] += value;
        totalSupply += value;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        require(!blocked[to], "compliance: blocked");
        _track(to);
        balanceOf[msg.sender] -= value;
        balanceOf[to] += value;
        return true;
    }

    /// @dev Mirrors ATS setDividend; returns the 1-based dividend id like ATS does.
    function setDividend(
        uint256 recordDate,
        uint256 executionDate,
        uint256 amount,
        uint8 amountDecimals
    ) external returns (uint256 id) {
        id = ++dividendCount;
        MockDividend storage d = _dividends[id];
        d.recordDate = recordDate;
        d.executionDate = executionDate;
        d.amount = amount;
        d.amountDecimals = amountDecimals;
    }

    /// @dev ATS snapshots lazily on the first balance-changing action after the
    ///      record date; tests call this explicitly to freeze balances.
    function takeSnapshot(uint256 id) external {
        MockDividend storage d = _dividends[id];
        require(block.timestamp >= d.recordDate, "record date not reached");
        d.snapshotTaken = true;
        for (uint256 i = 0; i < _holders.length; i++) {
            d.snapshot[_holders[i]] = balanceOf[_holders[i]];
        }
    }

    function disableDividend(uint256 id) external {
        _dividends[id].disabled = true;
    }

    function getDividendFor(uint256 id, address account) public view override returns (DividendFor memory f) {
        MockDividend storage d = _dividends[id];
        bool reached = block.timestamp >= d.recordDate;
        f.tokenBalance = reached ? (d.snapshotTaken ? d.snapshot[account] : balanceOf[account]) : 0;
        f.amount = d.amount;
        f.amountDecimals = d.amountDecimals;
        f.recordDate = d.recordDate;
        f.executionDate = d.executionDate;
        f.decimals = decimals;
        f.recordDateReached = reached;
        f.isDisabled = d.disabled;
    }

    function getDividendAmountFor(uint256 id, address account) external view override returns (DividendAmountFor memory a) {
        DividendFor memory f = getDividendFor(id, account);
        if (!f.recordDateReached) return a;
        a.recordDateReached = true;
        a.numerator = (f.tokenBalance * f.amount) / (10 ** uint256(f.decimals));
        a.denominator = 10 ** uint256(f.amountDecimals);
    }

    function _track(address a) private {
        if (!_known[a]) {
            _known[a] = true;
            _holders.push(a);
        }
    }
}
