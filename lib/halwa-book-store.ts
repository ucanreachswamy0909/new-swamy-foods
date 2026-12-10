import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import {
  filterPublishedHalwaBook,
  getDefaultHalwaBook,
  normalizeBookDocument,
  type HalwaBookDocument,
} from "@/lib/halwa-book";

const AUDIT_EVENT_DRAFT = "halwa_book_draft_saved";
const AUDIT_EVENT_PUBLISHED = "halwa_book_published";
const AUDIT_ROUTE = "/api/admin/halwa-book";

function isMissingRelationError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    msg.includes("does not exist") ||
    msg.includes("could not find")
  );
}

export type LoadedHalwaBookResult = {
  document: HalwaBookDocument;
  publishedDocument: HalwaBookDocument;
  storageBackend: "sf_halwa_book_store" | "sf_audit_events" | "default";
  hasUnpublishedChanges: boolean;
};

/**
 * Loads the latest Halwa Charithra book state safely from Supabase:
 * 1. Dedicated `public.sf_halwa_book_store` table (if optional migration is applied).
 * 2. Fallback to existing live `public.sf_audit_events` ledger (works immediately
 *    on Production without requiring any new Production SQL migration!).
 * 3. Fallback to verified default Telugu chapters/pages.
 */
export async function loadHalwaBookForAdmin(): Promise<LoadedHalwaBookResult> {
  const defaultDoc = getDefaultHalwaBook();

  if (!isSupabaseAdminConfigured) {
    return {
      document: defaultDoc,
      publishedDocument: filterPublishedHalwaBook(defaultDoc),
      storageBackend: "default",
      hasUnpublishedChanges: false,
    };
  }

  // 1. Try dedicated table if installed
  const tableRes = await supabaseAdmin
    .from("sf_halwa_book_store")
    .select("book_key, draft_json, published_json, updated_at, published_at")
    .eq("book_key", "halwa_charithra")
    .maybeSingle();

  if (!tableRes.error && tableRes.data) {
    const draftDoc = normalizeBookDocument(
      tableRes.data.draft_json ?? tableRes.data.published_json ?? defaultDoc
    );
    const pubDoc = normalizeBookDocument(
      tableRes.data.published_json ?? tableRes.data.draft_json ?? defaultDoc
    );
    const hasUnpublished =
      JSON.stringify(draftDoc.pages) !== JSON.stringify(pubDoc.pages) ||
      JSON.stringify(draftDoc.chapters) !== JSON.stringify(pubDoc.chapters) ||
      draftDoc.bookTitleTe !== pubDoc.bookTitleTe;

    return {
      document: {
        ...draftDoc,
        updatedAt: tableRes.data.updated_at || draftDoc.updatedAt,
        publishedAt: tableRes.data.published_at || pubDoc.publishedAt,
      },
      publishedDocument: filterPublishedHalwaBook({
        ...pubDoc,
        publishedAt: tableRes.data.published_at || pubDoc.publishedAt,
      }),
      storageBackend: "sf_halwa_book_store",
      hasUnpublishedChanges: hasUnpublished,
    };
  }

  // 2. Authoritative live fallback using existing `public.sf_audit_events`
  if (!tableRes.error || isMissingRelationError(tableRes.error)) {
    const [latestAnyRes, latestPubRes] = await Promise.all([
      supabaseAdmin
        .from("sf_audit_events")
        .select("event_type, details, created_at")
        .in("event_type", [AUDIT_EVENT_DRAFT, AUDIT_EVENT_PUBLISHED])
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("sf_audit_events")
        .select("event_type, details, created_at")
        .eq("event_type", AUDIT_EVENT_PUBLISHED)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const latestAnyDetails =
      latestAnyRes.data?.details && typeof latestAnyRes.data.details === "object"
        ? (latestAnyRes.data.details as Record<string, unknown>)
        : null;
    const latestPubDetails =
      latestPubRes.data?.details && typeof latestPubRes.data.details === "object"
        ? (latestPubRes.data.details as Record<string, unknown>)
        : null;

    const draftDoc = latestAnyDetails?.book
      ? normalizeBookDocument(latestAnyDetails.book)
      : defaultDoc;

    const pubDoc = latestPubDetails?.book
      ? normalizeBookDocument(latestPubDetails.book)
      : defaultDoc;

    const hasUnpublished =
      Boolean(latestAnyRes.data) && latestAnyRes.data?.event_type === AUDIT_EVENT_DRAFT;

    return {
      document: {
        ...draftDoc,
        updatedAt: latestAnyRes.data?.created_at || draftDoc.updatedAt,
        publishedAt: latestPubRes.data?.created_at || pubDoc.publishedAt,
      },
      publishedDocument: filterPublishedHalwaBook({
        ...pubDoc,
        publishedAt: latestPubRes.data?.created_at || pubDoc.publishedAt,
      }),
      storageBackend: latestAnyRes.data || latestPubRes.data ? "sf_audit_events" : "default",
      hasUnpublishedChanges: hasUnpublished,
    };
  }

  return {
    document: defaultDoc,
    publishedDocument: filterPublishedHalwaBook(defaultDoc),
    storageBackend: "default",
    hasUnpublishedChanges: false,
  };
}

/**
 * Public reader loader — returns ONLY published chapters & pages.
 */
export async function loadPublishedHalwaBook(): Promise<HalwaBookDocument> {
  const loaded = await loadHalwaBookForAdmin();
  return loaded.publishedDocument;
}

/**
 * Persists Admin draft or publishes changes.
 * Writes to `sf_halwa_book_store` if installed AND always logs an immutable audit
 * snapshot in `public.sf_audit_events` so live persistence works even without new SQL.
 */
export async function saveHalwaBookFromAdmin(params: {
  adminUserId: string;
  adminEmail?: string | null;
  document: HalwaBookDocument;
  mode: "draft" | "publish";
}): Promise<{
  ok: true;
  document: HalwaBookDocument;
  storageBackend: "sf_halwa_book_store" | "sf_audit_events";
} | { ok: false; error: string }> {
  if (!isSupabaseAdminConfigured) {
    return { ok: false, error: "Database is not configured." };
  }

  const nowIso = new Date().toISOString();
  const normalized = normalizeBookDocument(params.document);
  const nextDoc: HalwaBookDocument = {
    ...normalized,
    version: (normalized.version || 1) + 1,
    updatedAt: nowIso,
    publishedAt: params.mode === "publish" ? nowIso : normalized.publishedAt ?? null,
  };

  let storageBackend: "sf_halwa_book_store" | "sf_audit_events" = "sf_audit_events";

  // Attempt dedicated table write if available
  const existingRow = await supabaseAdmin
    .from("sf_halwa_book_store")
    .select("book_key, published_json, published_at")
    .eq("book_key", "halwa_charithra")
    .maybeSingle();

  if (!existingRow.error) {
    const upsertPayload: Record<string, unknown> = {
      book_key: "halwa_charithra",
      draft_json: nextDoc,
      updated_by: params.adminUserId,
      updated_at: nowIso,
    };
    if (params.mode === "publish") {
      upsertPayload.published_json = nextDoc;
      upsertPayload.published_at = nowIso;
    } else if (existingRow.data?.published_json) {
      upsertPayload.published_json = existingRow.data.published_json;
      upsertPayload.published_at = existingRow.data.published_at;
    }

    const upsertRes = await supabaseAdmin
      .from("sf_halwa_book_store")
      .upsert(upsertPayload, { onConflict: "book_key" });

    if (!upsertRes.error) {
      storageBackend = "sf_halwa_book_store";
    }
  }

  // Always record authoritative revision & audit trail in existing `public.sf_audit_events`
  const auditRes = await supabaseAdmin.from("sf_audit_events").insert({
    user_id: params.adminUserId,
    event_type: params.mode === "publish" ? AUDIT_EVENT_PUBLISHED : AUDIT_EVENT_DRAFT,
    route: AUDIT_ROUTE,
    details: {
      actor_email: params.adminEmail ?? null,
      mode: params.mode,
      chapter_count: nextDoc.chapters.length,
      page_count: nextDoc.pages.length,
      published_page_count: nextDoc.pages.filter((p) => p.status === "published").length,
      book: nextDoc,
    },
  });

  if (auditRes.error && storageBackend !== "sf_halwa_book_store") {
    console.error("[HALWA BOOK SAVE] Failed:", auditRes.error.message);
    return {
      ok: false,
      error: "Could not persist Halwa Charithra book changes. Check database connectivity.",
    };
  }

  return {
    ok: true,
    document: nextDoc,
    storageBackend,
  };
}
