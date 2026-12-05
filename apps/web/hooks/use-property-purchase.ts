"use client";

import { useCallback } from "react";
import { useWallet } from "@/context/wallet-context";

export function usePropertyPurchase() {
  const { ensureWallet, authFetch } = useWallet();

  /** Buys `shares` whole shares and records the purchase. Returns the Hedera transaction id. */
  const purchaseShares = useCallback(
    async (propertyId: string, tokenAddress: string, shares: number) => {
      await ensureWallet();
      const { buyShares } = await import("@/lib/market-actions");
      const { transactionId } = await buyShares(tokenAddress, shares);

      // History only; balances always come from the chain.
      await authFetch("/api/investments", {
        method: "POST",
        body: JSON.stringify({ propertyId, shares, transactionId: transactionId || `unknown-${Date.now()}` }),
      }).catch((err) => console.warn("Could not record purchase history", err));

      return transactionId;
    },
    [ensureWallet, authFetch],
  );

  return { purchaseShares };
}
