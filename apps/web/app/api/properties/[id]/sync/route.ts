import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { dbConnect } from "@/lib/db";
import { Property } from "@/models/Property";
import { chainFieldsFor } from "@/lib/api/property-sync";

export const runtime = "nodejs";

/**
 * POST /api/properties/:id/sync — refresh the cached sale figures from the chain.
 * Safe to call by anyone: it only copies on-chain state.
 */
export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  await dbConnect();
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const property = await Property.findById(id);
  if (!property) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const chain = await chainFieldsFor(property.tokenAddress);
  if (!chain) return NextResponse.json({ error: "Listing not found on-chain" }, { status: 409 });
  const { issuerAddress: _issuer, ...cached } = chain;
  property.set(cached);
  await property.save();
  return NextResponse.json({ property });
}
