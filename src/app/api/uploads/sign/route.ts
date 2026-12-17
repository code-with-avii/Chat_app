import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { cloudinary } from "@/lib/cloudinary";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function POST() {
  try {
    const session = await getSession();
    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const apiSecret = process.env.CLOUDINARY_API_SECRET;
    const apiKey = process.env.CLOUDINARY_API_KEY;
    const cloudName = process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME;
    const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET || "chat_signed_preset";

    if (!apiSecret || !apiKey || !cloudName) {
      return NextResponse.json(
        { error: "Cloudinary configuration is missing on server" },
        { status: 500 }
      );
    }

    // Unix timestamp in seconds
    const timestamp = Math.round(Date.now() / 1000);
    const folder = `chat_app_uploads/${session.user.id}`;
    const allowedFormats = "gif,jpeg,jpg,png,webp";

    // Sign ONLY the signable parameters
    const paramsToSign = {
      allowed_formats: allowedFormats,
      folder,
      timestamp,
      upload_preset: uploadPreset,
    };

    const signature = cloudinary.utils.api_sign_request(paramsToSign, apiSecret);

    return NextResponse.json(
      {
        signature,
        timestamp,
        folder,
        apiKey,
        cloudName,
        uploadPreset,
        allowedFormats: ["jpg", "jpeg", "png", "webp", "gif"],
      },
      {
        headers: { "Cache-Control": "private, no-store, max-age=0" },
      }
    );
  } catch (error: unknown) {
    const err = error as { message?: string };
    return NextResponse.json(
      { error: err.message || "Failed to generate upload signature" },
      { status: 500 }
    );
  }
}
