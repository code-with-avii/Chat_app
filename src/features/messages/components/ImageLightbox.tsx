"use client";

import * as React from "react";
import Image from "next/image";
import { Download, X } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface ImageLightboxProps {
  src: string;
  alt?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ImageLightbox({
  src,
  alt = "Full resolution image",
  open,
  onOpenChange,
}: ImageLightboxProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="max-w-4xl max-h-[92vh] p-1.5 bg-black/95 border-none shadow-2xl flex flex-col items-center justify-center overflow-hidden"
      >
        <DialogTitle className="sr-only">Image Preview</DialogTitle>

        {/* Top actions toolbar */}
        <div className="absolute top-3 right-3 z-50 flex items-center gap-2">
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            download
            className="size-8 rounded-full bg-white/10 hover:bg-white/20 text-white inline-flex items-center justify-center transition-colors focus:outline-none focus:ring-1 focus:ring-white cursor-pointer"
            aria-label="Download image"
          >
            <Download className="size-4" />
          </a>

          <Button
            size="icon"
            variant="ghost"
            onClick={() => onOpenChange(false)}
            className="size-8 rounded-full bg-white/10 hover:bg-white/20 text-white"
            aria-label="Close image preview"
          >
            <X className="size-4" />
          </Button>
        </div>

        {/* Main image */}
        <div className="relative w-full h-[80vh] flex items-center justify-center">
          <Image
            src={src}
            alt={alt}
            fill
            className="object-contain select-none"
            unoptimized
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
