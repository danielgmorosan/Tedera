"use client";

/**
 * The one wallet + session context for Tedera.
 *
 * connect():
 *   1. Opens the WalletConnect modal from the ATS SDK (HashPack, MetaMask, ...).
 *   2. Asks the wallet to sign a free login message.
 *   3. Stores the resulting session token for API calls.
 *
 * After a page reload the session token is restored, so read-only views work
 * immediately. The wallet link itself is re-established lazily by
 * `ensureWallet()` the next time a transaction is needed.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ethers } from "ethers";
import { readProvider } from "@/lib/market";

const SESSION_KEY = "tedera-session";

export interface WalletSession {
  token: string;
  accountId: string;
  evmAddress: string;
  kind: "native" | "evm";
}

interface WalletContextValue {
  /** EVM address of the signed-in account (what contracts see as msg.sender). */
  account: string | null;
  /** Hedera account id, e.g. 0.0.12345 */
  accountId: string | null;
  kind: "native" | "evm" | null;
  /** Bearer token for Tedera API calls. */
  token: string | null;
  isAuthenticated: boolean;
  /** True while the wallet session is live in this tab (transactions can be signed). */
  walletLive: boolean;
  connecting: boolean;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
  /** Makes sure a live wallet session exists before sending a transaction. */
  ensureWallet: () => Promise<void>;
  /** fetch() with the session token attached. */
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  /** Read-only JSON-RPC provider (no signing). */
  provider: ethers.providers.Provider;
}

const WalletContext = createContext<WalletContextValue | null>(null);

function loadSession(): WalletSession | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as WalletSession) : null;
  } catch {
    return null;
  }
}

async function login(): Promise<WalletSession> {
  const { connectWallet, signMessage } = await import("@/lib/ats/sdk");
  const account = await connectWallet();

  const challengeRes = await fetch("/api/auth/challenge", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ accountId: account.id }),
  });
  if (!challengeRes.ok) throw new Error((await challengeRes.json()).error ?? "Could not start login");
  const { message, challenge } = await challengeRes.json();

  const signed = await signMessage(message);
  const verifyRes = await fetch("/api/auth/wallet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      accountId: signed.accountId,
      kind: signed.kind,
      message: signed.message,
      signature: signed.signature,
      challenge,
    }),
  });
  const body = await verifyRes.json();
  if (!verifyRes.ok) throw new Error(body.error ?? "Login failed");
  return { token: body.token, accountId: body.user.accountId, evmAddress: body.user.evmAddress, kind: signed.kind };
}

export function WalletProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<WalletSession | null>(null);
  const [walletLive, setWalletLive] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reconnecting = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const stored = loadSession();
    if (!stored) return;
    // Drop sessions the server no longer accepts (expired, rotated secret).
    fetch("/api/auth/me", { headers: { Authorization: `Bearer ${stored.token}` } })
      .then((res) => {
        if (res.ok) setSession(stored);
        else localStorage.removeItem(SESSION_KEY);
      })
      .catch(() => setSession(stored));
  }, []);

  useEffect(() => {
    let cancelled = false;
    import("@/lib/ats/sdk").then(({ setWalletEvents }) => {
      if (cancelled) return;
      setWalletEvents({
        onConnected: () => setWalletLive(true),
        onDisconnected: () => setWalletLive(false),
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const persist = (next: WalletSession | null) => {
    setSession(next);
    if (next) localStorage.setItem(SESSION_KEY, JSON.stringify(next));
    else localStorage.removeItem(SESSION_KEY);
  };

  const connect = useCallback(async () => {
    setConnecting(true);
    setError(null);
    try {
      persist(await login());
      setWalletLive(true);
    } catch (err: any) {
      setError(err?.message ?? "Could not connect wallet");
      throw err;
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(async () => {
    persist(null);
    setWalletLive(false);
    const { disconnectWallet } = await import("@/lib/ats/sdk");
    await disconnectWallet().catch(() => {});
  }, []);

  const ensureWallet = useCallback(async () => {
    if (walletLive) return;
    reconnecting.current ??= (async () => {
      const { connectWallet } = await import("@/lib/ats/sdk");
      setConnecting(true);
      try {
        const account = await connectWallet();
        if (session && account.id !== session.accountId) {
          // The wallet is on another account: sign in again as that account.
          persist(await login());
        } else if (!session) {
          persist(await login());
        }
        setWalletLive(true);
      } finally {
        setConnecting(false);
        reconnecting.current = null;
      }
    })();
    await reconnecting.current;
  }, [walletLive, session]);

  const authFetch = useCallback(
    (input: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
      if (typeof init.body === "string" && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
      return fetch(input, { ...init, headers });
    },
    [session?.token],
  );

  const value = useMemo<WalletContextValue>(
    () => ({
      account: session?.evmAddress ?? null,
      accountId: session?.accountId ?? null,
      kind: session?.kind ?? null,
      token: session?.token ?? null,
      isAuthenticated: !!session,
      walletLive,
      connecting,
      error,
      connect,
      disconnect,
      ensureWallet,
      authFetch,
      provider: readProvider(),
    }),
    [session, walletLive, connecting, error, connect, disconnect, ensureWallet, authFetch],
  );

  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet() {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}
