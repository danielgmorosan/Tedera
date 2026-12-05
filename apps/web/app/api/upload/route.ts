import { NextRequest, NextResponse } from "next/server";
import { writeFile, mkdir } from "fs/promises";
import { join } from "path";
import crypto from "crypto";
import { requireSession } from "@/lib/api/auth";

export const runtime = "nodejs";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"],
]);

/**
 * POST /api/upload — stores a property photo.
 * On Vercel the filesystem is read-only, so production uses Vercel Blob
 * (set BLOB_READ_WRITE_TOKEN by connecting a Blob store to the project).
 * Locally, without the token, files go to public/uploads.
 */
export async function POST(req: NextRequest) {
  const session = requireSession(req);
  if (session instanceof NextResponse) return session;

  const data = await req.formData().catch(() => null);
  const file = data?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "No file uploaded" }, { status: 400 });

  const ext = ALLOWED.get(file.type);
  if (!ext) return NextResponse.json({ error: "Use a JPEG, PNG, WebP or GIF image" }, { status: 400 });
  if (file.size > MAX_BYTES) return NextResponse.json({ error: "Images must be under 10 MB" }, { status: 400 });

  const filename = `property-${Date.now()}-${crypto.randomBytes(6).toString("hex")}.${ext}`;

  if (process.env.BLOB_READ_WRITE_TOKEN) {
    const { put } = await import("@vercel/blob");
    const blob = await put(`properties/${filename}`, file, { access: "public", contentType: file.type });
    return NextResponse.json({ imageUrl: blob.url });
  }

  if (process.env.VERCEL) {
    return NextResponse.json({ error: "Image storage is not configured (connect a Vercel Blob store)" }, { status: 500 });
  }

  const dir = join(process.cwd(), "public", "uploads");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, filename), Buffer.from(await file.arrayBuffer()));
  return NextResponse.json({ imageUrl: `/uploads/${filename}` });
}
