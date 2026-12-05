import { NextRequest, NextResponse } from "next/server";
import mongoose from "mongoose";
import { ethers } from "ethers";
import { dbConnect } from "@/lib/db";
import { Property } from "@/models/Property";
import MarketArtifact from "@/lib/contracts/TederaMarket.json";
import { hederaConfig, marketAddress } from "@/lib/ats/config";

export const runtime = "nodejs";

const iface = new ethers.utils.Interface(MarketArtifact.abi);
const MAX_PAGES = 5;

interface MirrorLog {
  address: string;
  data: string;
  topics: string[];
  timestamp: string;
  transaction_hash: string;
}

/**
 * GET /api/properties/:id/activity — TederaMarket events for this property,
 * read from the Hedera mirror node.
 */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  await dbConnect();
  if (!mongoose.isValidObjectId(id)) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const property = await Property.findById(id).lean<any>();
  if (!property) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!marketAddress) return NextResponse.json({ events: [] });

  const token = String(property.tokenAddress).toLowerCase();
  const events: any[] = [];
  let url: string | null = `${hederaConfig.mirrorNode}contracts/${marketAddress}/results/logs?order=desc&limit=100`;

  for (let page = 0; url && page < MAX_PAGES; page++) {
    const res: Response = await fetch(url, { cache: "no-store" });
    if (!res.ok) break;
    const body = await res.json();
    for (const log of (body.logs ?? []) as MirrorLog[]) {
      let parsed: ethers.utils.LogDescription;
      try {
        parsed = iface.parseLog({ data: log.data, topics: log.topics.filter(Boolean) });
      } catch {
        continue;
      }
      if (String(parsed.args.token ?? "").toLowerCase() !== token) continue;
      const timestamp = new Date(Number(log.timestamp.split(".")[0]) * 1000).toISOString();
      const base = { id: `${log.transaction_hash}-${parsed.name}`, timestamp, transactionId: log.transaction_hash };
      const hbar = (v: ethers.BigNumber) => `${ethers.utils.formatUnits(v, 8)} HBAR`;

      switch (parsed.name) {
        case "ListingCreated":
          events.push({ ...base, type: "mint", title: "Listed for sale", description: `${parsed.args.maxShares} shares offered at ${hbar(parsed.args.pricePerShare)} each`, user: parsed.args.issuer });
          break;
        case "ListingUpdated":
          events.push({ ...base, type: "update", title: parsed.args.active ? "Sale updated" : "Sale paused", description: `Price ${hbar(parsed.args.pricePerShare)} per share` });
          break;
        case "SharesPurchased":
          events.push({ ...base, type: "buy", title: "Shares purchased", description: "An investor bought shares", amount: `${parsed.args.shares} shares (${hbar(parsed.args.cost)})`, user: parsed.args.buyer });
          break;
        case "DividendFunded":
          events.push({ ...base, type: "distribution", title: `Dividend #${parsed.args.dividendId} funded`, description: "The issuer deposited HBAR for a dividend payout", amount: hbar(parsed.args.amount) });
          break;
        case "DividendClaimed":
          events.push({ ...base, type: "distribution", title: `Dividend #${parsed.args.dividendId} claimed`, description: "A holder claimed their dividend", amount: hbar(parsed.args.amount), user: parsed.args.holder });
          break;
      }
    }
    const next: string | undefined = body.links?.next;
    url = next ? new URL(next, hederaConfig.mirrorNode).toString() : null;
  }

  return NextResponse.json({ events });
}
