import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (name === "page.tsx") out.push(path);
  }
  return out;
}

/** `/format/[slug]` keeps the `/format/` prefix; a static route is exact. */
function canonicalMarker(publicPath: string): string {
  const dynamic = publicPath.indexOf("/[");
  if (dynamic === -1) return publicPath;
  return publicPath.slice(0, dynamic + 1);
}

function publicPathFromFile(file: string): string {
  const rel = file.slice(join(root, "app", "q").length).replace(/\/page\.tsx$/, "");
  return rel || "/";
}

function hasMetadataExport(source: string): boolean {
  return /export\s+(const\s+metadata\b|async\s+function\s+generateMetadata\b|function\s+generateMetadata\b|\{[^}]*\bmetadata\b)/.test(
    source,
  );
}

function importedSources(source: string): string {
  const chunks = [source];
  const seen = new Set<string>();
  for (const match of source.matchAll(/from\s+["'](@\/[^"']+)["']/g)) {
    const spec = match[1];
    if (!spec || seen.has(spec)) continue;
    seen.add(spec);
    const base = join(root, spec.slice(2));
    for (const suffix of ["", ".ts", ".tsx"]) {
      try {
        chunks.push(readFileSync(base + suffix, "utf8"));
        break;
      } catch {
        // try the next extension
      }
    }
  }
  return chunks.join("\n");
}

test("every internal listing route exports the public canonical", () => {
  const pages = walk(join(root, "app", "q"));
  assert.ok(pages.length >= 11);
  for (const file of pages) {
    const source = readFileSync(file, "utf8");
    const rel = file.slice(root.length + 1);
    assert.equal(hasMetadataExport(source), true, rel);
    const marker = canonicalMarker(publicPathFromFile(file));
    assert.match(importedSources(source), new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")), rel);
  }
});
