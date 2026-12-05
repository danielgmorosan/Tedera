import { NextRequest, NextResponse } from "next/server";
import { requireSession } from "@/lib/api/auth";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;
  return NextResponse.json({ accountId: session.accountId, evmAddress: session.evmAddress });
}
