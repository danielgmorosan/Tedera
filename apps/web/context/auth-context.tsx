"use client";

/**
 * Compatibility layer: older components read `useAuth()`. Identity now comes
 * entirely from the wallet session in wallet-context.
 */
import { useMemo } from "react";
import { useWallet } from "@/context/wallet-context";
import { hederaConfig } from "@/lib/ats/config";

export interface AuthUser {
  id: string; // Hedera account id
  username: string;
  isKYCVerified: boolean;
}

export interface WalletInfo {
  address: string; // Hedera account id
  evmAddress: string;
  network: string;
  walletType: string;
}

export function useAuth() {
  const { accountId, account, kind, isAuthenticated, connect, disconnect, connecting, error } = useWallet();
  return useMemo(() => {
    const user: AuthUser | null = accountId ? { id: accountId, username: accountId, isKYCVerified: false } : null;
    const wallet: WalletInfo | null =
      accountId && account
        ? {
            address: accountId,
            evmAddress: account,
            network: `Hedera ${hederaConfig.network}`,
            walletType: kind === "evm" ? "EVM wallet" : "Hedera wallet",
          }
        : null;
    return {
      user,
      wallet,
      isAuthenticated,
      isLoading: connecting,
      error,
      connectWallet: () => connect(),
      disconnectWallet: () => disconnect(),
      logout: () => disconnect(),
    };
  }, [accountId, account, kind, isAuthenticated, connect, disconnect, connecting, error]);
}

/** Kept so existing provider trees compile; identity lives in WalletProvider. */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
