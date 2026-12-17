"use client";

const INVITE_REF_STORAGE_KEY = "relay_invite_ref";
const TOKEN_REGEX = /^[a-f0-9]{32,128}$/i;

export function isValidInviteRefToken(value: string | null | undefined): value is string {
  return typeof value === "string" && TOKEN_REGEX.test(value.trim());
}

export function saveInviteRef(token: string | null | undefined): void {
  if (typeof window === "undefined") return;
  if (!isValidInviteRefToken(token)) return;
  try {
    window.sessionStorage.setItem(INVITE_REF_STORAGE_KEY, token.trim());
  } catch {
    // Ignore storage errors in restricted browsing contexts
  }
}

export function getInviteRef(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.sessionStorage.getItem(INVITE_REF_STORAGE_KEY);
    return isValidInviteRefToken(stored) ? stored.trim() : null;
  } catch {
    return null;
  }
}

export function clearInviteRef(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(INVITE_REF_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
