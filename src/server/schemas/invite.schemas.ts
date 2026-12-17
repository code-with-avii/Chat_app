import { z } from "zod";
import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

const DEFAULT_COUNTRY_REGEX = /^[A-Z]{2}$/;

export const countryCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(DEFAULT_COUNTRY_REGEX, "Invalid country code")
  .optional();

export const emailValueSchema = z
  .string()
  .trim()
  .min(1, "Email is required")
  .max(254, "Email is too long")
  .email("Please enter a valid email address")
  .transform((val) => val.toLowerCase());

/**
 * Validates and normalizes a phone number string to E.164 format.
 */
export function normalizePhoneToE164(
  rawPhone: string,
  defaultCountry: CountryCode = "US"
): string | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;

  const digitCount = (trimmed.match(/\d/g) || []).length;
  if (digitCount < 7 || digitCount > 15) {
    return null;
  }

  try {
    const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);
    if (!parsed || !parsed.isValid()) {
      return null;
    }
    return parsed.format("E.164");
  } catch {
    return null;
  }
}

export const createInviteBodySchema = z
  .object({
    channel: z.enum(["email", "phone"]),
    value: z.string().trim().min(1, "Value is required").max(254),
    defaultCountry: countryCodeSchema,
  })
  .superRefine((data, ctx) => {
    if (data.channel === "email") {
      const parsed = emailValueSchema.safeParse(data.value);
      if (!parsed.success) {
        ctx.addIssue({
          code: "custom",
          path: ["value"],
          message: parsed.error.issues[0]?.message || "Please enter a valid email address",
        });
      }
      return;
    }

    const e164 = normalizePhoneToE164(
      data.value,
      (data.defaultCountry as CountryCode | undefined) ?? "US"
    );
    if (!e164) {
      ctx.addIssue({
        code: "custom",
        path: ["value"],
        message: "Please enter a valid mobile number (e.g. +14155552671)",
      });
    }
  });

export const acceptInviteBodySchema = z.object({
  token: z
    .string()
    .trim()
    .regex(/^[a-f0-9]{32,128}$/i, "Invalid invite token format")
    .optional(),
});

export const phoneVerificationRequestSchema = z.object({
  phone: z.string().trim().min(1, "Mobile number is required").max(32),
  defaultCountry: countryCodeSchema,
});

export const phoneVerificationVerifySchema = z.object({
  phone: z.string().trim().min(1, "Mobile number is required").max(32),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Verification code must be 6 digits"),
  defaultCountry: countryCodeSchema,
});
