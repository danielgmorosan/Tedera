import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { dbConnect } from "@/lib/db";
import { Property } from "@/models/Property";
import { requireSession } from "@/lib/api/auth";
import { z } from "zod";
import { propertyMetadataSchema } from "@/lib/api/property-schema";

const patchSchema = propertyMetadataSchema.partial().extend({ hidden: z.boolean().optional() });

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

async function findProperty(id: string) {
  await dbConnect();
  if (!mongoose.isValidObjectId(id)) return null;
  return Property.findById(id);
}

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params;
  const property = await findProperty(id);
  if (!property) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json({ property });
}

/** PATCH /api/properties/:id — the issuer edits the property's description, photos, etc. */
export async function PATCH(req: NextRequest, ctx: Ctx) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;
  const { id } = await ctx.params;
  const property = await findProperty(id);
  if (!property) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (property.issuerAddress !== session.evmAddress.toLowerCase()) {
    return NextResponse.json({ error: "Only the issuer can edit this property" }, { status: 403 });
  }

  const parsed = patchSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: "Invalid data", issues: parsed.error.issues }, { status: 400 });

  property.set(parsed.data);
  await property.save();
  return NextResponse.json({ property });
}
