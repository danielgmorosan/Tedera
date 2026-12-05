import { Schema, models, model, Types } from "mongoose";

/**
 * Off-chain metadata for a property. The token, sale terms and ownership live
 * on-chain (ATS equity + TederaMarket listing); figures cached here
 * (pricePerShare, totalShares, availableShares) are refreshed from the chain
 * and are for display only.
 */
export interface IProperty {
  name: string;
  location?: string;
  description?: string;
  type?: "forest" | "solar" | "real-estate";
  image?: string;
  images?: string[];
  expectedYield?: number;
  sustainabilityScore?: number;
  tags?: string[];
  area?: string;
  established?: string;
  documents?: { name: string; url: string }[];

  // Issuer (owner of the ATS token and the market listing)
  createdBy: Types.ObjectId;
  issuerAccountId: string;
  issuerAddress: string; // lower-case EVM address

  // On-chain identifiers
  tokenId: string; // ATS diamond Hedera id, 0.0.x
  tokenAddress: string; // ATS diamond EVM address, lower-case
  symbol?: string;

  // Cached from TederaMarket (display only)
  totalShares: number;
  availableShares: number;
  pricePerShare: number; // HBAR
  status?: "open" | "closed";
  syncedAt?: Date;

  // Moderation: hides a listing from the marketplace without touching the chain
  hidden?: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

const PropertySchema = new Schema<IProperty>(
  {
    name: { type: String, required: true },
    location: { type: String },
    description: { type: String },
    type: { type: String, enum: ["forest", "solar", "real-estate"], default: "real-estate" },
    image: { type: String },
    images: [{ type: String }],
    expectedYield: { type: Number },
    sustainabilityScore: { type: Number },
    tags: [{ type: String }],
    area: { type: String },
    established: { type: String },
    documents: [{ name: String, url: String }],

    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    issuerAccountId: { type: String, required: true, index: true },
    issuerAddress: { type: String, required: true, index: true, lowercase: true },

    tokenId: { type: String, required: true },
    tokenAddress: { type: String, required: true, unique: true, lowercase: true },
    symbol: { type: String },

    totalShares: { type: Number, required: true },
    availableShares: { type: Number, required: true },
    pricePerShare: { type: Number, required: true },
    status: { type: String, enum: ["open", "closed"], default: "open" },
    syncedAt: { type: Date },

    hidden: { type: Boolean, default: false, index: true },
  },
  { timestamps: true },
);

export const Property = models.Property || model<IProperty>("Property", PropertySchema);
