// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.20;

/**
 * @title IATSEquity
 * @notice The subset of the Hedera Asset Tokenization Studio (ATS) equity
 *         diamond that TederaMarket relies on. Signatures match ATS v8
 *         (npm package asset-tokenization-contracts 8.0.0 from Hashgraph).
 */
interface IATSEquity {
    struct DividendAmountFor {
        uint256 numerator;
        uint256 denominator;
        bool recordDateReached;
    }

    struct DividendFor {
        uint256 tokenBalance;
        uint256 amount;
        uint8 amountDecimals;
        uint256 recordDate;
        uint256 executionDate;
        uint8 decimals;
        bool recordDateReached;
        bool isDisabled;
    }

    // AccessControl facet
    function hasRole(bytes32 role, address account) external view returns (bool);

    // Core / balance facets
    function decimals() external view returns (uint8);

    function totalSupply() external view returns (uint256);

    function balanceOf(address account) external view returns (uint256);

    // Mint facet (ERC-1594). Caller needs ROLE_ISSUER or ROLE_AGENT.
    function issue(address tokenHolder, uint256 value, bytes calldata data) external;

    // Dividend facet
    function getDividendFor(uint256 dividendId, address account) external view returns (DividendFor memory);

    function getDividendAmountFor(
        uint256 dividendId,
        address account
    ) external view returns (DividendAmountFor memory);
}
