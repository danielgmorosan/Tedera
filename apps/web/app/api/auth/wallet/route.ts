import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dbConnect } from "@/lib/db";
import { User } from "@/models/User";
import { signJwt } from "@/lib/api/auth";
import { verifyWalletLogin } from "@/lib/api/wallet-auth";
import { createDIDIdentifier } from "@/lib/hedera/did";

export const runtime = "nodejs";

const schema = z.object({
  accountId: z.string().regex(/^\d+\.\d+\.\d+$/),
  kind: z.enum(["native", "evm"]),
  message: z.string().min(10).max(2000),
  signature: z.string().min(10).max(4000),
  challenge: z.string().length(64),
});

/** Verifies a signed challenge and returns a session token for that Hedera account. */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid login request" }, { status: 400 });

  let account;
  try {
    account = await verifyWalletLogin(parsed.data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message ?? "Login failed" }, { status: 401 });
  }

  await dbConnect();
  const user = await User.findOneAndUpdate(
    { hederaAccountId: account.accountId },
    {
      $set: { evmAddress: account.evmAddress },
      $setOnInsert: {
        username: `wallet_${account.accountId.replace(/\./g, "_")}`,
        hederaAccountId: account.accountId,
        did: createDIDIdentifier(account.accountId),
      },
    },
    { upsert: true, new: true },
  );

  const token = signJwt({ sub: String(user._id), accountId: account.accountId, evmAddress: account.evmAddress });
  return NextResponse.json({
    token,
    user: { id: String(user._id), accountId: account.accountId, evmAddress: account.evmAddress },
  });
}
