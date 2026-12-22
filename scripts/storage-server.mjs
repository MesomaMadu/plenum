import { createServer } from "node:http";
import { timingSafeEqual, createHmac } from "node:crypto";
import { getMongoStorage } from "../lib/mongo-store.ts";

const key = process.env.PLENUM_STORAGE_SECRET;
const seen = new Map();
const operations = new Set(["readWorkspace", "readProfile", "writeProfile", "readByGrant", "openWorkspace", "saveWorkspace"]);
const server = createServer(async (req, res) => {
  function send(status, data = null) {
    res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    res.end(JSON.stringify(data));
  }
  if (req.method === "GET" && req.url === "/health") return send(200, { live: true });
  if (req.method !== "POST" || req.url !== "/storage") return send(404);
  if (!key || key.length < 48 || !process.env.MONGODB_URI) return send(503);
  const signature = req.headers["x-signature"];
  const stamp = req.headers["x-time"];
  const nonce = req.headers["x-nonce"];
  if (!/^[0-9a-f]{64}$/.test(signature || "") || !/^\d{13}$/.test(stamp || "") ||
      Math.abs(Date.now() - Number(stamp)) > 120000 || !/^[a-f0-9-]{36}$/.test(nonce || "")) return send(401);
  try {
    const chunks = [];
    let size = 0;
    for await (const part of req) {
      size += part.length;
      if (size > 4500000) return send(413);
      chunks.push(part);
    }
    const body = Buffer.concat(chunks);
    const expected = createHmac("sha256", key).update(stamp + "." + nonce + ".").update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, "hex")) || seen.has(nonce)) return send(401);
    const now = Date.now();
    for (const [id, expiry] of seen) if (expiry < now) seen.delete(id);
    seen.set(nonce, Number(stamp) + 120000);
    const { op, args } = JSON.parse(body.toString("utf8"));
    if (!operations.has(op) || !Array.isArray(args)) return send(400);
    const db = await getMongoStorage();
    const value = await db[op](...args);
    return send(200, { value });
  } catch (error) {
    if (error?.code === 11000) return send(409);
    console.error("storage operation failed", error?.name === "MongoServerSelectionError" ? "connection" : "request");
    return send(503);
  }
});
server.requestTimeout = 30000;
server.listen(Number(process.env.PORT || 10000), "0.0.0.0", async () => {
  if (!process.env.MONGODB_URI) return;
  try {
    await (await getMongoStorage()).readWorkspace("0".repeat(64));
    console.log("Storage ready");
  } catch { console.error("Storage initialization failed"); }
});
