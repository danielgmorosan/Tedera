import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { ethers } from "ethers";
import { PrivateKey } from "@hiero-ledger/sdk";
import { proto } from "@hiero-ledger/proto";
import { createChallenge, verifyWalletLogin } from "@/lib/api/wallet-auth";

const ACCOUNT = "0.0.4242";

function mockMirror(account: { evm_address: string; key: { _type: string; key: string } }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ account: ACCOUNT, ...account }), { status: 200 })),
  );
}

function hederaSign(key: PrivateKey, message: string) {
  const prefixed = "\x19Hedera Signed Message:\n" + message.length + message;
  const signature = key.sign(Buffer.from(prefixed));
  const map = proto.SignatureMap.encode({
    sigPair: [{ pubKeyPrefix: key.publicKey.toBytesRaw(), ed25519: signature }],
  }).finish();
  return Buffer.from(map).toString("base64");
}

describe("wallet login", () => {
  beforeAll(() => {
    process.env.JWT_SECRET = "test-secret-test-secret-test-secret-123";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("accepts a MetaMask personal_sign from the account's EVM address", async () => {
    const wallet = ethers.Wallet.createRandom();
    mockMirror({ evm_address: wallet.address.toLowerCase(), key: { _type: "ECDSA_SECP256K1", key: "" } });
    const { message, challenge } = createChallenge(ACCOUNT, "https://tedera.test");
    const signature = await wallet.signMessage(message);
    const acc = await verifyWalletLogin({ accountId: ACCOUNT, kind: "evm", message, signature, challenge });
    expect(acc.evmAddress).toBe(wallet.address.toLowerCase());
  });

  it("rejects an EVM signature from a different wallet", async () => {
    const owner = ethers.Wallet.createRandom();
    const attacker = ethers.Wallet.createRandom();
    mockMirror({ evm_address: owner.address.toLowerCase(), key: { _type: "ECDSA_SECP256K1", key: "" } });
    const { message, challenge } = createChallenge(ACCOUNT, "https://tedera.test");
    const signature = await attacker.signMessage(message);
    await expect(verifyWalletLogin({ accountId: ACCOUNT, kind: "evm", message, signature, challenge })).rejects.toThrow(
      /does not match/,
    );
  });

  it("accepts a HashPack hedera_signMessage (ED25519)", async () => {
    const key = PrivateKey.generateED25519();
    mockMirror({ evm_address: "0x" + "00".repeat(16) + "1092", key: { _type: "ED25519", key: key.publicKey.toStringRaw() } });
    const { message, challenge } = createChallenge(ACCOUNT, "https://tedera.test");
    const acc = await verifyWalletLogin({ accountId: ACCOUNT, kind: "native", message, signature: hederaSign(key, message), challenge });
    expect(acc.accountId).toBe(ACCOUNT);
  });

  it("rejects a native signature from another key", async () => {
    const key = PrivateKey.generateED25519();
    const other = PrivateKey.generateED25519();
    mockMirror({ evm_address: "0x" + "00".repeat(20), key: { _type: "ED25519", key: key.publicKey.toStringRaw() } });
    const { message, challenge } = createChallenge(ACCOUNT, "https://tedera.test");
    await expect(
      verifyWalletLogin({ accountId: ACCOUNT, kind: "native", message, signature: hederaSign(other, message), challenge }),
    ).rejects.toThrow(/does not match/);
  });

  it("rejects tampered messages, other accounts and expired challenges", async () => {
    const wallet = ethers.Wallet.createRandom();
    mockMirror({ evm_address: wallet.address.toLowerCase(), key: { _type: "ECDSA_SECP256K1", key: "" } });
    const { message, challenge } = createChallenge(ACCOUNT, "https://tedera.test");

    const tampered = message.replace("Sign in", "Sign in!");
    await expect(
      verifyWalletLogin({ accountId: ACCOUNT, kind: "evm", message: tampered, signature: await wallet.signMessage(tampered), challenge }),
    ).rejects.toThrow(/tampered/);

    await expect(
      verifyWalletLogin({ accountId: "0.0.9999", kind: "evm", message, signature: await wallet.signMessage(message), challenge }),
    ).rejects.toThrow(/different account/);

    vi.useFakeTimers();
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    await expect(
      verifyWalletLogin({ accountId: ACCOUNT, kind: "evm", message, signature: await wallet.signMessage(message), challenge }),
    ).rejects.toThrow(/expired/);
  });
});
