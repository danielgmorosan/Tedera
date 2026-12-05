/**
 * Read-only access to TederaMarket and ATS equities over JSON-RPC.
 * Works in the browser and on the server; no wallet needed.
 * Writes live in lib/market-actions.ts (they need the wallet session).
 */
import { ethers } from "ethers";
import MarketArtifact from "@/lib/contracts/TederaMarket.json";
import { hederaConfig, marketAddress } from "@/lib/ats/config";

export const TINYBARS_PER_HBAR = 100_000_000;

const ATS_EQUITY_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function totalSupply() view returns (uint256)",
  "function decimals() view returns (uint8)",
  "function name() view returns (string)",
  "function symbol() view returns (string)",
  "function hasRole(bytes32 role, address account) view returns (bool)",
  "function getDividendsCount() view returns (uint256)",
  "function getDividend(uint256 dividendId) view returns (tuple(tuple(uint256 recordDate, uint256 executionDate, uint256 amount, uint8 amountDecimals) dividend, uint256 snapshotId) registeredDividend, bool isDisabled)",
];

let provider: ethers.providers.StaticJsonRpcProvider | null = null;

export function readProvider() {
  provider ??= new ethers.providers.StaticJsonRpcProvider(hederaConfig.rpcNode, {
    name: `hedera-${hederaConfig.network}`,
    chainId: hederaConfig.chainId,
  });
  return provider;
}

export function marketContract() {
  if (!marketAddress) throw new Error("NEXT_PUBLIC_TEDERA_MARKET_ADDRESS is not set");
  return new ethers.Contract(marketAddress, MarketArtifact.abi, readProvider());
}

export function equityContract(tokenAddress: string) {
  return new ethers.Contract(tokenAddress, ATS_EQUITY_ABI, readProvider());
}

export function hbarToTinybars(hbar: number | string): ethers.BigNumber {
  const text = typeof hbar === "number" ? hbar.toFixed(8) : hbar.trim();
  return ethers.utils.parseUnits(text, 8);
}

export function tinybarsToHbar(tinybars: ethers.BigNumberish): number {
  return Number(ethers.utils.formatUnits(tinybars, 8));
}

export interface ListingState {
  issuer: string;
  pricePerShareHbar: number;
  maxShares: number;
  sharesSold: number;
  remaining: number;
  saleEnd: Date | null;
  active: boolean;
  open: boolean;
}

export async function getListing(tokenAddress: string): Promise<ListingState | null> {
  const market = marketContract();
  const [l, open] = await Promise.all([market.listings(tokenAddress), market.isSaleOpen(tokenAddress)]);
  if (l.issuer === ethers.constants.AddressZero) return null;
  const maxShares = l.maxShares.toNumber();
  const sharesSold = l.sharesSold.toNumber();
  return {
    issuer: l.issuer,
    pricePerShareHbar: tinybarsToHbar(l.pricePerShare),
    maxShares,
    sharesSold,
    remaining: maxShares - sharesSold,
    saleEnd: Number(l.saleEnd) ? new Date(Number(l.saleEnd) * 1000) : null,
    active: l.active,
    open,
  };
}

/** Whole shares held by `holder` (EVM address). */
export async function getShareBalance(tokenAddress: string, holder: string): Promise<number> {
  const token = equityContract(tokenAddress);
  const [raw, decimals] = await Promise.all([token.balanceOf(holder), token.decimals()]);
  return Number(ethers.utils.formatUnits(raw, decimals));
}

export async function getProceeds(issuer: string): Promise<number> {
  return tinybarsToHbar(await marketContract().proceeds(issuer));
}

export interface DividendState {
  dividendId: number;
  amountPerShareHbar: number;
  recordDate: Date;
  executionDate: Date;
  isDisabled: boolean;
  fundedHbar: number;
  paidHbar: number;
}

export async function getDividends(tokenAddress: string): Promise<DividendState[]> {
  const token = equityContract(tokenAddress);
  const market = marketContract();
  const count = (await token.getDividendsCount()).toNumber();
  const ids = Array.from({ length: count }, (_, i) => i + 1); // ATS dividend ids are 1-based
  return Promise.all(
    ids.map(async (id) => {
      const [[registered, isDisabled], pool] = await Promise.all([
        token.getDividend(id),
        market.dividendPool(tokenAddress, id),
      ]);
      const d = registered.dividend;
      return {
        dividendId: id,
        amountPerShareHbar: Number(ethers.utils.formatUnits(d.amount, d.amountDecimals)),
        recordDate: new Date(Number(d.recordDate) * 1000),
        executionDate: new Date(Number(d.executionDate) * 1000),
        isDisabled,
        fundedHbar: tinybarsToHbar(pool.funded),
        paidHbar: tinybarsToHbar(pool.paid),
      };
    }),
  );
}

export interface HolderDividends {
  /** HBAR claimable right now across all dividends of the token */
  claimableHbar: number;
  /** ids with something claimable now */
  claimableIds: number[];
  /** HBAR already claimed */
  claimedHbar: number;
}

export async function getHolderDividends(tokenAddress: string, holder: string): Promise<HolderDividends> {
  const token = equityContract(tokenAddress);
  const market = marketContract();
  const count = (await token.getDividendsCount()).toNumber();
  let claimable = ethers.BigNumber.from(0);
  let claimed = ethers.BigNumber.from(0);
  const claimableIds: number[] = [];
  await Promise.all(
    Array.from({ length: count }, (_, i) => i + 1).map(async (id) => {
      const [now, owed, wasClaimed] = await Promise.all([
        market.claimable(tokenAddress, id, holder),
        market.dividendOwed(tokenAddress, id, holder),
        market.hasClaimed(tokenAddress, id, holder),
      ]);
      if (now.gt(0)) {
        claimable = claimable.add(now);
        claimableIds.push(id);
      }
      if (wasClaimed) claimed = claimed.add(owed);
    }),
  );
  return {
    claimableHbar: tinybarsToHbar(claimable),
    claimableIds: claimableIds.sort((a, b) => a - b),
    claimedHbar: tinybarsToHbar(claimed),
  };
}

/** Funding needed so every current holder can be paid `amountPerShareHbar`. */
export async function requiredFundingHbar(tokenAddress: string, amountPerShareHbar: number): Promise<number> {
  const token = equityContract(tokenAddress);
  const [supply, decimals] = await Promise.all([token.totalSupply(), token.decimals()]);
  return Number(ethers.utils.formatUnits(supply, decimals)) * amountPerShareHbar;
}

/** Explains common revert reasons from TederaMarket / ATS in plain words. */
export function explainChainError(err: unknown): string {
  const raw = String((err as any)?.reason ?? (err as any)?.message ?? err);
  const known: Array<[RegExp, string]> = [
    [/SaleClosed/, "This sale is closed."],
    [/NotEnoughShares/, "Not enough shares left."],
    [/InsufficientPayment/, "The payment was lower than the price."],
    [/NotTokenAdmin/, "Your wallet is not the admin of this property token."],
    [/MarketNotIssuer/, "The market has not been given the issuer role on this token yet."],
    [/ListingExists/, "This token is already listed."],
    [/NothingToClaim/, "There is nothing to claim."],
    [/TooEarly/, "This dividend is not payable yet."],
    [/DividendUnderfunded/, "The issuer has not deposited enough HBAR for this dividend yet."],
    [/AccountIsBlocked|AccountNotInControlList|ControlList/i, "Your wallet is not allowed to hold this property token. Ask the issuer to approve it."],
    [/TokenIsPaused|paused/i, "This property token is paused by its issuer."],
    [/User rejected|rejected the request|USER_REJECT/i, "You rejected the request in your wallet."],
    [/INSUFFICIENT_PAYER_BALANCE|insufficient funds/i, "Your wallet does not have enough HBAR."],
  ];
  for (const [pattern, message] of known) if (pattern.test(raw)) return message;
  return raw.length > 200 ? raw.slice(0, 200) + "..." : raw;
}
