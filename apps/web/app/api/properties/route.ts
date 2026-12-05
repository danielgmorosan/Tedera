import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { dbConnect } from "@/lib/db";
import { Property } from "@/models/Property";
import { requireSession } from "@/lib/api/auth";
import { parsePagination, buildSkipLimit } from "@/lib/api/pagination";
import { chainFieldsFor } from "@/lib/api/property-sync";
import { propertyMetadataSchema as metadataSchema } from "@/lib/api/property-schema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SORTABLE = new Set(["createdAt", "pricePerShare", "expectedYield", "name"]);

const createSchema = metadataSchema.extend({
  tokenId: z.string().regex(/^\d+\.\d+\.\d+$/),
  tokenAddress: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  symbol: z.string().max(12).optional(),
});

/** GET /api/properties?issuer=0x...&page=1 — public marketplace listing. */
export async function GET(req: NextRequest) {
  await dbConnect();
  const search = new URL(req.url).searchParams;
  const params = parsePagination(search, { pageSize: 12, sort: "-createdAt" });
  const { skip, limit } = buildSkipLimit(params);

  const field = (params.sort ?? "-createdAt").replace(/^-/, "");
  const sort: Record<string, 1 | -1> = SORTABLE.has(field)
    ? { [field]: params.sort?.startsWith("-") ? -1 : 1 }
    : { createdAt: -1 };

  const filter: Record<string, unknown> = {};
  const issuer = search.get("issuer");
  if (issuer) {
    filter.issuerAddress = issuer.toLowerCase(); // issuers see their own, including hidden
  } else {
    filter.hidden = { $ne: true };
  }

  const [items, total] = await Promise.all([
    Property.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Property.countDocuments(filter),
  ]);
  return NextResponse.json({
    properties: items,
    page: params.page,
    pageSize: params.pageSize,
    total,
    totalPages: Math.ceil(total / params.pageSize),
  });
}

/**
 * POST /api/properties — publish metadata for a property the caller has already
 * listed on TederaMarket. No approval step: the chain proves ownership.
 */
export async function POST(req: NextRequest) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;

  const parsed = createSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid property data", issues: parsed.error.issues }, { status: 400 });
  }
  const data = parsed.data;
  const tokenAddress = data.tokenAddress.toLowerCase();

  let chain;
  try {
    chain = await chainFieldsFor(tokenAddress);
  } catch (err: any) {
    return NextResponse.json({ error: `Could not read the listing on-chain: ${err.message}` }, { status: 502 });
  }
  if (!chain) {
    return NextResponse.json({ error: "This token is not listed on TederaMarket yet" }, { status: 400 });
  }
  if (chain.issuerAddress !== session.evmAddress.toLowerCase()) {
    return NextResponse.json({ error: "Only the wallet that listed this token can publish it" }, { status: 403 });
  }

  await dbConnect();
  const existing = await Property.findOne({ tokenAddress });
  if (existing) {
    return NextResponse.json({ error: "This token already has a property page", property: existing }, { status: 409 });
  }

  const property = await Property.create({
    ...data,
    tokenAddress,
    createdBy: session.sub,
    issuerAccountId: session.accountId,
    ...chain,
  });
  return NextResponse.json({ property }, { status: 201 });
}
