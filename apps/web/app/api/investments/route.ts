import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import mongoose from "mongoose";
import { dbConnect } from "@/lib/db";
import { Investment } from "@/models/Investment";
import { Property } from "@/models/Property";
import { requireSession } from "@/lib/api/auth";
import { chainFieldsFor } from "@/lib/api/property-sync";

export const runtime = "nodejs";

const schema = z.object({
  propertyId: z.string(),
  shares: z.number().int().positive(),
  transactionId: z.string().min(5).max(120),
});

/** GET /api/investments — the caller's purchase history (display only; balances come from the chain). */
export async function GET(req: NextRequest) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;
  await dbConnect();
  const investments = await Investment.find({ user: session.sub }).populate("property").sort({ createdAt: -1 }).limit(200).lean();
  return NextResponse.json({ investments });
}

/**
 * POST /api/investments — record a purchase after it succeeded on-chain, and
 * refresh the property's cached availability from the chain.
 */
export async function POST(req: NextRequest) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;
  const parsed = schema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid data" }, { status: 400 });
  const data = parsed.data;

  await dbConnect();
  if (!mongoose.isValidObjectId(data.propertyId)) return NextResponse.json({ error: "Property not found" }, { status: 404 });
  const property = await Property.findById(data.propertyId);
  if (!property) return NextResponse.json({ error: "Property not found" }, { status: 404 });

  const investment = await Investment.findOneAndUpdate(
    { transactionId: data.transactionId },
    {
      $setOnInsert: {
        user: session.sub,
        property: property._id,
        shares: data.shares,
        amount: data.shares * property.pricePerShare,
        transactionId: data.transactionId,
      },
    },
    { upsert: true, new: true },
  );

  const chain = await chainFieldsFor(property.tokenAddress).catch(() => null);
  if (chain) {
    const { issuerAddress: _issuer, ...cached } = chain;
    property.set(cached);
    await property.save();
  }
  return NextResponse.json({ investment }, { status: 201 });
}
