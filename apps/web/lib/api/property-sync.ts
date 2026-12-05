import { getListing } from "@/lib/market";

/** Reads the TederaMarket listing and returns the fields cached on Property. */
export async function chainFieldsFor(tokenAddress: string) {
  const listing = await getListing(tokenAddress);
  if (!listing) return null;
  return {
    issuerAddress: listing.issuer.toLowerCase(),
    totalShares: listing.maxShares,
    availableShares: listing.remaining,
    pricePerShare: listing.pricePerShareHbar,
    status: (listing.open ? "open" : "closed") as "open" | "closed",
    syncedAt: new Date(),
  };
}
