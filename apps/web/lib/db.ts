import mongoose from "mongoose";

interface MongooseCache {
  conn: typeof mongoose | null;
  promise: Promise<typeof mongoose> | null;
}

const globalForMongoose = globalThis as unknown as { _mongooseCache?: MongooseCache };
const cached: MongooseCache = (globalForMongoose._mongooseCache ??= { conn: null, promise: null });

export async function dbConnect() {
  // Read inside the function so `next build` does not need the secret.
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not set");
  if (cached.conn) return cached.conn;
  cached.promise ??= mongoose.connect(uri, { dbName: process.env.MONGODB_DB || "tedera" });
  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null;
    throw err;
  }
  return cached.conn;
}
