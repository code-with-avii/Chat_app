import { parsePhoneNumberFromString, type CountryCode } from "libphonenumber-js";

export type QueryClassification =
  | { type: "email"; value: string }
  | { type: "phone"; value: string }
  | { type: "text"; value: string };

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Classifies an input query into an email, validated phone (E.164), or text query.
 * Normalizes phone numbers to E.164 format and emails to lowercase.
 */
export function classifyQuery(
  raw: string,
  defaultCountry: CountryCode = "US"
): QueryClassification {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { type: "text", value: "" };
  }

  // 1. Check basic email regex
  if (BASIC_EMAIL_REGEX.test(trimmed)) {
    return { type: "email", value: trimmed.toLowerCase() };
  }

  // 2. Check phone: requires at least 10 digits
  const digitCount = (trimmed.match(/\d/g) || []).length;
  if (digitCount >= 10) {
    try {
      const phoneNumber = parsePhoneNumberFromString(trimmed, defaultCountry);
      if (phoneNumber && phoneNumber.isValid()) {
        return { type: "phone", value: phoneNumber.format("E.164") };
      }
    } catch {
      // Ignore parse errors, fall through to text
    }
  }

  // 3. Fallback to generic text search
  return { type: "text", value: trimmed };
}
