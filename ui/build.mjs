import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const templatePath = path.join(__dirname, "template.html");
const appEntryPath = path.join(__dirname, "app.js");
const distDir = path.join(rootDir, "dist");
const outPath = path.join(distDir, "app.html");
const watchMode = process.argv.includes("--watch");

async function buildOnce() {
  const result = await esbuild.build({
    entryPoints: [appEntryPath],
    bundle: true,
    format: "esm",
    minify: !watchMode,
    write: false,
    target: ["es2022"],
  });

  const jsCode = result.outputFiles[0].text;
  const template = fs.readFileSync(templatePath, "utf8");
  const html = template.replace("/* __BUNDLE_JS__ */", () => jsCode);

  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(outPath, html, "utf8");

  const stamp = watchMode ? `[${new Date().toLocaleTimeString()}] ` : "";
  console.log(`${stamp}Built ${outPath} (${(Buffer.byteLength(html, "utf8") / 1024).toFixed(1)} KiB)`);
}

await buildOnce();

if (watchMode) {
  let timer = null;
  let building = false;
  let pending = false;

  const triggerRebuild = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (building) {
        pending = true;
        return;
      }
      building = true;
      try {
        await buildOnce();
      } catch (err) {
        console.error("[build:ui] Build failed:", err?.message || err);
      } finally {
        building = false;
        if (pending) {
          pending = false;
          triggerRebuild();
        }
      }
    }, 80);
  };

  fs.watch(__dirname, { recursive: false }, (_eventType, filename) => {
    if (!filename || filename === "build.mjs") return;
    triggerRebuild();
  });

  console.log(`Watching ${__dirname} for UI changes...`);
}
