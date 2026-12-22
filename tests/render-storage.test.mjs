import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { once } from "node:events";
import { renderStorage } from "../lib/render-storage.ts";

test("Render adapter retains read semantics and sends only the lock with a write", async (t) => {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.PLENUM_STORAGE_SECRET;
  const originalUri = process.env.MONGODB_URI;
  const originalPort = process.env.PORT;
  process.env.PLENUM_STORAGE_SECRET = randomBytes(48).toString("hex");
  process.env.MONGODB_URI = "test";
  process.env.PORT = "0";
  t.after(() => {
    for (const [key, value] of Object.entries({ PLENUM_STORAGE_SECRET: originalKey, MONGODB_URI: originalUri, PORT: originalPort })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const source = (await readFile(new URL("../scripts/storage-server.mjs", import.meta.url), "utf8"))
    .replace('import { getMongoStorage } from "../lib/mongo-store.ts";', `
      const getMongoStorage = async () => ({
        readWorkspace: async (owner) => owner === "missing" ? undefined : null,
        saveWorkspace: async (row) => row,
        writeProfile: async () => { throw Object.assign(Error(), {code:11000}); }
      });
    `).replace('"0.0.0.0"', '"127.0.0.1"') + "\nexport { server };";
  const { server } = await import("data:text/javascript;base64," + Buffer.from(source).toString("base64"));
  if (!server.listening) await once(server, "listening");
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = "http://127.0.0.1:" + server.address().port + "/storage";
  let request;
  t.mock.method(globalThis, "fetch", async (destination, options) => {
    assert.equal(destination, "https://plenum-storage.onrender.com/storage");
    assert.equal(options.redirect, "error");
    request = options;
    return originalFetch(url, options);
  });
  assert.equal((await originalFetch(url, {method:"POST"})).status, 401);
  const client = renderStorage();
  assert.equal(await client.readWorkspace("missing"), undefined);
  assert.equal(await client.readWorkspace("unchanged", "1"), null);
  const lock = {owner:"example", revision:2, lock_id:"test"};
  assert.deepEqual(await client.saveWorkspace({...lock, issuer:"excluded", state:{}}, {challenge:"test"}),lock);
  assert.doesNotMatch(request.body,/excluded/);
  assert.equal((await originalFetch(url, request)).status, 401);
  await assert.rejects(client.writeProfile("owner", {}), {code:11000});
});
