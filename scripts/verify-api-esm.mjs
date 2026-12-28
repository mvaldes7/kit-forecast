import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import { pathToFileURL } from "node:url";
import path from "node:path";

const outDir = path.resolve(".tmp-api-verify");
rmSync(outDir, { recursive: true, force: true });

try {
  execFileSync(
    path.resolve("node_modules/.bin/tsc"),
    ["-p", "tsconfig.api.json"],
    { stdio: "inherit" }
  );
  execFileSync(process.execPath, [path.resolve("scripts/verify-vercel-function-types.mjs")], {
    stdio: "inherit",
  });

  const entryUrl = pathToFileURL(path.join(outDir, "api/extract-study.js")).href;
  const mod = await import(entryUrl);
  if (typeof mod?.default?.fetch !== "function") {
    throw new Error("Compiled api/extract-study.js does not export default.fetch()");
  }

  const prevOrigins = process.env.ALLOWED_ORIGINS;
  const prevProtection = process.env.VERCEL_AUTH_PROTECTION_ENABLED;
  const prevToken = process.env.EXTRACT_AUTH_TOKEN;
  const prevDisabled = process.env.EXTRACTION_DISABLED;
  try {
    delete process.env.ALLOWED_ORIGINS;
    delete process.env.VERCEL_AUTH_PROTECTION_ENABLED;
    delete process.env.EXTRACT_AUTH_TOKEN;
    delete process.env.EXTRACTION_DISABLED;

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

    process.env.EXTRACTION_DISABLED = "true";
    const rDisabled = await mod.default.fetch(
      new Request("https://kit-forecast.vercel.app/api/extract-study", {
        method: "POST",
        headers: { origin: "https://kit-forecast.vercel.app" },
      })
    );
    if (rDisabled.status !== 503) {
      throw new Error(`Expected 503 when EXTRACTION_DISABLED=true, got ${rDisabled.status}`);
    }

    console.log("Verified unbundled NodeNext ESM api/extract-study.js loads and fails closed (403, 503, disabled 503).");
  } finally {
    if (prevOrigins === undefined) delete process.env.ALLOWED_ORIGINS;
    else process.env.ALLOWED_ORIGINS = prevOrigins;
    if (prevProtection === undefined) delete process.env.VERCEL_AUTH_PROTECTION_ENABLED;
    else process.env.VERCEL_AUTH_PROTECTION_ENABLED = prevProtection;
    if (prevToken === undefined) delete process.env.EXTRACT_AUTH_TOKEN;
    else process.env.EXTRACT_AUTH_TOKEN = prevToken;
    if (prevDisabled === undefined) delete process.env.EXTRACTION_DISABLED;
    else process.env.EXTRACTION_DISABLED = prevDisabled;
  }
} finally {
  rmSync(outDir, { recursive: true, force: true });
}
