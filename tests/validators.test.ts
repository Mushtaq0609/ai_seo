import { describe, expect, it } from "vitest";
import {
  normalizeDomainInput,
  normalizeWebsiteUrl,
  projectSchema,
  registerSchema,
} from "@/lib/validators";

describe("Input validators", () => {
  it("normalizes domain input cleanly", () => {
    expect(normalizeDomainInput("HTTPS://Example.COM/blog?a=1")).toBe("example.com");
    expect(normalizeDomainInput("  sub.domain.co.uk  ")).toBe("sub.domain.co.uk");
  });

  it("normalizes valid website URLs and rejects invalid protocols", () => {
    expect(normalizeWebsiteUrl("https://example.com/")).toBe("https://example.com");
    expect(() => normalizeWebsiteUrl("javascript:alert(1)")).toThrow();
    expect(() => normalizeWebsiteUrl("not-a-url")).toThrow();
  });

  it("validates project payload and rejects bad domain/URL/country/timezone", () => {
    const valid = projectSchema.safeParse({
      name: "My Blog",
      websiteDomain: "https://Blog.Example.com/test",
      websiteUrl: "https://blog.example.com/",
      timezone: "America/New_York",
      country: "us",
    });
    expect(valid.success).toBe(true);
    if (valid.success) {
      expect(valid.data.websiteDomain).toBe("blog.example.com");
      expect(valid.data.websiteUrl).toBe("https://blog.example.com");
      expect(valid.data.country).toBe("US");
    }

    const invalid = projectSchema.safeParse({
      name: "Bad",
      websiteDomain: "invalid domain",
      websiteUrl: "ftp://example.com",
      timezone: "Mars/Olympus",
      country: "USA",
    });
    expect(invalid.success).toBe(false);
  });

  it("enforces password minimum length in registration schema", () => {
    const short = registerSchema.safeParse({
      name: "Alex",
      email: "alex@example.com",
      password: "short",
    });
    expect(short.success).toBe(false);
  });
});
