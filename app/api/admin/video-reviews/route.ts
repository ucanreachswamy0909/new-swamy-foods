import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { parseVideoSource, sanitizeMediaUrl } from "@/lib/homepage-config";
import { validateVideoContainerBuffer } from "@/lib/video-validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_STATUSES = new Set(["pending", "approved", "rejected"]);
const ALLOWED_VIDEO_MIME = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);
const MAX_VIDEO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

function isMissingTableError(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  return code === "42P01" || code === "PGRST205";
}

function isValidUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

async function logAdminAudit(
  userId: string,
  eventType: string,
  details: Record<string, unknown>
) {
  await supabaseAdmin
    .from("sf_audit_events")
    .insert({
      user_id: userId,
      event_type: eventType,
      route: "/api/admin/video-reviews",
      details,
    })
    .then(() => {});
}

export async function GET(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("sf_video_reviews")
    .select(
      "id, customer_name, title, description, video_url, thumbnail_url, product_id, status, is_published, display_order, created_at, updated_at"
    )
    .order("display_order", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(100);

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: true,
          videoReviews: [],
          migrationPending: true,
          notice:
            "The sf_video_reviews table is not installed yet. Apply migration 20261124_homepage_cms_video_reviews_newsletter.sql after approval.",
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { success: false, error: "Unable to load video reviews." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    {
      success: true,
      videoReviews: data || [],
      migrationPending: false,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const contentType = request.headers.get("content-type") || "";

  // Support direct video file upload to Supabase Storage ("video-reviews" bucket)
  if (contentType.includes("multipart/form-data")) {
    try {
      const formData = await request.formData();
      const file = formData.get("file");

      if (!(file instanceof File)) {
        return NextResponse.json(
          { success: false, error: "Select a valid MP4 or WebM video file." },
          { status: 400 }
        );
      }

      if (!ALLOWED_VIDEO_MIME.has(file.type)) {
        return NextResponse.json(
          {
            success: false,
            error: "Only MP4, WebM, or MOV video files are supported.",
          },
          { status: 400 }
        );
      }

      if (file.size <= 0 || file.size > MAX_VIDEO_UPLOAD_BYTES) {
        return NextResponse.json(
          {
            success: false,
            error: "Video file must be under 25 MB.",
          },
          { status: 400 }
        );
      }

      const ext =
        file.type === "video/webm"
          ? "webm"
          : file.type === "video/quicktime"
            ? "mov"
            : "mp4";
      const buffer = Buffer.from(await file.arrayBuffer());
      const validation = validateVideoContainerBuffer(buffer, file.type);
      if (!validation.ok) {
        return NextResponse.json(
          {
            success: false,
            error: validation.error,
          },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
      }

      const fileName = `reviews/${Date.now()}-${randomUUID()}.${ext}`;

      // Ensure bucket exists if possible, then upload
      await supabaseAdmin.storage
        .createBucket("swamy-video-reviews", { public: true })
        .catch(() => {});

      const { error: uploadError } = await supabaseAdmin.storage
        .from("swamy-video-reviews")
        .upload(fileName, buffer, {
          contentType: file.type,
          upsert: false,
        });

      if (uploadError) {
        console.error("Video upload failed:", uploadError.message);
        return NextResponse.json(
          {
            success: false,
            error:
              "Storage upload unavailable. Paste an approved HTTPS video URL (MP4/WebM/YouTube/Vimeo) instead.",
          },
          { status: 503 }
        );
      }

      const { data: pubUrl } = supabaseAdmin.storage
        .from("swamy-video-reviews")
        .getPublicUrl(fileName);

      await logAdminAudit(auth.user.id, "admin_video_file_uploaded", {
        path: fileName,
        size: file.size,
      });

      return NextResponse.json(
        {
          success: true,
          video_url: pubUrl.publicUrl,
        },
        { status: 201, headers: { "Cache-Control": "no-store" } }
      );
    } catch (error) {
      console.error("Multipart video upload error:", error);
      return NextResponse.json(
        { success: false, error: "Could not upload video file." },
        { status: 500 }
      );
    }
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const customerName = String(body.customer_name || "").trim();
  const title = String(body.title || "").trim();
  const description = String(body.description || "").trim().slice(0, 600);
  const rawVideoUrl = String(body.video_url || "").trim();
  const rawThumbUrl = String(body.thumbnail_url || "").trim();
  const rawProductId = String(body.product_id || "").trim();
  const status = String(body.status || "approved").trim();
  const isPublished =
    typeof body.is_published === "boolean" ? body.is_published : status === "approved";
  const displayOrderRaw = Number(body.display_order);
  const displayOrder =
    Number.isFinite(displayOrderRaw) && displayOrderRaw >= 0 && displayOrderRaw <= 10000
      ? Math.floor(displayOrderRaw)
      : 100;

  if (customerName.length < 1 || customerName.length > 80) {
    return NextResponse.json(
      { success: false, error: "Customer name must be 1 to 80 characters." },
      { status: 400 }
    );
  }

  if (title.length < 1 || title.length > 120) {
    return NextResponse.json(
      { success: false, error: "Review title must be 1 to 120 characters." },
      { status: 400 }
    );
  }

  const parsedVideo = parseVideoSource(rawVideoUrl);
  if (parsedVideo.kind === "invalid") {
    return NextResponse.json(
      {
        success: false,
        error:
          "Enter a valid HTTPS video URL (MP4/WebM, YouTube, or Vimeo) or a local /video path.",
      },
      { status: 400 }
    );
  }

  let safeThumb: string | null = null;
  if (rawThumbUrl) {
    safeThumb = sanitizeMediaUrl(rawThumbUrl, { allowRelative: true });
    if (!safeThumb) {
      return NextResponse.json(
        { success: false, error: "Thumbnail URL must be a valid HTTPS or /path URL." },
        { status: 400 }
      );
    }
  }

  const productId = rawProductId && isValidUuid(rawProductId) ? rawProductId : null;
  const safeStatus = ALLOWED_STATUSES.has(status) ? status : "pending";

  const { data, error } = await supabaseAdmin
    .from("sf_video_reviews")
    .insert({
      customer_name: customerName,
      title,
      description,
      video_url: rawVideoUrl,
      thumbnail_url: safeThumb,
      product_id: productId,
      status: safeStatus,
      is_published: safeStatus === "approved" ? isPublished : false,
      display_order: displayOrder,
      created_by: auth.user.id,
      updated_at: new Date().toISOString(),
    })
    .select("*")
    .single();

  if (error) {
    if (isMissingTableError(error)) {
      return NextResponse.json(
        {
          success: false,
          migrationPending: true,
          error:
            "The sf_video_reviews table is not installed yet. Run migration 20261124_homepage_cms_video_reviews_newsletter.sql first.",
        },
        { status: 503 }
      );
    }
    console.error("Video review insert failed:", error.message);
    return NextResponse.json(
      { success: false, error: "Could not save video review." },
      { status: 503 }
    );
  }

  await logAdminAudit(auth.user.id, "admin_video_review_created", {
    video_review_id: data.id,
    title: data.title,
    status: data.status,
  });

  return NextResponse.json(
    { success: true, videoReview: data },
    { status: 201, headers: { "Cache-Control": "no-store" } }
  );
}

export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid request payload." },
      { status: 400 }
    );
  }

  const id = String(body.id || "").trim();
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { success: false, error: "Valid video review ID is required." },
      { status: 400 }
    );
  }

  const updateValues: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (typeof body.customer_name === "string") {
    const v = body.customer_name.trim();
    if (v.length < 1 || v.length > 80) {
      return NextResponse.json(
        { success: false, error: "Customer name must be 1 to 80 characters." },
        { status: 400 }
      );
    }
    updateValues.customer_name = v;
  }

  if (typeof body.title === "string") {
    const v = body.title.trim();
    if (v.length < 1 || v.length > 120) {
      return NextResponse.json(
        { success: false, error: "Title must be 1 to 120 characters." },
        { status: 400 }
      );
    }
    updateValues.title = v;
  }

  if (typeof body.description === "string") {
    updateValues.description = body.description.trim().slice(0, 600);
  }

  if (typeof body.video_url === "string") {
    const v = body.video_url.trim();
    if (parseVideoSource(v).kind === "invalid") {
      return NextResponse.json(
        { success: false, error: "Invalid video URL." },
        { status: 400 }
      );
    }
    updateValues.video_url = v;
  }

  if (typeof body.thumbnail_url === "string") {
    const t = body.thumbnail_url.trim();
    if (!t) {
      updateValues.thumbnail_url = null;
    } else {
      const safe = sanitizeMediaUrl(t, { allowRelative: true });
      if (!safe) {
        return NextResponse.json(
          { success: false, error: "Invalid thumbnail URL." },
          { status: 400 }
        );
      }
      updateValues.thumbnail_url = safe;
    }
  }

  if (typeof body.product_id === "string") {
    const pid = body.product_id.trim();
    updateValues.product_id = pid && isValidUuid(pid) ? pid : null;
  }

  if (typeof body.status === "string") {
    if (!ALLOWED_STATUSES.has(body.status)) {
      return NextResponse.json(
        { success: false, error: "Status must be pending, approved, or rejected." },
        { status: 400 }
      );
    }
    updateValues.status = body.status;
    if (body.status !== "approved") {
      updateValues.is_published = false;
    }
  }

  if (typeof body.is_published === "boolean") {
    updateValues.is_published = body.is_published;
  }

  if (body.display_order !== undefined) {
    const num = Number(body.display_order);
    if (Number.isFinite(num) && num >= 0 && num <= 10000) {
      updateValues.display_order = Math.floor(num);
    }
  }

  const { data, error } = await supabaseAdmin
    .from("sf_video_reviews")
    .update(updateValues)
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error || !data) {
    return NextResponse.json(
      {
        success: false,
        error: error ? "Unable to update video review." : "Video review not found.",
      },
      { status: error ? 503 : 404 }
    );
  }

  await logAdminAudit(auth.user.id, "admin_video_review_updated", {
    video_review_id: data.id,
    status: data.status,
    is_published: data.is_published,
  });

  return NextResponse.json(
    { success: true, videoReview: data },
    { headers: { "Cache-Control": "no-store" } }
  );
}

export async function DELETE(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503 }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error },
      { status: auth.status }
    );
  }

  const url = new URL(request.url);
  const id = String(url.searchParams.get("id") || "").trim();
  if (!isValidUuid(id)) {
    return NextResponse.json(
      { success: false, error: "Valid video review ID is required." },
      { status: 400 }
    );
  }

  const { error } = await supabaseAdmin
    .from("sf_video_reviews")
    .delete()
    .eq("id", id);

  if (error) {
    return NextResponse.json(
      { success: false, error: "Unable to delete video review." },
      { status: 503 }
    );
  }

  await logAdminAudit(auth.user.id, "admin_video_review_deleted", {
    video_review_id: id,
  });

  return NextResponse.json(
    { success: true, deleted: true },
    { headers: { "Cache-Control": "no-store" } }
  );
}
