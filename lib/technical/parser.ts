import * as cheerio from "cheerio";
import { XMLParser } from "fast-xml-parser";
import { matchesProjectDomain } from "@/lib/technical/ssrf";

export interface ParsedRobotsTxt {
  blocksAll: boolean;
  sitemaps: string[];
  disallowCount: number;
}

export interface ParsedSitemapXml {
  kind: "index" | "urlset" | "unknown";
  childSitemaps: string[];
  urls: string[];
}

export interface ParsedHtmlAudit {
  title: string | null;
  titleLength: number;
  metaDescription: string | null;
  metaDescriptionLength: number;
  canonicalUrl: string | null;
  metaRobots: string | null;
  isNoindex: boolean;
  h1Count: number;
  h1Text: string | null;
  h2Count: number;
  wordCount: number;
  totalImages: number;
  missingAltImages: number;
  internalLinksCount: number;
  schemaTypes: string[];
}

export function parseRobotsTxt(rawText: string): ParsedRobotsTxt {
  const lines = rawText.split(/\r?\n/);
  const sitemaps: string[] = [];
  let inWildcardAgent = false;
  let blocksAll = false;
  let disallowCount = 0;

  for (const rawLine of lines) {
    const clean = rawLine.split("#")[0]?.trim() ?? "";
    if (!clean) continue;

    const colonIdx = clean.indexOf(":");
    if (colonIdx === -1) continue;

    const directive = clean.slice(0, colonIdx).trim().toLowerCase();
    const value = clean.slice(colonIdx + 1).trim();

    if (directive === "sitemap" && value) {
      if (!sitemaps.includes(value)) sitemaps.push(value);
      continue;
    }

    if (directive === "user-agent") {
      inWildcardAgent = value === "*";
      continue;
    }

    if (directive === "disallow" && value) {
      disallowCount += 1;
      if (inWildcardAgent && value === "/") {
        blocksAll = true;
      }
    }
  }

  return {
    blocksAll,
    sitemaps,
    disallowCount,
  };
}

function asArray<T>(val: T | T[] | undefined | null): T[] {
  if (val === undefined || val === null) return [];
  return Array.isArray(val) ? val : [val];
}

function extractLoc(entry: unknown): string | null {
  if (typeof entry === "string") return entry.trim() || null;
  if (entry && typeof entry === "object") {
    const loc = (entry as Record<string, unknown>).loc;
    if (typeof loc === "string") return loc.trim() || null;
    if (loc && typeof loc === "object" && "#text" in (loc as Record<string, unknown>)) {
      const txt = (loc as Record<string, unknown>)["#text"];
      return typeof txt === "string" ? txt.trim() || null : null;
    }
  }
  return null;
}

export function parseSitemapXml(xmlText: string): ParsedSitemapXml {
  if (!xmlText.trim()) {
    return { kind: "unknown", childSitemaps: [], urls: [] };
  }

  const parser = new XMLParser({
    ignoreAttributes: true,
    trimValues: true,
  });

  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xmlText) as Record<string, unknown>;
  } catch {
    return { kind: "unknown", childSitemaps: [], urls: [] };
  }

  if (parsed.sitemapindex && typeof parsed.sitemapindex === "object") {
    const idx = parsed.sitemapindex as Record<string, unknown>;
    const childSitemaps = Array.from(
      new Set(
        asArray(idx.sitemap)
          .map(extractLoc)
          .filter((u): u is string => Boolean(u))
      )
    );
    return { kind: "index", childSitemaps, urls: [] };
  }

  if (parsed.urlset && typeof parsed.urlset === "object") {
    const urlset = parsed.urlset as Record<string, unknown>;
    const urls = Array.from(
      new Set(
        asArray(urlset.url)
          .map(extractLoc)
          .filter((u): u is string => Boolean(u))
      )
    );
    return { kind: "urlset", childSitemaps: [], urls };
  }

  return { kind: "unknown", childSitemaps: [], urls: [] };
}

function collectJsonLdTypes(node: unknown, out: Set<string>): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdTypes(item, out);
    return;
  }
  if (typeof node !== "object") return;

  const obj = node as Record<string, unknown>;
  const typeVal = obj["@type"];
  if (typeof typeVal === "string" && typeVal.trim()) {
    out.add(typeVal.trim());
  } else if (Array.isArray(typeVal)) {
    for (const t of typeVal) {
      if (typeof t === "string" && t.trim()) out.add(t.trim());
    }
  }

  if (obj["@graph"]) {
    collectJsonLdTypes(obj["@graph"], out);
  }
}

export function parseHtmlPage(
  html: string,
  pageUrl: string,
  projectDomain: string
): ParsedHtmlAudit {
  const $ = cheerio.load(html);

  const rawTitle = $("title").first().text().replace(/\s+/g, " ").trim();
  const title = rawTitle ? rawTitle.slice(0, 500) : null;

  const rawMetaDesc = (
    $('meta[name="description"]').attr("content") ??
    $('meta[name="Description"]').attr("content") ??
    ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const metaDescription = rawMetaDesc || null;

  const rawCanonical = $('link[rel="canonical"]').first().attr("href")?.trim() ?? "";
  let canonicalUrl: string | null = null;
  if (rawCanonical) {
    try {
      canonicalUrl = new URL(rawCanonical, pageUrl).toString().slice(0, 1000);
    } catch {
      canonicalUrl = rawCanonical.slice(0, 1000);
    }
  }

  const robotsContents: string[] = [];
  $('meta[name]').each((_, el) => {
    const name = ($(el).attr("name") ?? "").trim().toLowerCase();
    if (name === "robots" || name === "googlebot") {
      const content = ($(el).attr("content") ?? "").trim();
      if (content) robotsContents.push(content);
    }
  });
  const metaRobots = robotsContents.length > 0 ? robotsContents.join(", ").slice(0, 255) : null;
  const isNoindex = metaRobots ? /\bnoindex\b/i.test(metaRobots) : false;

  const h1Elements = $("h1");
  const h1Count = h1Elements.length;
  const h1FirstText = h1Elements.first().text().replace(/\s+/g, " ").trim();
  const h1Text = h1FirstText ? h1FirstText.slice(0, 500) : null;
  const h2Count = $("h2").length;

  let totalImages = 0;
  let missingAltImages = 0;
  $("img").each((_, el) => {
    totalImages += 1;
    const alt = $(el).attr("alt");
    if (alt === undefined || alt.trim().length === 0) {
      missingAltImages += 1;
    }
  });

  const internalTargets = new Set<string>();
  $("a[href]").each((_, el) => {
    const href = ($(el).attr("href") ?? "").trim();
    if (
      !href ||
      href.startsWith("#") ||
      /^(mailto:|tel:|javascript:|data:)/i.test(href)
    ) {
      return;
    }
    try {
      const resolved = new URL(href, pageUrl);
      if (
        (resolved.protocol === "http:" || resolved.protocol === "https:") &&
        matchesProjectDomain(resolved.hostname, projectDomain)
      ) {
        resolved.hash = "";
        internalTargets.add(resolved.toString());
      }
    } catch {
      // Ignore malformed href attributes
    }
  });

  const schemaTypeSet = new Set<string>();
  $('script[type="application/ld+json"]').each((_, el) => {
    const rawJson = $(el).contents().text().trim();
    if (!rawJson) return;
    try {
      const parsed = JSON.parse(rawJson);
      collectJsonLdTypes(parsed, schemaTypeSet);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });

  // Clone body and remove non-visible tags before counting words
  const bodyClone = $("body").clone();
  bodyClone.find("script, style, noscript, svg, template").remove();
  const bodyText = bodyClone.text().replace(/\s+/g, " ").trim();
  const wordCount = bodyText ? bodyText.split(" ").filter(Boolean).length : 0;

  return {
    title,
    titleLength: rawTitle.length,
    metaDescription,
    metaDescriptionLength: rawMetaDesc.length,
    canonicalUrl,
    metaRobots,
    isNoindex,
    h1Count,
    h1Text,
    h2Count,
    wordCount,
    totalImages,
    missingAltImages,
    internalLinksCount: internalTargets.size,
    schemaTypes: Array.from(schemaTypeSet),
  };
}
