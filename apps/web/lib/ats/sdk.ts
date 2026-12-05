"use client";

/**
 * Browser-side wrapper around the Hedera Asset Tokenization Studio SDK (v8).
 *
 * All wallet traffic goes through the SDK's WalletConnect adapter
 * (SupportedWallets.HWALLETCONNECT). It opens Reown AppKit, which lists both
 * native Hedera wallets (HashPack, Kabila, ...) and EVM wallets (MetaMask), so
 * Tedera has exactly one connect button and one session.
 *
 * The SDK is imported lazily so it never runs during server rendering.
 */

import type * as AtsSdk from "@hashgraph/asset-tokenization-sdk";
import { ethers } from "ethers";
import { atsConfig, hederaConfig, marketAddress, walletConnectConfig } from "./config";
import MarketArtifact from "@/lib/contracts/TederaMarket.json";

type Sdk = typeof AtsSdk;

export interface ConnectedAccount {
  /** Hedera account id, e.g. 0.0.12345 */
  id: string;
  /** EVM address used as msg.sender on-chain */
  evmAddress: string;
  /** "native" = HashPack-style Hedera session, "evm" = MetaMask-style session */
  kind: "native" | "evm";
}

export type WalletEvents = {
  onConnected?: (account: ConnectedAccount) => void;
  onDisconnected?: () => void;
};

let sdkPromise: Promise<Sdk> | null = null;
let initPromise: Promise<void> | null = null;
let events: WalletEvents = {};

function loadSdk(): Promise<Sdk> {
  if (typeof window === "undefined") throw new Error("The ATS SDK can only be used in the browser");
  sdkPromise ??= import("@hashgraph/asset-tokenization-sdk");
  return sdkPromise;
}

const mirrorNode = { name: "mirror", baseUrl: hederaConfig.mirrorNode, apiKey: "", headerName: "" };
const rpcNode = { name: "rpc", baseUrl: hederaConfig.rpcNode, apiKey: "", headerName: "" };

export function setWalletEvents(next: WalletEvents) {
  events = next;
}

/** Initialises the SDK once per page load. */
export async function initAts(): Promise<Sdk> {
  const sdk = await loadSdk();
  initPromise ??= (async () => {
    await sdk.Network.init(
      new sdk.InitializationRequest({
        network: hederaConfig.network,
        mirrorNode,
        rpcNode,
        events: {
          walletDisconnect: () => events.onDisconnected?.(),
        },
        configuration: { factoryAddress: atsConfig.factoryId, resolverAddress: atsConfig.resolverId },
        mirrorNodes: { nodes: [{ mirrorNode, environment: hederaConfig.network }] },
        jsonRpcRelays: { nodes: [{ jsonRpcRelay: rpcNode, environment: hederaConfig.network }] },
        factories: { factories: [{ factory: atsConfig.factoryId, environment: hederaConfig.network }] },
        resolvers: { resolvers: [{ resolver: atsConfig.resolverId, environment: hederaConfig.network }] },
      } as any),
    );
  })().catch((err) => {
    initPromise = null;
    throw err;
  });
  await initPromise;
  return sdk;
}

/** Opens the WalletConnect / AppKit modal and resolves with the connected account. */
export async function connectWallet(): Promise<ConnectedAccount> {
  if (!walletConnectConfig.projectId) {
    throw new Error("WalletConnect is not configured (NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is missing).");
  }
  const sdk = await initAts();
  const data = await sdk.Network.connect(
    new sdk.ConnectRequest({
      network: hederaConfig.network,
      mirrorNode,
      rpcNode,
      wallet: sdk.SupportedWallets.HWALLETCONNECT,
      hwcSettings: {
        projectId: walletConnectConfig.projectId,
        dappName: walletConnectConfig.dappName,
        dappDescription: walletConnectConfig.dappDescription,
        dappURL: walletConnectConfig.dappUrl,
        dappIcons: walletConnectConfig.dappIcons,
      },
    } as any),
  );
  const account = toConnectedAccount(data?.account);
  events.onConnected?.(account);
  return account;
}

export async function disconnectWallet(): Promise<void> {
  if (!sdkPromise) return;
  const sdk = await sdkPromise;
  try {
    await sdk.Network.disconnect();
  } finally {
    events.onDisconnected?.();
  }
}

function toConnectedAccount(acc: any): ConnectedAccount {
  if (!acc?.id) throw new Error("Wallet connected but no Hedera account was returned");
  const adapter = transactionAdapter();
  const evm = (acc.evmAddress?.toString?.() ?? acc.evmAddress ?? "") as string;
  return {
    id: acc.id.toString(),
    evmAddress: evm.startsWith("0x") ? evm : evm ? `0x${evm}` : "",
    kind: adapter?.isEvmSession?.() ? "evm" : "native",
  };
}

// ---------------------------------------------------------------------------
// Access to the SDK's active transaction adapter.
//
// The public SDK API only covers ATS contracts. To call TederaMarket through
// the same wallet session we use the adapter the SDK already holds. The SDK
// does not export it, so next.config.mjs aliases `ats-sdk-internal/injectable`
// to the SDK's own Injectable module (same file, so the same singleton).
// Worth asking Hedera to expose this publicly.
// ---------------------------------------------------------------------------

let injectable: any = null;

async function loadInjectable() {
  if (!injectable) {
    const mod: any = await import("ats-sdk-internal/injectable");
    injectable = mod.default ?? mod;
  }
  return injectable;
}

function transactionAdapter(): any {
  try {
    return injectable?.resolveTransactionHandler?.() ?? null;
  } catch {
    return null;
  }
}

async function requireAdapter(): Promise<any> {
  await loadInjectable();
  const adapter = transactionAdapter();
  if (!adapter?.getAccount?.()) throw new Error("Connect a wallet first");
  return adapter;
}

// Load eagerly once the SDK is in use so toConnectedAccount can see the session type.
if (typeof window !== "undefined") {
  void loadInjectable().catch(() => {});
}

// ---------------------------------------------------------------------------
// Message signing (used for login)
// ---------------------------------------------------------------------------

export interface SignedMessage {
  accountId: string;
  evmAddress: string;
  kind: "native" | "evm";
  message: string;
  /** EVM: 0x signature. Native: base64-encoded protobuf SignatureMap. */
  signature: string;
}

export async function signMessage(message: string): Promise<SignedMessage> {
  const adapter = await requireAdapter();
  const acc = adapter.getAccount();
  const accountId = acc.id.toString();
  const rawEvm = acc.evmAddress?.toString?.() ?? acc.evmAddress ?? "";
  const evmAddress = rawEvm.startsWith("0x") ? rawEvm : `0x${rawEvm}`;
  const hexMessage = ethers.utils.hexlify(ethers.utils.toUtf8Bytes(message));

  if (adapter.injectedEip155Provider) {
    const signature = await adapter.injectedEip155Provider.request({
      method: "personal_sign",
      params: [hexMessage, evmAddress],
    });
    return { accountId, evmAddress, kind: "evm", message, signature };
  }

  const provider = adapter.hederaProvider;
  if (!provider) throw new Error("Wallet session is not ready");

  if (adapter.isEvmSession()) {
    const signature = await provider.request(
      { method: "personal_sign", params: [hexMessage, evmAddress] },
      `eip155:${hederaConfig.chainId}`,
    );
    return { accountId, evmAddress, kind: "evm", message, signature };
  }

  const chainRef = `hedera:${hederaConfig.network}`;
  const result = await provider.request(
    { method: "hedera_signMessage", params: { signerAccountId: `${chainRef}:${accountId}`, message } },
    chainRef,
  );
  const signature = result?.signatureMap ?? result;
  if (typeof signature !== "string") throw new Error("Wallet returned an unexpected signature format");
  return { accountId, evmAddress, kind: "native", message, signature };
}

// ---------------------------------------------------------------------------
// TederaMarket writes (go through the connected wallet)
// ---------------------------------------------------------------------------

const marketIface = new ethers.utils.Interface(MarketArtifact.abi);
let marketContractId: string | null = null;

async function resolveContractId(evmAddress: string): Promise<string> {
  const res = await fetch(`${hederaConfig.mirrorNode}contracts/${evmAddress}`);
  if (!res.ok) throw new Error(`Contract ${evmAddress} not found on ${hederaConfig.network}`);
  const body = await res.json();
  return body.contract_id as string;
}

export const GAS = {
  createListing: 400_000,
  updateListing: 150_000,
  buy: 1_200_000,
  withdraw: 120_000,
  fundDividend: 150_000,
  claim: 400_000,
};

/** Converts tinybars to the decimal HBAR string the SDK adapters expect. */
export function tinybarsToHbarString(tinybars: ethers.BigNumberish): string {
  return ethers.utils.formatUnits(tinybars, 8);
}

export async function callMarket(
  fn: string,
  params: unknown[],
  opts: { gas: number; payableTinybars?: ethers.BigNumberish },
): Promise<{ transactionId: string }> {
  if (!marketAddress) throw new Error("NEXT_PUBLIC_TEDERA_MARKET_ADDRESS is not set");
  const adapter = await requireAdapter();
  marketContractId ??= await resolveContractId(marketAddress);
  const payable =
    opts.payableTinybars !== undefined && !ethers.BigNumber.from(opts.payableTinybars).isZero()
      ? tinybarsToHbarString(opts.payableTinybars)
      : undefined;

  const res = await adapter.executeContractCall(
    marketContractId,
    marketIface,
    fn,
    params,
    opts.gas,
    undefined,
    payable,
    undefined,
    marketAddress,
  );
  if (res?.error) throw res.error;
  return { transactionId: String(res?.id ?? "") };
}

// ---------------------------------------------------------------------------
// ATS operations
// ---------------------------------------------------------------------------

export const ATS_ROLES = {
  DEFAULT_ADMIN: "0x0000000000000000000000000000000000000000000000000000000000000000",
  ISSUER: "0x5eeaf5602c75bf26e73b5206d0bd6ee82f621166255e5fd73cc06bc7bd84a95f",
  CONTROL_LIST: "0x6ed9a91e996c6475ecdc28ecbdbe9bd1122fc62b30cdbe6da8271884b51ec74d",
  CORPORATE_ACTIONS: "0xa1acfc499025c99f55059195e6276f639d34a18aad7b8121b9192b7f438c55cd",
};

export interface NewPropertyToken {
  name: string;
  symbol: string;
  /** Optional ISIN; a placeholder is generated for testnet if empty. */
  isin?: string;
  totalShares: number;
  /** Nominal value per share, informational (e.g. "100.00"). */
  nominalValue: string;
  currency?: string; // 3-letter ISO code
  /** true = only approved wallets may buy. Default false (blocklist mode). */
  whitelistOnly?: boolean;
}

export interface CreatedToken {
  tokenId: string; // Hedera id of the ATS diamond, 0.0.x
  evmTokenAddress: string;
  transactionId?: string;
}

/** ATS stores the currency as bytes3: the ASCII bytes of the ISO code, e.g. USD -> 0x555344. */
function encodeCurrency(code: string) {
  const c = code.toUpperCase().padEnd(3, " ").slice(0, 3);
  return ethers.utils.hexlify(ethers.utils.toUtf8Bytes(c));
}

function placeholderIsin(symbol: string) {
  // Testnet only: ATS validates ISIN format, not that the ISIN is registered.
  const body = (symbol.toUpperCase().replace(/[^A-Z0-9]/g, "") + "000000000").slice(0, 9);
  const base = `XS${body}`;
  return base + isinCheckDigit(base);
}

function isinCheckDigit(base: string) {
  const digits = base
    .split("")
    .map((ch) => (/[A-Z]/.test(ch) ? (ch.charCodeAt(0) - 55).toString() : ch))
    .join("");
  let sum = 0;
  let double = true;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = Number(digits[i]);
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return ((10 - (sum % 10)) % 10).toString();
}

export async function createPropertyToken(input: NewPropertyToken, ownerAccountId: string): Promise<CreatedToken> {
  const sdk = await initAts();
  const [intPart, fracPart = ""] = input.nominalValue.split(".");

  let configVersion = atsConfig.equityConfigVersion;
  if (!configVersion) {
    try {
      const latest: any = await (sdk as any).Management.resolveLatestConfigVersion(
        new (sdk as any).ResolveLatestConfigVersionRequest({
          resolverAddress: atsConfig.resolverId,
          configurationId: atsConfig.equityConfigId,
        }),
      );
      configVersion = Number(latest?.payload ?? latest) || 1;
    } catch {
      configVersion = 1;
    }
  }

  const res: any = await sdk.Equity.create(
    new sdk.CreateEquityRequest({
      name: input.name,
      symbol: input.symbol.toUpperCase(),
      isin: input.isin || placeholderIsin(input.symbol),
      decimals: 0, // whole shares
      isWhiteList: !!input.whitelistOnly,
      erc20VotesActivated: false,
      isControllable: true, // lets the issuer recover tokens for regulatory reasons
      clearingActive: false,
      arePartitionsProtected: false,
      isMultiPartition: false,
      internalKycActivated: false,
      diamondOwnerAccount: ownerAccountId,
      votingRight: true,
      informationRight: true,
      liquidationRight: true,
      subscriptionRight: false,
      conversionRight: false,
      redemptionRight: false,
      putRight: false,
      dividendRight: 2, // common dividends
      currency: encodeCurrency(input.currency || "USD"),
      numberOfShares: String(input.totalShares),
      nominalValue: intPart + fracPart,
      nominalValueDecimals: fracPart.length,
      regulationType: 1, // Reg S (offshore offering), the non-US option in ATS
      regulationSubType: 0,
      isCountryControlListWhiteList: false,
      countries: "CU,KP,IR,SY",
      info: "",
      configId: atsConfig.equityConfigId,
      configVersion,
    } as any),
  );

  const security = res?.security ?? res?.payload ?? res;
  const tokenId = security?.diamondAddress?.toString?.() ?? security?.diamondAddress;
  const evmTokenAddress = security?.evmDiamondAddress?.toString?.() ?? security?.evmDiamondAddress;
  if (!tokenId || !evmTokenAddress) throw new Error("ATS did not return the new token address");
  return {
    tokenId,
    evmTokenAddress: evmTokenAddress.startsWith("0x") ? evmTokenAddress : `0x${evmTokenAddress}`,
    transactionId: res?.transactionId,
  };
}

/** Grants a role on an ATS security. Requires the caller to be its admin. */
export async function grantRole(tokenId: string, role: string, targetId: string) {
  const sdk = await initAts();
  return sdk.Role.grantRole(new sdk.RoleRequest({ securityId: tokenId, targetId, role } as any));
}

/** Gives the issuer the operational roles the Tedera dashboard needs. */
export async function grantIssuerOperatorRoles(tokenId: string, accountId: string) {
  const sdk = await initAts();
  return sdk.Role.applyRoles(
    new sdk.ApplyRolesRequest({
      securityId: tokenId,
      targetId: accountId,
      roles: [ATS_ROLES.CORPORATE_ACTIONS, ATS_ROLES.CONTROL_LIST],
      actives: [true, true],
    } as any),
  );
}

export async function hasRole(tokenId: string, role: string, targetId: string): Promise<boolean> {
  const sdk = await initAts();
  const roles: string[] = await (sdk.Role as any).getRolesFor(
    new (sdk as any).GetRolesForRequest({ securityId: tokenId, targetId, start: 0, end: 50 }),
  );
  return roles.map((r) => r.toLowerCase()).includes(role.toLowerCase());
}

export interface DividendInfo {
  dividendId: number;
  amountPerShareHbar: string;
  recordDate: Date;
  executionDate: Date;
  isDisabled: boolean;
}

/** Declares a dividend in ATS. amountPerShareHbar is HBAR per whole share. */
export async function declareDividend(
  tokenId: string,
  amountPerShareHbar: string,
  recordDate: Date,
  executionDate: Date,
): Promise<number> {
  const sdk = await initAts();
  const res: any = await sdk.Dividend.setDividend(
    new sdk.SetDividendRequest({
      securityId: tokenId,
      amountPerUnitOfSecurity: amountPerShareHbar,
      recordTimestamp: Math.floor(recordDate.getTime() / 1000).toString(),
      executionTimestamp: Math.floor(executionDate.getTime() / 1000).toString(),
    } as any),
  );
  return Number(res?.payload);
}

export async function listDividends(tokenId: string): Promise<DividendInfo[]> {
  const sdk = await initAts();
  const all: any[] = await sdk.Dividend.getAllDividends(
    new (sdk as any).GetAllDividendsRequest({ securityId: tokenId }),
  );
  return all.map((d) => ({
    dividendId: Number(d.dividendId),
    amountPerShareHbar: ethers.utils.formatUnits(d.amountPerUnitOfSecurity, d.amountDecimals ?? 0),
    recordDate: new Date(d.recordDate),
    executionDate: new Date(d.executionDate),
    isDisabled: !!d.isDisabled,
  }));
}

/** Adds or removes an investor from the token's control list (whitelist or blocklist). */
export async function setControlList(tokenId: string, targetId: string, add: boolean) {
  const sdk = await initAts();
  const req = new sdk.ControlListRequest({ securityId: tokenId, targetId } as any);
  return add ? sdk.Security.addToControlList(req) : sdk.Security.removeFromControlList(req);
}

export async function isWhitelistMode(tokenId: string): Promise<boolean> {
  const sdk = await initAts();
  const type = await sdk.Security.getControlListType(
    new (sdk as any).GetControlListTypeRequest({ securityId: tokenId }),
  );
  return type === (sdk as any).SecurityControlListType.WHITELIST;
}

export async function setPaused(tokenId: string, paused: boolean) {
  const sdk = await initAts();
  const req = new sdk.PauseRequest({ securityId: tokenId } as any);
  return paused ? sdk.Security.pause(req) : sdk.Security.unpause(req);
}
