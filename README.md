<img width="5760" height="3240" alt="tedera cover" src="https://github.com/user-attachments/assets/1501a12b-7376-4efc-9871-bd9e3352021b" />

# Tedera - Decentralized RWA Marketplace

Tedera lets anyone tokenize a property and sell fractional shares on Hedera,
and lets investors buy those shares and collect dividends in HBAR.
It started as a Hedera hackathon project (Onchain Finance & RWA, DLT for Operations).

[Google Drive w/ Certificate and Other Content](https://drive.google.com/drive/u/0/folders/1l9NxvKhz0b12IgSDog3lZPXV_gm-IC26)

<img width="5760" height="3240" alt="how it works" src="https://github.com/user-attachments/assets/9f569fce-42ab-4615-b78f-b30f114b43c7" />

## How it works

| Piece | What it does |
|---|---|
| **ATS equity** (Hedera Asset Tokenization Studio v8) | The property token. Created by the issuer's own wallet, so the issuer is its admin. Enforces compliance on every mint and transfer: investor list (open or approved-only), pause, max supply, record-date snapshots for dividends. |
| **TederaMarket** (`packages/contracts`) | One shared contract for every property. Sells shares (minting them through ATS at purchase), holds sale proceeds for the issuer, and pays HBAR dividends from ATS snapshots. |
| **Web app** (`apps/web`) | Next.js 15. Marketplace, portfolio, and "My properties" for issuers. Wallets connect through the ATS SDK's WalletConnect mode (Reown AppKit): HashPack, Kabila, MetaMask and others from one button. |
| **API + MongoDB** | Off-chain property details (description, photos) and purchase history. Ownership and balances always come from the chain. |

### Issuer flow (no approval from Tedera)

1. Connect a wallet and sign in (a free signed message).
2. **My properties → List a property**: fill in the details, then approve four wallet transactions:
   create the ATS equity, let TederaMarket mint shares, grant yourself dividend and investor-list roles, open the sale.
3. The page is published immediately. The API only accepts it if TederaMarket shows your wallet as the listing's issuer.
4. From **My properties** you can change the price, pause the sale, withdraw proceeds, declare and fund dividends,
   approve or block investor wallets, and hide the page.

### Investor flow

Browse without a wallet. Connect to buy: shares are minted straight to your wallet. Claim dividends from the portfolio page after their payable date.

## Getting started

Requirements: Node.js 20.19+, npm 10, a MongoDB database, a Hedera testnet account with HBAR
([portal.hedera.com](https://portal.hedera.com)), and a free Reown project id for WalletConnect.

```bash
npm install
cp apps/web/.env.example apps/web/.env.local   # fill it in
```

Deploy the market contract once per network (you can reuse an existing deployment):

```bash
cd packages/contracts
cp .env.example .env                           # set TESTNET_PRIVATE_KEY
npm test
npm run deploy:testnet                         # prints NEXT_PUBLIC_TEDERA_MARKET_ADDRESS
```

Run the app:

```bash
npm run dev                                    # http://localhost:3000
```

### Environment variables

See `apps/web/.env.example`. Secrets (`MONGODB_URI`, `JWT_SECRET`, `BLOB_READ_WRITE_TOKEN`) are server-only.
Nothing that signs transactions lives on the server: every on-chain action is signed by the user's wallet.

On Vercel, set the project's root directory to `apps/web`, add the variables above, and connect a Blob store for photo uploads.

## Tests

```bash
npm test --workspace=packages/contracts   # TederaMarket against a mock ATS equity
npm test --workspace=apps/web             # wallet sign-in verification (HashPack + MetaMask signatures)
```

## Known gaps before mainnet

- **ATS on mainnet**: Hedera publishes a shared ATS deployment for testnet only. Mainnet needs our own ATS factory/resolver deployment (or one from Hedera).
- **Compliance**: tokens use ATS control lists. Real KYC (ATS internal KYC with verifiable credentials, or ERC-3643 identity registry) still has to be wired to a KYC provider.
- **Stablecoin settlement**: prices and dividends are in HBAR; USDC is the next step.
- **Audit**: TederaMarket needs an external audit.
- **SDK internals**: `lib/ats/sdk.ts` reaches the ATS SDK's wallet adapter through an internal module so TederaMarket calls share the same WalletConnect session. A public hook in the SDK would remove this.

## Project structure

```
apps/web/             Next.js app
  lib/ats/            ATS SDK wrapper (wallet, token creation, roles, dividends) and config
  lib/market.ts       read-only chain access (listings, balances, dividends)
  lib/market-actions  wallet-signed TederaMarket calls
  context/            wallet + session context
  app/api/            properties, investments, wallet sign-in, uploads
packages/contracts/   TederaMarket + tests
```

## License

Apache-2.0
