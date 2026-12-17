/**
 * Validates that an imageUrl belongs strictly to our configured Cloudinary account
 * and resides directly within the authenticated user's dedicated upload folder
 * (`/<cloudName>/image/upload/(v<version>/)?chat_app_uploads/<userId>/<file>`).
 */
export function isValidCloudinaryUserUploadUrl(
  urlStr: string,
  userId: string,
  expectedCloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME
): boolean {
  if (!urlStr || !userId) return false;

  try {
    const parsed = new URL(urlStr);
    if (parsed.protocol !== "https:") return false;
    if (parsed.hostname !== "res.cloudinary.com") return false;
    if (parsed.username || parsed.password) return false;

    const rawPath = parsed.pathname;
    if (
      rawPath.includes("..") ||
      /%2e/i.test(rawPath) ||
      /%2f/i.test(rawPath) ||
      /%5c/i.test(rawPath) ||
      rawPath.includes("\\")
    ) {
      return false;
    }

    const segments = rawPath.split("/").filter(Boolean);
    // Minimum: [cloudName, "image", "upload", "chat_app_uploads", userId, publicId]
    if (segments.length < 6) return false;

    const [cloudName, resourceType, deliveryType, ...rest] = segments;

    if (expectedCloudName && cloudName !== expectedCloudName) {
      return false;
    }
    if (resourceType !== "image" || deliveryType !== "upload") {
      return false;
    }

    let cursor = 0;
    if (/^v\d+$/.test(rest[0])) {
      cursor = 1;
    }

    if (rest.length - cursor < 3) return false;
    if (rest[cursor] !== "chat_app_uploads") return false;
    if (rest[cursor + 1] !== userId) return false;

    const fileSegments = rest.slice(cursor + 2);
    if (fileSegments.some((seg) => !seg || seg === "." || seg === "..")) {
      return false;
    }

    return true;
  } catch {
    return false;
  }
}

/**
 * Cloudinary URL transformation utilities for automatic WebP/AVIF formatting,
 * quality compression, and responsive widths.
 */
export function getOptimizedImageUrl(
  url: string,
  options?: { width?: number; quality?: string | number }
): string {
  if (!url || !url.includes("res.cloudinary.com")) {
    return url;
  }

  const width = options?.width || 600;
  const quality = options?.quality || "auto";
  const transform = `f_auto,q_${quality},w_${width},c_limit`;

  return url.replace("/upload/", `/upload/${transform}/`);
}

/**
 * Returns a low-quality micro thumbnail URL for smooth blur placeholders.
 */
export function getBlurPlaceholderUrl(url: string): string {
  if (!url || !url.includes("res.cloudinary.com")) {
    return url;
  }
  return url.replace("/upload/", "/upload/f_auto,q_10,w_30,e_blur:1000/");
}
