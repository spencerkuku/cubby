// Used by .github/workflows/sync-upstream.yml.
//
// After merging a new upstream version, put this deployment's own settings back into
// wrangler.jsonc: the Deploy to Cloudflare button writes things like the D1 database_id and
// resource names into the copied repository, and an upstream merge must never drop them
// (a missing database_id could point the Worker at a new, empty database).
//
// Usage: node keep-deploy-settings.mjs <deployment's wrangler.jsonc before merge> <merged wrangler.jsonc>
// Upstream's new settings (bindings, flags, comments) are kept; only the values below are restored.

import { readFileSync, writeFileSync } from "node:fs";
import { applyEdits, modify, parse } from "jsonc-parser";

const [minePath, mergedPath] = process.argv.slice(2);
if (!minePath || !mergedPath) {
  console.error("usage: keep-deploy-settings.mjs <mine> <merged>");
  process.exit(2);
}

const opts = { allowTrailingComma: true, disallowComments: false };
const mine = parse(readFileSync(minePath, "utf8"), [], opts) ?? {};
let text = readFileSync(mergedPath, "utf8");
const fmt = { formattingOptions: { insertSpaces: true, tabSize: 2 } };
const restored = [];

function set(path, value) {
  if (value === undefined) return;
  const current = parse(text, [], opts);
  let cur = current;
  for (const key of path) cur = cur?.[key];
  if (JSON.stringify(cur) === JSON.stringify(value)) return;
  text = applyEdits(text, modify(text, path, value, fmt));
  restored.push(path.join("."));
}

// Top-level settings that belong to this deployment.
for (const key of ["name", "account_id", "routes", "route", "workers_dev", "preview_urls"]) set([key], mine[key]);

// Per-binding resource identity, matched by binding name.
const perBinding = {
  d1_databases: ["database_name", "database_id", "preview_database_id"],
  r2_buckets: ["bucket_name", "preview_bucket_name", "jurisdiction"],
  kv_namespaces: ["id", "preview_id"],
};
for (const [section, fields] of Object.entries(perBinding)) {
  const ours = Array.isArray(mine[section]) ? mine[section] : [];
  for (const entry of ours) {
    const merged = parse(text, [], opts)?.[section];
    const index = Array.isArray(merged) ? merged.findIndex((b) => b?.binding === entry?.binding) : -1;
    if (index === -1) continue; // upstream removed this binding; nothing to restore into
    for (const field of fields) set([section, index, field], entry[field]);
  }
}

writeFileSync(mergedPath, text);
console.log(restored.length ? `Kept this deployment's settings: ${restored.join(", ")}` : "No deployment-specific settings to restore.");
