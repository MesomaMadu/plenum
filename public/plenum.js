import { Engine } from "./runtime/engine.js";
let running = false;
window.plenumRun = async (question, read, config) => {
  if (!config?.key || config.key === "demo")
    throw Error("An AI provider key is required.");
  if (running) throw Error("A request is already running.");
  running = true;
  try {
    const engine = new Engine({
      originUrl: location.origin,
      byokKey: config?.key,
      routerOverride: config?.router,
      modelOverride: config?.model,
    });
    await engine.loadTop();
    window.plenumRead = read;
    return await engine.run(question);
  } finally {
    delete window.plenumRead;
    running = false;
  }
};
