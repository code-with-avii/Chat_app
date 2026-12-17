"use client";

import { X, Loader2 } from "lucide-react";
import Image from "next/image";

interface ImagePreviewProps {
  previewUrl: string;
  isUploading: boolean;
  progress: number;
  onRemove: () => void;
}

export function ImagePreview({
  previewUrl,
  isUploading,
  progress,
  onRemove,
}: ImagePreviewProps) {
  return (
    <div className="relative inline-block m-2 rounded-xl overflow-hidden border border-border shadow-xs group bg-muted/30">
      <div className="relative size-20 sm:size-24 overflow-hidden rounded-xl">
        <Image
          src={previewUrl}
          alt="Selected attachment preview"
          fill
          className="object-cover"
          unoptimized
        />

        {/* Uploading progress overlay */}
        {isUploading && (
          <div className="absolute inset-0 bg-black/60 flex flex-col items-center justify-center p-2 text-white">
            <Loader2 className="size-5 animate-spin mb-1 text-primary-foreground" />
            <span className="text-[10px] font-bold tabular-nums">
              {progress}%
            </span>
            <div className="w-full h-1 bg-white/20 rounded-full mt-1.5 overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-150"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Remove / Cancel button */}
      <button
        type="button"
        onClick={onRemove}
        className="absolute top-1 right-1 size-5 rounded-full bg-black/70 text-white flex items-center justify-center hover:bg-black transition-colors shadow-xs cursor-pointer focus:outline-none focus:ring-1 focus:ring-white"
        aria-label="Remove image"
      >
        <X className="size-3" />
      </button>
    </div>
  );
}
