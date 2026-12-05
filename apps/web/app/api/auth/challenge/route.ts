import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createChallenge } from "@/lib/api/wallet-auth";

export const runtime = "nodejs";

const schema = z.object({ accountId: z.string().regex(/^\d+\.\d+\.\d+$/) });

/** Returns a message for the wallet to sign. Stateless: the challenge is an HMAC of the message. */
export async function POST(req: NextRequest) {
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid Hedera account id" }, { status: 400 });
  const origin = req.headers.get("origin") ?? new URL(req.url).origin;
  return NextResponse.json(createChallenge(parsed.data.accountId, origin));
}
