import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, "..");
const pluginsDir = path.join(os.homedir(), ".gemini", "config", "plugins");
const linkPath = path.join(pluginsDir, "token-usage");

fs.mkdirSync(pluginsDir, { recursive: true });

const linkType = process.platform === "win32" ? "junction" : "dir";
const markerFile = ".antigravity-dev-link";

if (process.platform === "win32") {
  // Antigravity on Windows skips directory junctions when scanning plugins/,
  // so create a real plugin directory that points mcp_config.json directly to this checkout.
  if (fs.existsSync(linkPath)) {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      fs.rmdirSync(linkPath);
    } else if (fs.existsSync(path.join(linkPath, markerFile))) {
      fs.rmSync(linkPath, { recursive: true, force: true });
    } else {
      console.error(`Target already exists and is not a link: ${linkPath}`);
      console.error("Remove or rename it manually, then re-run this script.");
      process.exit(1);
    }
  }

  fs.mkdirSync(path.join(linkPath, "assets"), { recursive: true });
  fs.copyFileSync(path.join(projectRoot, "plugin.json"), path.join(linkPath, "plugin.json"));
  const logoSrc = path.join(projectRoot, "assets", "logo.svg");
  if (fs.existsSync(logoSrc)) {
    fs.copyFileSync(logoSrc, path.join(linkPath, "assets", "logo.svg"));
  }

  const serverEntry = path.join(projectRoot, "server", "index.mjs");
  const mcpConfig = {
    mcpServers: {
      stats: {
        command: "node",
        args: [serverEntry],
      },
    },
  };
  fs.writeFileSync(
    path.join(linkPath, "mcp_config.json"),
    `${JSON.stringify(mcpConfig, null, 2)}\n`,
    "utf8"
  );
  fs.writeFileSync(path.join(linkPath, markerFile), `${projectRoot}\n`, "utf8");
  console.log(`Linked (dev proxy dir) ${linkPath} -> ${serverEntry}`);
} else {
  if (fs.existsSync(linkPath)) {
    const stat = fs.lstatSync(linkPath);
    if (stat.isSymbolicLink()) {
      fs.unlinkSync(linkPath);
    } else {
      console.error(`Target already exists and is not a link: ${linkPath}`);
      console.error("Remove or rename it manually, then re-run this script.");
      process.exit(1);
    }
  }

  fs.symlinkSync(projectRoot, linkPath, linkType);
  console.log(`Linked ${linkPath} -> ${projectRoot} (${linkType})`);
}
