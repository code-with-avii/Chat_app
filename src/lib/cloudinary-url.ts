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
