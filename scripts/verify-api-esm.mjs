import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const outDir = path.resolve(".tmp-api-verify");

try {
  rmSync(outDir, { recursive: true, force: true });
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tsc", "-p", "tsconfig.api.json"],
    { stdio: "inherit" }
  );

  // Load the unbundled NodeNext ESM compiled output directly in Node (matching @vercel/node)
  const compiledEntry = pathToFileURL(path.join(outDir, "api", "extract-study.js")).href;
  const mod = await import(compiledEntry);
  if (typeof mod.default?.fetch !== "function") {
    throw new Error("Compiled api/extract-study.js did not export default.fetch(request)");
  }

  const prevOrigins = process.env.ALLOWED_ORIGINS;
  const prevProtection = process.env.VERCEL_AUTH_PROTECTION_ENABLED;
  const prevToken = process.env.EXTRACT_AUTH_TOKEN;

  try {
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.VERCEL_AUTH_PROTECTION_ENABLED;
    delete process.env.EXTRACT_AUTH_TOKEN;

    const r403 = await mod.default.fetch(
      new Request("https://kit-forecast.vercel.app/api/extract-study", {
        method: "POST",
        headers: { origin: "https://kit-forecast.vercel.app" },
      })
    );
    if (r403.status !== 403) {
      throw new Error(`Expected 403 when ALLOWED_ORIGINS is unset, got ${r403.status}`);
    }

    process.env.ALLOWED_ORIGINS = "https://kit-forecast.vercel.app";
    const r503 = await mod.default.fetch(
      new Request("https://kit-forecast.vercel.app/api/extract-study", {
        method: "POST",
        headers: { origin: "https://kit-forecast.vercel.app" },
      })
    );
    if (r503.status !== 503) {
      throw new Error(`Expected 503 when protection flag is unset, got ${r503.status}`);
    }
    console.log("Verified unbundled NodeNext ESM api/extract-study.js loads and fails closed (403, 503).");
  } finally {
    if (prevOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevOrigins;
    if (prevProtection === undefined) delete process.env.VERCEL_AUTH_PROTECTION_ENABLED;
    else process.env.VERCEL_AUTH_PROTECTION_ENABLED = prevProtection;
    if (prevToken === undefined) delete process.env.EXTRACT_AUTH_TOKEN;
    else process.env.EXTRACT_AUTH_TOKEN = prevToken;
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
