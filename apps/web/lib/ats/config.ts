/**
 * Public (browser-safe) configuration for Hedera, the ATS SDK and WalletConnect.
 * Every value here ends up in the client bundle: never put keys in NEXT_PUBLIC_ vars.
 */

export type HederaNetwork = "testnet" | "mainnet";

const network = (process.env.NEXT_PUBLIC_HEDERA_NETWORK || "testnet") as HederaNetwork;

const defaults = {
  testnet: {
    mirrorNode: "https://testnet.mirrornode.hedera.com/api/v1/",
    rpcNode: "https://testnet.hashio.io/api",
    chainId: 296,
    explorer: "https://hashscan.io/testnet",
    // ATS v8 shared testnet deployment (apps/ats/web/.env.example in the ATS repo)
    atsResolver: "0.0.9212226",
    atsFactory: "0.0.9213391",
  },
  mainnet: {
    mirrorNode: "https://mainnet.mirrornode.hedera.com/api/v1/",
    rpcNode: "https://mainnet.hashio.io/api",
    chainId: 295,
    explorer: "https://hashscan.io/mainnet",
    // Hedera does not publish a shared ATS mainnet deployment; deploy your own and set the env vars.
    atsResolver: "",
    atsFactory: "",
  },
}[network];

export const hederaConfig = {
  network,
  mirrorNode: process.env.NEXT_PUBLIC_HEDERA_MIRROR_NODE || defaults.mirrorNode,
  rpcNode: process.env.NEXT_PUBLIC_HEDERA_RPC_NODE || defaults.rpcNode,
  chainId: defaults.chainId,
  explorer: defaults.explorer,
};

export const atsConfig = {
  resolverId: process.env.NEXT_PUBLIC_ATS_RESOLVER_ID || defaults.atsResolver,
  factoryId: process.env.NEXT_PUBLIC_ATS_FACTORY_ID || defaults.atsFactory,
  /** Business-logic configuration id for equities in the ATS resolver. */
  equityConfigId:
    process.env.NEXT_PUBLIC_ATS_EQUITY_CONFIG_ID ||
    "0x0000000000000000000000000000000000000000000000000000000000000001",
  /** 0 = resolve the latest registered version when creating. */
  equityConfigVersion: Number(process.env.NEXT_PUBLIC_ATS_EQUITY_CONFIG_VERSION || 0),
};

export const walletConnectConfig = {
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "",
  dappName: "Tedera",
  dappDescription: "Fractional real-world property, tokenized on Hedera.",
  dappUrl: process.env.NEXT_PUBLIC_APP_URL || "https://tedera-app.vercel.app",
  dappIcons: [`${process.env.NEXT_PUBLIC_APP_URL || "https://tedera-app.vercel.app"}/logo/logo tedera.svg`],
};

/** EVM address of the shared TederaMarket contract (see packages/contracts). */
export const marketAddress = process.env.NEXT_PUBLIC_TEDERA_MARKET_ADDRESS || "";

export function explorerTx(txId: string) {
  return `${hederaConfig.explorer}/transaction/${txId}`;
}

export function explorerAddress(addressOrId: string) {
  const kind = addressOrId.startsWith("0x") && addressOrId.length === 42 ? "contract" : "account";
  return `${hederaConfig.explorer}/${kind}/${addressOrId}`;
}

export function configProblems(): string[] {
  const problems: string[] = [];
  if (!walletConnectConfig.projectId) problems.push("NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID is not set");
  if (!atsConfig.factoryId || !atsConfig.resolverId) problems.push("ATS factory/resolver ids are not set");
  if (!marketAddress) problems.push("NEXT_PUBLIC_TEDERA_MARKET_ADDRESS is not set");
  return problems;
}
