"use client";

import { useCallback } from "react";
import { useWallet } from "@/context/wallet-context";

/**
 * Dividend actions.
 *  - Issuers: declare (ATS record + execution date) and fund (HBAR into TederaMarket).
 *  - Holders: claim everything currently claimable for a property.
 */
export function useDividendDistribution() {
  const { ensureWallet } = useWallet();

  /**
   * Declares a dividend in ATS and funds it in one flow (two wallet approvals).
   * Returns the ATS dividend id.
   */
  const declareAndFund = useCallback(
    async (opts: {
      tokenId: string;
      tokenAddress: string;
      amountPerShareHbar: number;
      recordDate: Date;
      executionDate: Date;
      fundHbar: number;
    }) => {
      await ensureWallet();
      const { declareDividend } = await import("@/lib/ats/sdk");
      const { fundDividend } = await import("@/lib/market-actions");
      const dividendId = await declareDividend(
        opts.tokenId,
        opts.amountPerShareHbar.toFixed(8).replace(/\.?0+$/, ""),
        opts.recordDate,
        opts.executionDate,
      );
      if (!dividendId) throw new Error("ATS did not return a dividend id");
      if (opts.fundHbar > 0) await fundDividend(opts.tokenAddress, dividendId, opts.fundHbar);
      return dividendId;
    },
    [ensureWallet],
  );

  const topUpDividend = useCallback(
    async (tokenAddress: string, dividendId: number, amountHbar: number) => {
      await ensureWallet();
      const { fundDividend } = await import("@/lib/market-actions");
      return fundDividend(tokenAddress, dividendId, amountHbar);
    },
    [ensureWallet],
  );

  const claimAll = useCallback(
    async (tokenAddress: string, dividendIds: number[]) => {
      await ensureWallet();
      const { claimDividends } = await import("@/lib/market-actions");
      return claimDividends(tokenAddress, dividendIds);
    },
    [ensureWallet],
  );

  return { declareAndFund, topUpDividend, claimAll };
}
