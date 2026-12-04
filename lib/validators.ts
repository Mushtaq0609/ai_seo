import { z } from "zod";

const DOMAIN_REGEX = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i;

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function normalizeDomainInput(input: string): string {
  const trimmed = input.trim().toLowerCase();
  const withoutProtocol = trimmed.replace(/^https?:\/\//, "");
  const hostOnly = withoutProtocol.split("/")[0]?.split("?")[0]?.split("#")[0]?.split(":")[0] ?? "";
  return hostOnly;
}

export function normalizeWebsiteUrl(input: string): string {
  const trimmed = input.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Website URL must start with http:// or https://");
  }
  parsed.hash = "";
  return parsed.toString().replace(/\/+$/, "") || parsed.origin;
}

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
  email: z.string().trim().email("Enter a valid email address").max(255).toLowerCase(),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(128, "Password must be at most 128 characters"),
  workspaceName: z.string().trim().min(2).max(120).optional(),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255).toLowerCase(),
  password: z.string().min(1, "Password is required").max(128),
});

export const verifyEmailSchema = z.object({
  token: z.string().trim().min(16, "Verification token is required").max(256),
});

export const resendVerificationSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255).toLowerCase(),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(255).toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, "Reset token is required").max(256),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters")
    .max(128, "Password must be at most 128 characters"),
});

export const updateProfileSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(120),
});

export const deleteAccountSchema = z.object({
  password: z.string().min(1, "Current password is required to delete your account").max(128),
});

export const workspaceCreateSchema = z.object({
  name: z.string().trim().min(2, "Workspace name must be at least 2 characters").max(120),
});

export const workspaceUpdateSchema = z.object({
  name: z.string().trim().min(2, "Workspace name must be at least 2 characters").max(120),
});

export const reportingSettingsSchema = z.object({
  defaultDateRangeDays: z.union([z.literal(28), z.literal(90)]).default(28),
  compareMode: z.enum(["previous_period", "year_over_year"]).default("previous_period"),
  excludeFreshnessLagDays: z.boolean().default(true),
});

export const projectSchema = z
  .object({
    name: z.string().trim().min(2, "Project name must be at least 2 characters").max(120),
    websiteDomain: z
      .string()
      .trim()
      .min(3, "Website domain is required")
      .max(255)
      .transform(normalizeDomainInput)
      .refine((val) => DOMAIN_REGEX.test(val), {
        message: "Enter a valid domain such as example.com",
      }),
    websiteUrl: z
      .string()
      .trim()
      .min(10, "Website URL is required")
      .max(500)
      .refine(
        (val) => {
          try {
            normalizeWebsiteUrl(val);
            return true;
          } catch {
            return false;
          }
        },
        { message: "Enter a valid http:// or https:// URL" }
      )
      .transform(normalizeWebsiteUrl),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .default("UTC")
      .refine(isValidTimezone, { message: "Enter a valid IANA time zone (e.g., UTC, America/New_York)" }),
    country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/, "Country must be a 2-letter ISO code (e.g., US, GB, IN)")
      .default("US"),
    preferredReportingSettings: reportingSettingsSchema.optional(),
  });

export const projectUpdateSchema = projectSchema.partial().refine(
  (obj) => Object.keys(obj).length > 0,
  { message: "Provide at least one field to update" }
);
