import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const nextDir = path.join(rootDir, ".next");
const standaloneDir = path.join(nextDir, "standalone");

function fail(message) {
  console.error(`[package:standalone] ERROR: ${message}`);
  process.exit(1);
}

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return false;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
  return true;
}

if (!fs.existsSync(standaloneDir)) {
  fail("Missing .next/standalone directory. Run 'npm run build' first.");
}

const serverEntry = path.join(standaloneDir, "server.js");
if (!fs.existsSync(serverEntry)) {
  fail("Missing .next/standalone/server.js. Verify next.config.ts sets output: 'standalone'.");
}

const staticSrc = path.join(nextDir, "static");
const staticDest = path.join(standaloneDir, ".next", "static");
if (!fs.existsSync(staticSrc)) {
  fail("Missing .next/static directory. Run 'npm run build' first.");
}
copyDirSync(staticSrc, staticDest);

const publicSrc = path.join(rootDir, "public");
const publicDest = path.join(standaloneDir, "public");
const hasPublicDir = copyDirSync(publicSrc, publicDest);

const prismaSrc = path.join(rootDir, "prisma");
const prismaDest = path.join(standaloneDir, "prisma");
if (!fs.existsSync(path.join(prismaSrc, "schema.prisma"))) {
  fail("Missing prisma/schema.prisma.");
}
if (!fs.existsSync(path.join(prismaSrc, "migrations"))) {
  fail("Missing prisma/migrations.");
}
fs.mkdirSync(prismaDest, { recursive: true });
fs.copyFileSync(path.join(prismaSrc, "schema.prisma"), path.join(prismaDest, "schema.prisma"));
if (fs.existsSync(path.join(prismaSrc, "seed.ts"))) {
  fs.copyFileSync(path.join(prismaSrc, "seed.ts"), path.join(prismaDest, "seed.ts"));
}
copyDirSync(path.join(prismaSrc, "migrations"), path.join(prismaDest, "migrations"));

const pdfFontsDir = path.join(standaloneDir, "node_modules", "pdfkit", "js", "standard-fonts");
const pdfDataDir = path.join(standaloneDir, "node_modules", "pdfkit", "js", "data");
if (!fs.existsSync(pdfFontsDir)) {
  fail(
    "Missing pdfkit/js/standard-fonts inside .next/standalone/node_modules/pdfkit. Check outputFileTracingIncludes in next.config.ts."
  );
}

const fontFiles = fs
  .readdirSync(pdfFontsDir)
  .filter((name) => /\.(afm|cjs|mjs)$/i.test(name));
if (fontFiles.length === 0) {
  fail(
    "No font files found in .next/standalone/node_modules/pdfkit/js/standard-fonts."
  );
}

const checks = {
  serverEntry: fs.existsSync(serverEntry),
  staticAssetsCopied: fs.existsSync(staticDest),
  publicDirCopied: hasPublicDir ? fs.existsSync(publicDest) : "skipped (no public/ directory)",
  prismaSchemaCopied: fs.existsSync(path.join(prismaDest, "schema.prisma")),
  prismaMigrationsCopied: fs.existsSync(path.join(prismaDest, "migrations")),
  pdfkitStandardFontsCount: fontFiles.length,
  pdfkitDataPresent: fs.existsSync(pdfDataDir),
};

console.log("[package:standalone] Standalone bundle verified successfully:");
console.log(JSON.stringify(checks, null, 2));
