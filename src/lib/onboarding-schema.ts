import { z } from "zod";

export const RESERVED_SUBDOMAINS = [
  "www", "app", "api", "admin", "platform", "dashboard", "auth",
  "mail", "support", "help", "status", "blog", "docs", "cdn",
  "static", "assets", "329", "lovable",
];

export const subdomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(3, "Subdomain must be at least 3 characters")
  .max(32, "Subdomain must be 32 characters or fewer")
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/, "Use lowercase letters, numbers, and hyphens only (no leading/trailing hyphen)")
  .refine((v) => !RESERVED_SUBDOMAINS.includes(v), "This subdomain is reserved");

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(72, "Password is too long")
  .refine((v) => /[a-z]/.test(v), "Add at least one lowercase letter")
  .refine((v) => /[A-Z]/.test(v), "Add at least one uppercase letter")
  .refine((v) => /\d/.test(v), "Add at least one number");

export const step1Schema = z.object({
  businessName: z.string().trim().min(2, "Business name is required").max(80, "Keep it under 80 characters"),
  subdomain: subdomainSchema,
  industry: z.enum(["yoga", "coworking", "venue", "custom"], { message: "Pick an industry template" }),
  adminEmail: z.string().trim().toLowerCase().email("Enter a valid email").max(120),
  adminPassword: passwordSchema,
});

export const step2Schema = z.object({
  logoUrl: z.string().min(1, "Upload a logo to continue"),
  bannerUrl: z.string().optional().default(""),
  primaryColor: z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Use a valid hex color"),
  secondaryColor: z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, "Use a valid hex color"),
});

export const step3Schema = z.object({
  modules: z.record(z.string(), z.boolean()).refine(
    (m) => Object.values(m).some(Boolean),
    "Activate at least one module",
  ),
  conciergeSetup: z.boolean(),
});

export const step4Schema = z.object({
  billingCardLast4: z.string().regex(/^\d{4}$/, "Enter a valid card number"),
  billingZip: z.string().trim().min(3, "ZIP / postal code required").max(10),
  stripeConnected: z.boolean(),
});

export const launchSchema = step1Schema
  .merge(step2Schema)
  .merge(step3Schema)
  .merge(step4Schema);

export type LaunchInput = z.infer<typeof launchSchema>;

/** Convert a ZodError into a flat field -> first message map. */
export function zodFieldErrors(err: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of err.issues) {
    const key = issue.path.join(".") || "_root";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
