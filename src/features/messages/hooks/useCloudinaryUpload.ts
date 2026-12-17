"use client";

import * as React from "react";
import { toast } from "sonner";

export interface UploadResult {
  url: string;
  width: number;
  height: number;
}

export function useCloudinaryUpload() {
  const [isUploading, setIsUploading] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const xhrRef = React.useRef<XMLHttpRequest | null>(null);

  const cancelUpload = React.useCallback(() => {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    setIsUploading(false);
    setProgress(0);
  }, []);

  const compressImage = async (file: File): Promise<Blob> => {
    // Preserve animated GIFs without re-encoding
    if (file.type === "image/gif") {
      return file;
    }

    return new Promise((resolve) => {
      const img = new Image();
      const objectUrl = URL.createObjectURL(file);

      img.onload = () => {
        URL.revokeObjectURL(objectUrl);
        const maxDimension = 1920;
        let { width, height } = img;

        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          return resolve(file);
        }

        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            resolve(blob || file);
          },
          "image/jpeg",
          0.85
        );
      };

      img.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        resolve(file);
      };

      img.src = objectUrl;
    });
  };

  const upload = async (file: File): Promise<UploadResult | null> => {
    const ALLOWED_TYPES = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/gif",
    ];

    if (!ALLOWED_TYPES.includes(file.type)) {
      toast.error(
        "Invalid file format. Please upload a JPEG, PNG, WEBP, or GIF image."
      );
      return null;
    }

    const MAX_SIZE = 5 * 1024 * 1024; // 5MB
    if (file.size > MAX_SIZE) {
      toast.error("Image file size must be less than 5MB.");
      return null;
    }

    setIsUploading(true);
    setProgress(0);
    setError(null);

    try {
      // 1. Client-side canvas compression/resizing
      const processedBlob = await compressImage(file);

      // 2. Fetch authenticated signature from /api/uploads/sign
      const signRes = await fetch("/api/uploads/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      if (!signRes.ok) {
        throw new Error("Failed to get upload authorization");
      }

      const signData = await signRes.json();

      // 3. Prepare FormData
      const formData = new FormData();
      formData.append("file", processedBlob, file.name);
      formData.append("api_key", signData.apiKey);
      formData.append("timestamp", signData.timestamp.toString());
      formData.append("signature", signData.signature);
      formData.append("folder", signData.folder);
      if (signData.uploadPreset) {
        formData.append("upload_preset", signData.uploadPreset);
      }
      formData.append("allowed_formats", "gif,jpeg,jpg,png,webp");

      // 4. Upload with XHR to track accurate progress and support cancel
      const result = await new Promise<UploadResult>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const percent = Math.round((event.loaded / event.total) * 100);
            setProgress(percent);
          }
        };

        xhr.onload = () => {
          xhrRef.current = null;
          if (xhr.status >= 200 && xhr.status < 300) {
            try {
              const resJson = JSON.parse(xhr.responseText);
              resolve({
                url: resJson.secure_url,
                width: resJson.width,
                height: resJson.height,
              });
            } catch {
              reject(new Error("Invalid response from media server"));
            }
          } else {
            reject(new Error(`Upload failed with status ${xhr.status}`));
          }
        };

        xhr.onerror = () => {
          xhrRef.current = null;
          reject(new Error("Network error during image upload"));
        };

        xhr.onabort = () => {
          xhrRef.current = null;
          reject(new Error("Upload cancelled"));
        };

        xhr.open(
          "POST",
          `https://api.cloudinary.com/v1_1/${signData.cloudName}/image/upload`
        );
        xhr.send(formData);
      });

      setIsUploading(false);
      setProgress(100);
      return result;
    } catch (err: unknown) {
      const e = err as { message?: string };
      if (e.message !== "Upload cancelled") {
        setError(e.message || "Failed to upload image");
        toast.error(e.message || "Failed to upload image");
      }
      setIsUploading(false);
      setProgress(0);
      return null;
    }
  };

  return {
    upload,
    isUploading,
    progress,
    error,
    cancelUpload,
  };
}
