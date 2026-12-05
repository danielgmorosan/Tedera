/**
 * Server-side wallet login: a short-lived signed challenge, verified against
 * the account's key as reported by the Hedera mirror node.
 *
 *  - EVM sessions (MetaMask): personal_sign, recovered address must equal the
 *    account's EVM address.
 *  - Native sessions (HashPack etc.): hedera_signMessage (HIP-820 prefix),
 *    verified with the account's public key.
 */
import crypto from "crypto";
import { ethers } from "ethers";
import { PublicKey } from "@hiero-ledger/sdk";
import { proto } from "@hiero-ledger/proto";
import { hederaConfig } from "@/lib/ats/config";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

function hmac(data: string) {
  const key = process.env.JWT_SECRET;
  if (!key) throw new Error("JWT_SECRET is not set");
  return crypto.createHmac("sha256", key).update(data).digest("hex");
}

export function createChallenge(accountId: string, origin: string) {
  const issuedAt = new Date().toISOString();
  const nonce = crypto.randomBytes(16).toString("hex");
  const message = [
    `Sign in to Tedera`,
    ``,
    `Account: ${accountId}`,
    `Network: ${hederaConfig.network}`,
    `Origin: ${origin}`,
    `Nonce: ${nonce}`,
    `Issued at: ${issuedAt}`,
    ``,
    `This request does not cost anything or move any funds.`,
  ].join("\n");
  return { message, challenge: hmac(message) };
}

function parseChallenge(message: string) {
  const get = (label: string) => message.match(new RegExp(`^${label}: (.+)$`, "m"))?.[1];
  return { accountId: get("Account"), network: get("Network"), issuedAt: get("Issued at") };
}

export interface MirrorAccount {
  accountId: string;
  evmAddress: string;
  keyType: string;
  publicKey: string;
}

export async function fetchMirrorAccount(accountId: string): Promise<MirrorAccount> {
  const res = await fetch(`${hederaConfig.mirrorNode}accounts/${accountId}`, { cache: "no-store" });
  if (!res.ok) throw new Error(`Account ${accountId} not found on ${hederaConfig.network}`);
  const body = await res.json();
  return {
    accountId: body.account,
    evmAddress: String(body.evm_address).toLowerCase(),
    keyType: body.key?._type ?? "",
    publicKey: body.key?.key ?? "",
  };
}

function prefixMessage(message: string) {
  return "\x19Hedera Signed Message:\n" + message.length + message;
}

export async function verifyWalletLogin(input: {
  accountId: string;
  kind: "native" | "evm";
  message: string;
  signature: string;
  challenge: string;
}): Promise<MirrorAccount> {
  const expected = hmac(input.message);
  if (
    input.challenge.length !== expected.length ||
    !crypto.timingSafeEqual(Buffer.from(input.challenge), Buffer.from(expected))
  ) {
    throw new Error("Unknown or tampered login challenge");
  }
  const parsed = parseChallenge(input.message);
  if (parsed.accountId !== input.accountId) throw new Error("Challenge was issued for a different account");
  if (parsed.network !== hederaConfig.network) throw new Error("Challenge was issued for a different network");
  const age = Date.now() - new Date(parsed.issuedAt ?? 0).getTime();
  if (!(age >= 0 && age < CHALLENGE_TTL_MS)) throw new Error("Login challenge expired, try again");

  const account = await fetchMirrorAccount(input.accountId);

  if (input.kind === "evm") {
    const recovered = ethers.utils.verifyMessage(input.message, input.signature).toLowerCase();
    if (recovered !== account.evmAddress) throw new Error("Signature does not match this account");
    return account;
  }

  if (!account.publicKey) throw new Error("This account has no single public key (threshold keys are not supported for login)");
  const map = proto.SignatureMap.decode(Buffer.from(input.signature, "base64"));
  const pair = map.sigPair?.[0];
  const sig = pair?.ed25519 ?? pair?.ECDSASecp256k1;
  if (!sig) throw new Error("Signature not found");
  const key =
    account.keyType === "ED25519"
      ? PublicKey.fromStringED25519(account.publicKey)
      : PublicKey.fromStringECDSA(account.publicKey);
  if (!key.verify(Buffer.from(prefixMessage(input.message)), sig)) {
    throw new Error("Signature does not match this account");
  }
  return account;
}
