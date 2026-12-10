import crypto from "crypto";
import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  HERITAGE_GALLERY_PRESETS,
  normalizeBookDocument,
} from "@/lib/halwa-book";
import {
  loadHalwaBookForAdmin,
  saveHalwaBookFromAdmin,
} from "@/lib/halwa-book-store";

export const dynamic = "force-dynamic";

const BOOK_MEDIA_BUCKET = "halwa-book-media";
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_CHAPTERS = 40;
const MAX_PAGES = 120;

type DetectedImageType = {
  mime: "image/jpeg" | "image/png" | "image/webp";
  ext: "jpg" | "png" | "webp";
};

function detectImageTypeByMagicBytes(buf: Buffer): DetectedImageType | null {
  if (buf.length < 12) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mime: "image/png", ext: "png" };
  }

  // WEBP: RIFF....WEBP
  if (
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }

  return null;
}

/**
 * GET /api/admin/halwa-book
 * Strictly Admin-only: loads full draft + published book state for CMS editing.
 */
export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (auth.error || !auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Unauthorized" },
      { status: auth.status }
    );
  }

  try {
    const loaded = await loadHalwaBookForAdmin();
    return NextResponse.json(
      {
        success: true,
        document: loaded.document,
        publishedCount: loaded.publishedDocument.pages.length,
        storageBackend: loaded.storageBackend,
        hasUnpublishedChanges: loaded.hasUnpublishedChanges,
        heritagePresets: HERITAGE_GALLERY_PRESETS,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (err) {
    console.error("[ADMIN HALWA BOOK GET] Error:", err);
    return NextResponse.json(
      { success: false, error: "Could not load Halwa Charithra CMS data." },
      { status: 500 }
    );
  }
}

/**
 * PUT /api/admin/halwa-book
 * Strictly Admin-only: saves draft or publishes Halwa Charithra chapters & pages.
 */
export async function PUT(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (auth.error || !auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Unauthorized" },
      { status: auth.status }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  if (!body || typeof body !== "object") {
    return NextResponse.json(
      { success: false, error: "Request body must be an object." },
      { status: 400 }
    );
  }

  const payload = body as {
    document?: unknown;
    mode?: unknown;
  };

  const mode = payload.mode === "publish" ? "publish" : "draft";
  const rawDoc = payload.document as Record<string, unknown> | undefined;

  if (!rawDoc || typeof rawDoc !== "object") {
    return NextResponse.json(
      { success: false, error: "Missing Halwa Charithra document payload." },
      { status: 400 }
    );
  }

  if (Array.isArray(rawDoc.chapters) && rawDoc.chapters.length > MAX_CHAPTERS) {
    return NextResponse.json(
      { success: false, error: `Maximum ${MAX_CHAPTERS} chapters allowed.` },
      { status: 400 }
    );
  }

  if (Array.isArray(rawDoc.pages) && rawDoc.pages.length > MAX_PAGES) {
    return NextResponse.json(
      { success: false, error: `Maximum ${MAX_PAGES} pages allowed.` },
      { status: 400 }
    );
  }

  const normalized = normalizeBookDocument(rawDoc);
  const publishedPages = normalized.pages.filter((p) => p.status === "published");
  if (mode === "publish" && publishedPages.length === 0) {
    return NextResponse.json(
      {
        success: false,
        error: "At least one page must be set to Published before publishing the book.",
      },
      { status: 400 }
    );
  }

  const saved = await saveHalwaBookFromAdmin({
    adminUserId: auth.user.id,
    adminEmail: auth.user.email ?? null,
    document: normalized,
    mode,
  });

  if (!saved.ok) {
    return NextResponse.json(
      { success: false, error: saved.error },
      { status: 500 }
    );
  }

  return NextResponse.json(
    {
      success: true,
      mode,
      document: saved.document,
      storageBackend: saved.storageBackend,
      hasUnpublishedChanges: mode === "draft",
    },
    { status: 200 }
  );
}

/**
 * POST /api/admin/halwa-book
 * Strictly Admin-only: uploads a historical photograph or illustration (JPEG/PNG/WebP, max 5 MB)
 * to Supabase Storage with strict magic-byte validation.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database service is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (auth.error || !auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Unauthorized" },
      { status: auth.status }
    );
  }

  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Storage backend is not configured." },
      { status: 503 }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, error: "Expected multipart form data with an image file." },
      { status: 400 }
    );
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json(
      { success: false, error: "No image file provided." },
      { status: 400 }
    );
  }

  if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(
      {
        success: false,
        error: "Image must be non-empty and no larger than 5 MB.",
      },
      { status: 400 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);
  const detected = detectImageTypeByMagicBytes(buffer);

  if (!detected) {
    return NextResponse.json(
      {
        success: false,
        error: "Unsupported image format. Only valid JPEG, PNG, or WebP files are accepted.",
      },
      { status: 400 }
    );
  }

  try {
    // Ensure public bucket exists (idempotent check)
    const { data: existingBucket } = await supabaseAdmin.storage.getBucket(
      BOOK_MEDIA_BUCKET
    );
    if (!existingBucket) {
      await supabaseAdmin.storage.createBucket(BOOK_MEDIA_BUCKET, {
        public: true,
        fileSizeLimit: MAX_IMAGE_BYTES,
        allowedMimeTypes: ["image/jpeg", "image/png", "image/webp"],
      });
    }

    const storagePath = `pages/${Date.now()}-${crypto.randomUUID()}.${detected.ext}`;
    const { error: uploadErr } = await supabaseAdmin.storage
      .from(BOOK_MEDIA_BUCKET)
      .upload(storagePath, buffer, {
        contentType: detected.mime,
        upsert: false,
        cacheControl: "31536000",
      });

    if (uploadErr) {
      console.error("[ADMIN HALWA BOOK UPLOAD] Failed:", uploadErr.message);
      return NextResponse.json(
        {
          success: false,
          error: "Could not upload image to storage. You can also select a heritage gallery preset.",
        },
        { status: 500 }
      );
    }

    const { data: publicUrlData } = supabaseAdmin.storage
      .from(BOOK_MEDIA_BUCKET)
      .getPublicUrl(storagePath);

    return NextResponse.json(
      {
        success: true,
        url: publicUrlData.publicUrl,
        mime: detected.mime,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("[ADMIN HALWA BOOK UPLOAD] Unexpected error:", err);
    return NextResponse.json(
      { success: false, error: "Unexpected error during image upload." },
      { status: 500 }
    );
  }
}
