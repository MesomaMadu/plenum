import { build } from "esbuild";
import { mkdir, copyFile } from "node:fs/promises";
await mkdir("static", { recursive: true });
const config = {
  bundle: true,
  platform: "node",
  target: "node22",
  format: "cjs",
  external: ["@forge/*"],
};
await Promise.all([
  build({
    ...config,
    entryPoints: ["src/resolver.js"],
    inject: ["src/transport.js"],
    outfile: "src/index.js",
  }),
  build({
    ...config,
    stdin: {
      contents: 'export * from "./src/review"; export * from "./src/sync";',
      resolveDir: process.cwd(),
    },
    outfile: "test-build.cjs",
  }),
  build({
    bundle: true,
    entryPoints: ["ui/app.js"],
    outfile: "static/app.js",
    minify: true,
  }),
  copyFile("ui/mark.svg", "static/mark.svg"),
  ...["index.html", "style.css"].map((name) =>
    copyFile("ui/" + name, "static/" + name),
  ),
]);
