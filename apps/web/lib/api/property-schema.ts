import { z } from "zod";

/** Editable, off-chain property details. */
export const propertyMetadataSchema = z.object({
  name: z.string().min(3).max(120),
  location: z.string().max(200).optional(),
  description: z.string().max(5000).optional(),
  type: z.enum(["forest", "solar", "real-estate"]).optional(),
  image: z.string().max(500).optional(),
  images: z.array(z.string().max(500)).max(20).optional(),
  expectedYield: z.number().min(0).max(100).optional(),
  sustainabilityScore: z.number().min(0).max(100).optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  area: z.string().max(100).optional(),
  established: z.string().max(50).optional(),
  documents: z.array(z.object({ name: z.string().max(120), url: z.string().url() })).max(20).optional(),
});

