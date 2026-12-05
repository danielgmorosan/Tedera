import jwt from "jsonwebtoken";
import { NextRequest, NextResponse } from "next/server";

export interface JwtPayload {
  sub: string; // User document id
  accountId: string; // Hedera account id, e.g. 0.0.1234
  evmAddress: string; // lower-case 0x address used as msg.sender on-chain
  iat?: number;
  exp?: number;
}

function secret(): string {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters");
  return s;
}

export function signJwt(payload: Omit<JwtPayload, "iat" | "exp">) {
  return jwt.sign(payload, secret(), { expiresIn: "7d" });
}

export function verifyJwt(token?: string): JwtPayload | null {
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, secret()) as JwtPayload;
    return decoded.accountId && decoded.evmAddress ? decoded : null;
  } catch {
    return null;
  }
}

export function bearerToPayload(authorization?: string | null): JwtPayload | null {
  if (!authorization) return null;
  const [scheme, token] = authorization.split(" ");
  if (scheme !== "Bearer") return null;
  return verifyJwt(token);
}

/** Returns the caller's session or a 401 response. */
export function requireSession(req: NextRequest): JwtPayload | NextResponse {
  const payload = bearerToPayload(req.headers.get("authorization"));
  if (!payload) return NextResponse.json({ error: "Sign in with your wallet first" }, { status: 401 });
  return payload;
}
