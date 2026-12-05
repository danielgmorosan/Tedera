"use client";

/**
 * Wallet-signed TederaMarket transactions. They go through the ATS SDK's
 * WalletConnect session, so they work with HashPack and MetaMask alike.
 */
import { callMarket, GAS } from "@/lib/ats/sdk";
import { hbarToTinybars, marketContract } from "@/lib/market";

export async function buyShares(tokenAddress: string, shares: number) {
  if (!Number.isInteger(shares) || shares <= 0) throw new Error("Enter a whole number of shares");
  const cost = await marketContract().quote(tokenAddress, shares);
  return callMarket("buy", [tokenAddress, shares], { gas: GAS.buy, payableTinybars: cost });
}

export async function createListing(
  tokenAddress: string,
  pricePerShareHbar: number,
  maxShares: number,
  saleEnd?: Date,
) {
  return callMarket(
    "createListing",
    [tokenAddress, hbarToTinybars(pricePerShareHbar), maxShares, saleEnd ? Math.floor(saleEnd.getTime() / 1000) : 0],
    { gas: GAS.createListing },
  );
}

export async function updateListing(
  tokenAddress: string,
  pricePerShareHbar: number,
  saleEnd: Date | null,
  active: boolean,
) {
  return callMarket(
    "updateListing",
    [tokenAddress, hbarToTinybars(pricePerShareHbar), saleEnd ? Math.floor(saleEnd.getTime() / 1000) : 0, active],
    { gas: GAS.updateListing },
  );
}

export async function withdrawProceeds() {
  return callMarket("withdrawProceeds", [], { gas: GAS.withdraw });
}

export async function fundDividend(tokenAddress: string, dividendId: number, amountHbar: number) {
  return callMarket("fundDividend", [tokenAddress, dividendId], {
    gas: GAS.fundDividend,
    payableTinybars: hbarToTinybars(amountHbar),
  });
}

export async function claimDividends(tokenAddress: string, dividendIds: number[]) {
  if (dividendIds.length === 0) throw new Error("There is nothing to claim");
  if (dividendIds.length === 1) {
    return callMarket("claimDividend", [tokenAddress, dividendIds[0]], { gas: GAS.claim });
  }
  return callMarket("claimDividends", [tokenAddress, dividendIds], {
    gas: GAS.claim + 150_000 * (dividendIds.length - 1),
  });
}
