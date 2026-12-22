// A failed production check leaves the previous Vercel deployment in service.
if (process.env.PLENUM_MONGO_TRANSPORT === "render") {
  if (process.env.PLENUM_STORAGE !== "mongodb") throw Error("Storage mode mismatch");
  const { renderStorage } = await import("../lib/render-storage.ts");
  const db = renderStorage();
  const owner = "0".repeat(64);
  try {
    const [workspace, profile] = await Promise.all([
      db.readWorkspace(owner),
      db.readProfile(owner),
    ]);
    if (workspace !== undefined || profile !== null)
      throw Error("Unexpected probe result");
    console.log("Verified signed MongoDB workspace and profile reads via Render");
  } catch {
    throw Error("Plenum storage readiness check failed. Check Render health, network access and credentials.");
  }
}
