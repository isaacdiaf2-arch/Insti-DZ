import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const serverEntryPath = path.join(rootDir, ".output", "server", "index.mjs");
const nitroMetaPath = path.join(rootDir, ".output", "nitro.json");

if (!fs.existsSync(serverEntryPath)) {
  console.error(
    `[Insti DZ] Missing production server entry at ${serverEntryPath}. Run "npm run build" first.`,
  );
  process.exit(1);
}

if (fs.existsSync(nitroMetaPath)) {
  try {
    const meta = JSON.parse(fs.readFileSync(nitroMetaPath, "utf8"));
    if (meta?.preset && !String(meta.preset).startsWith("node")) {
      console.error(
        `[Insti DZ] Invalid Nitro build preset "${meta.preset}". Expected a Node server preset ("node-server"). Re-run "npm run build".`,
      );
      process.exit(1);
    }
  } catch (err) {
    console.warn("[Insti DZ] Warning: unable to inspect .output/nitro.json:", err);
  }
}

const resolvedHost = process.env.NITRO_HOST || process.env.HOST || "0.0.0.0";
const resolvedPort = process.env.NITRO_PORT || process.env.PORT || "3000";

process.env.HOST = resolvedHost;
process.env.NITRO_HOST = resolvedHost;
process.env.PORT = resolvedPort;
process.env.NITRO_PORT = resolvedPort;

console.log(`[Insti DZ] Starting TanStack Start Node server on http://${resolvedHost}:${resolvedPort}`);

await import(pathToFileURL(serverEntryPath).href);
