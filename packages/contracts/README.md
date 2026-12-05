# Tedera contracts

Property tokens are **ATS equities** created with Hedera's
[Asset Tokenization Studio](https://github.com/hashgraph/asset-tokenization-studio).
Tedera adds one contract on top, `TederaMarket`, which handles primary sales and
HBAR dividend payouts for every listed property.

## TederaMarket

One deployment per network serves every property. No Tedera approval is
needed to list: the contract checks that the caller is `DEFAULT_ADMIN` of the
ATS equity.

| Step | Who | Call |
|---|---|---|
| 1. Create the equity | Issuer | ATS SDK `Equity.create` |
| 2. Let the market mint | Issuer | ATS SDK `Role.grantRole(ROLE_ISSUER, market)` |
| 3. List it | Issuer | `createListing(token, pricePerShareTinybars, maxShares, saleEnd)` |
| Buy | Investor | `buy(token, shares)` with HBAR; shares are minted via ATS `issue` |
| Withdraw sales | Issuer | `withdrawProceeds()` |
| Declare dividend | Issuer | ATS SDK `Equity.setDividend` (amount = HBAR per share) |
| Fund it | Issuer | `fundDividend(token, dividendId)` with HBAR |
| Claim | Holder | `claimDividend` / `claimDividends` after the execution date |

Why it is built this way:

- **Supply equals shares sold.** Shares are minted at purchase, so unsold
  inventory never dilutes dividends.
- **Compliance stays in the token.** ATS enforces the control list, KYC, pause
  and max supply on every `issue`, so an issuer can lock a property down to
  whitelisted investors without touching this contract.
- **Dividends use ATS record-date snapshots.** Moving tokens after the record
  date cannot earn a second payout.
- **Pull payments.** Sale proceeds and dividends are withdrawn, never pushed.

On Hedera, `msg.value` inside the EVM is in **tinybars** (1 HBAR = 1e8).

## Commands

```bash
npm test                 # Hardhat tests against a mock ATS equity
npm run export-abi       # copy the ABI into apps/web/lib/contracts
npm run deploy:testnet   # needs TESTNET_PRIVATE_KEY in .env
```

After deploying, set `NEXT_PUBLIC_TEDERA_MARKET_ADDRESS` in the web app.

`contracts/mocks/MockATSEquity.sol` is a test double only. Do not deploy it.
