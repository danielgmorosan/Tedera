/**
 * Portfolio data for the connected investor. Balances, prices and dividends
 * come from Hedera (ATS equities + TederaMarket); the API only supplies
 * property metadata and purchase history.
 */
import { getDividends, getHolderDividends, getListing, getShareBalance, marketContract, tinybarsToHbar } from "@/lib/market";

export interface PropertyHolding {
  propertyId: string;
  propertyName: string;
  propertyImage: string;
  location: string;
  category: string;
  tokenId: string;
  tokenAddress: string;
  sharesOwned: number;
  totalShares: number;
  pricePerShare: number;
  currentValue: number; // HBAR, valued at the current sale price
  investedAmount: number; // HBAR, from purchase history (falls back to current price)
  gainLoss: {
    amount: number;
    percentage: number; // % of investment returned through dividends
    isGain: boolean;
  };
  expectedYield: number;
  claimableDividends: number; // HBAR claimable now
  claimableIds: number[];
  totalDividendsReceived: number; // HBAR already claimed
  status: "active" | "sold";
}

export interface PortfolioMetrics {
  totalInvested: number;
  currentValue: number;
  totalProfit: number; // claimable now
  totalDividendsReceived: number;
  roi: number;
  totalReturn: { amount: number; percentage: number };
  totalHoldings: number;
  activeProperties: number;
  monthlyProfit: Array<{ month: string; amount: number }>;
  investmentHistory: Array<{ date: string; amount: number }>;
  monthlyChange: number;
}

interface PurchaseRecord {
  property: { _id: string } | string;
  amount: number;
  createdAt: string;
}

async function fetchAllProperties(): Promise<any[]> {
  const res = await fetch("/api/properties?pageSize=100");
  if (!res.ok) return [];
  return (await res.json()).properties ?? [];
}

async function fetchPurchases(authToken?: string): Promise<PurchaseRecord[]> {
  if (!authToken) return [];
  const res = await fetch("/api/investments", { headers: { Authorization: `Bearer ${authToken}` } });
  if (!res.ok) return [];
  return (await res.json()).investments ?? [];
}

const propertyIdOf = (p: PurchaseRecord["property"]) => (typeof p === "string" ? p : p?._id);

export async function fetchUserPortfolio(userAddress: string, authToken?: string): Promise<PropertyHolding[]> {
  const [properties, purchases] = await Promise.all([fetchAllProperties(), fetchPurchases(authToken)]);

  const results = await Promise.all(
    properties.map(async (property): Promise<PropertyHolding | null> => {
      try {
        if (!property.tokenAddress) return null;
        const sharesOwned = await getShareBalance(property.tokenAddress, userAddress);
        if (sharesOwned === 0) return null;

        const [listing, dividends] = await Promise.all([
          getListing(property.tokenAddress),
          getHolderDividends(property.tokenAddress, userAddress),
        ]);
        const price = listing?.pricePerShareHbar ?? property.pricePerShare ?? 0;
        const id = String(property._id);
        const recorded = purchases.filter((p) => propertyIdOf(p.property) === id).reduce((sum, p) => sum + p.amount, 0);
        const investedAmount = recorded > 0 ? recorded : sharesOwned * price;
        const received = dividends.claimedHbar;

        return {
          propertyId: id,
          propertyName: property.name,
          propertyImage: property.image || "/portfolio/building-img.png",
          location: property.location || "",
          category: property.type || "real-estate",
          tokenId: property.tokenId,
          tokenAddress: property.tokenAddress,
          sharesOwned,
          totalShares: listing?.maxShares ?? property.totalShares ?? 0,
          pricePerShare: price,
          currentValue: sharesOwned * price,
          investedAmount,
          gainLoss: {
            amount: received,
            percentage: investedAmount > 0 ? (received / investedAmount) * 100 : 0,
            isGain: true,
          },
          expectedYield: Number(property.expectedYield) || 0,
          claimableDividends: dividends.claimableHbar,
          claimableIds: dividends.claimableIds,
          totalDividendsReceived: received,
          status: listing?.open ? "active" : "sold",
        };
      } catch (error) {
        console.error(`Could not load holding for ${property.name}:`, error);
        return null;
      }
    }),
  );
  return results.filter((h): h is PropertyHolding => h !== null);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export async function calculatePortfolioMetrics(
  holdings: PropertyHolding[],
  userAddress?: string,
  authToken?: string,
): Promise<PortfolioMetrics> {
  const totalInvested = holdings.reduce((s, h) => s + h.investedAmount, 0);
  const currentValue = holdings.reduce((s, h) => s + h.currentValue, 0);
  const claimable = holdings.reduce((s, h) => s + h.claimableDividends, 0);
  const received = holdings.reduce((s, h) => s + h.totalDividendsReceived, 0);

  // Dividends earned per month (by payable date), for the last 5 months.
  const byMonth = new Map<string, number>();
  if (userAddress) {
    const market = marketContract();
    await Promise.all(
      holdings.map(async (h) => {
        const dividends = await getDividends(h.tokenAddress).catch(() => []);
        await Promise.all(
          dividends
            .filter((d) => !d.isDisabled && d.executionDate <= new Date())
            .map(async (d) => {
              const owed = tinybarsToHbar(await market.dividendOwed(h.tokenAddress, d.dividendId, userAddress));
              const key = `${d.executionDate.getFullYear()}-${d.executionDate.getMonth()}`;
              byMonth.set(key, (byMonth.get(key) ?? 0) + owed);
            }),
        );
      }),
    );
  }
  const now = new Date();
  const monthlyProfit = Array.from({ length: 5 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (4 - i), 1);
    return { month: MONTHS[d.getMonth()], amount: byMonth.get(`${d.getFullYear()}-${d.getMonth()}`) ?? 0 };
  });
  const [prev, last] = [monthlyProfit[3].amount, monthlyProfit[4].amount];
  const monthlyChange = prev > 0 ? ((last - prev) / prev) * 100 : 0;

  // Cumulative invested amount over the last 30 days, from purchase history.
  const purchases = await fetchPurchases(authToken);
  const investmentHistory = Array.from({ length: 30 }, (_, i) => {
    const day = new Date(now);
    day.setDate(day.getDate() - (29 - i));
    day.setHours(23, 59, 59, 999);
    const amount = purchases.filter((p) => new Date(p.createdAt) <= day).reduce((s, p) => s + p.amount, 0);
    return { date: day.toISOString().split("T")[0], amount };
  });

  const gain = currentValue - totalInvested + received + claimable;
  return {
    totalInvested,
    currentValue,
    totalProfit: claimable,
    totalDividendsReceived: received,
    roi: totalInvested > 0 ? (received / totalInvested) * 100 : 0,
    totalReturn: { amount: gain, percentage: totalInvested > 0 ? (gain / totalInvested) * 100 : 0 },
    totalHoldings: holdings.reduce((s, h) => s + h.sharesOwned, 0),
    activeProperties: holdings.length,
    monthlyProfit,
    investmentHistory,
    monthlyChange,
  };
}
