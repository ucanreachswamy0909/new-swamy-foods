import { NextResponse } from "next/server";
import { isSupabaseAdminConfigured, supabaseAdmin } from "@/lib/supabase-admin";
import { requireAdmin } from "@/lib/sf-admin-auth";
import { FIRST_PARTY_SELLER_NAME } from "@/lib/multi-seller-orders";
import {
  BULK_IMPORT_MAX_FILE_BYTES,
  generateBulkProductCsvTemplate,
  parseDelimitedText,
  parseXlsxBuffer,
  validateBulkProductRows,
  type RawBulkRow,
} from "@/lib/product-bulk-import";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingTableOrColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = String(error.code || "").toUpperCase();
  const msg = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    code === "42703" ||
    code === "PGRST204" ||
    msg.includes("does not exist") ||
    msg.includes("could not find")
  );
}

async function resolveTargetSellerStrict(rawSellerId: string): Promise<
  | {
      ok: true;
      sellerUserId: string | null;
      sellerCode: string | null;
      sellerBusinessName: string;
    }
  | { ok: false; error: string; status: number }
> {
  const cleaned = String(rawSellerId || "").trim();
  if (!cleaned) {
    return {
      ok: false,
      error:
        "Target Seller is required before bulk importing. Choose a Seller or explicitly select SWAMY FOODS (Official).",
      status: 400,
    };
  }

  if (cleaned === "first_party") {
    return {
      ok: true,
      sellerUserId: null,
      sellerCode: "SF-OFFICIAL",
      sellerBusinessName: FIRST_PARTY_SELLER_NAME,
    };
  }

  if (!UUID_RE.test(cleaned)) {
    return {
      ok: false,
      error: "Invalid target Seller ID. Products are never silently assigned to a default Seller.",
      status: 400,
    };
  }

  const [partnerRes, profileRes] = await Promise.all([
    supabaseAdmin
      .from("sf_partners")
      .select("id, user_id, seller_code, business_name, status")
      .eq("user_id", cleaned)
      .maybeSingle(),
    supabaseAdmin
      .from("sf_profiles")
      .select("user_id, role, business_name, full_name")
      .eq("user_id", cleaned)
      .maybeSingle(),
  ]);

  if (!partnerRes.error && partnerRes.data) {
    return {
      ok: true,
      sellerUserId: cleaned,
      sellerCode: partnerRes.data.seller_code ? String(partnerRes.data.seller_code) : null,
      sellerBusinessName: String(partnerRes.data.business_name || "Business Partner"),
    };
  }

  if (!profileRes.error && profileRes.data && profileRes.data.role === "business_partner") {
    return {
      ok: true,
      sellerUserId: cleaned,
      sellerCode: null,
      sellerBusinessName: String(
        profileRes.data.business_name || profileRes.data.full_name || "Business Partner"
      ),
    };
  }

  return {
    ok: false,
    error: "Selected Seller account does not exist.",
    status: 404,
  };
}

/**
 * GET /api/admin/products/bulk-import
 * - `?template=1`: downloads ready-to-use CSV template.
 * - `?history_product_id=<uuid>`: returns immutable product history for a specific product.
 * - Default: returns bulk import batch history (`sf_product_import_batches`).
 */
export async function GET(request: Request) {
  const url = new URL(request.url);

  if (url.searchParams.get("template") === "1") {
    const csv = generateBulkProductCsvTemplate();
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="swamy-foods-bulk-products-template.csv"',
        ...NO_STORE,
      },
    });
  }

  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  const historyProductId = url.searchParams.get("history_product_id")?.trim() || "";
  if (historyProductId) {
    const { data, error } = await supabaseAdmin
      .from("sf_product_history")
      .select("*")
      .eq("product_id", historyProductId)
      .order("created_at", { ascending: false })
      .limit(100);

    if (error && isMissingTableOrColumnError(error)) {
      return NextResponse.json(
        { success: true, history: [], migrationPending: true },
        { headers: NO_STORE }
      );
    }

    if (error) {
      return NextResponse.json(
        { success: false, error: "Could not load product history." },
        { status: 503, headers: NO_STORE }
      );
    }

    return NextResponse.json(
      { success: true, history: data || [], migrationPending: false },
      { headers: NO_STORE }
    );
  }

  const { data, error } = await supabaseAdmin
    .from("sf_product_import_batches")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(50);

  if (error && isMissingTableOrColumnError(error)) {
    return NextResponse.json(
      { success: true, batches: [], migrationPending: true },
      { headers: NO_STORE }
    );
  }

  if (error) {
    return NextResponse.json(
      { success: false, error: "Could not load bulk import history." },
      { status: 503, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    { success: true, batches: data || [], migrationPending: false },
    { headers: NO_STORE }
  );
}

/**
 * POST /api/admin/products/bulk-import
 * Supports multipart/form-data (CSV, TSV, XLSX) with:
 * - `mode`: `"preview"` (dry-run validation + duplicate detection) or `"commit"` (re-validates & inserts).
 * - `seller_user_id`: required target Seller UUID or `"first_party"`.
 */
export async function POST(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  try {
    const formData = await request.formData();
    const mode = String(formData.get("mode") || "preview").trim().toLowerCase();
    if (mode !== "preview" && mode !== "commit") {
      return NextResponse.json(
        { success: false, error: 'Mode must be "preview" or "commit".' },
        { status: 400, headers: NO_STORE }
      );
    }

    const sellerRaw = String(formData.get("seller_user_id") || "").trim();
    const targetSeller = await resolveTargetSellerStrict(sellerRaw);
    if (!targetSeller.ok) {
      return NextResponse.json(
        { success: false, error: targetSeller.error },
        { status: targetSeller.status, headers: NO_STORE }
      );
    }

    const uploadedFile = formData.get("file");
    if (!(uploadedFile instanceof File)) {
      return NextResponse.json(
        { success: false, error: "Please upload a CSV, TSV, or Excel (.xlsx) file." },
        { status: 400, headers: NO_STORE }
      );
    }

    if (uploadedFile.size <= 0) {
      return NextResponse.json(
        { success: false, error: "Uploaded file is empty." },
        { status: 400, headers: NO_STORE }
      );
    }

    if (uploadedFile.size > BULK_IMPORT_MAX_FILE_BYTES) {
      return NextResponse.json(
        { success: false, error: "File size must be 5 MB or less." },
        { status: 400, headers: NO_STORE }
      );
    }

    const fileName = String(uploadedFile.name || "import.csv").slice(0, 160);
    const ext = fileName.toLowerCase().split(".").pop() || "csv";
    const buffer = Buffer.from(await uploadedFile.arrayBuffer());

    let parsed: { headers: string[]; rows: RawBulkRow[] };
    let fileFormat: "csv" | "tsv" | "xlsx" = "csv";

    if (ext === "xlsx") {
      fileFormat = "xlsx";
      parsed = parseXlsxBuffer(buffer);
    } else if (ext === "tsv") {
      fileFormat = "tsv";
      parsed = parseDelimitedText(buffer.toString("utf8"), "\t");
    } else if (ext === "csv" || ext === "txt") {
      fileFormat = "csv";
      parsed = parseDelimitedText(buffer.toString("utf8"), ",");
    } else {
      return NextResponse.json(
        {
          success: false,
          error: "Unsupported file type. Upload a .csv, .tsv, or .xlsx Excel workbook.",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    if (parsed.rows.length === 0) {
      return NextResponse.json(
        { success: false, error: "No product rows were found in the uploaded file." },
        { status: 400, headers: NO_STORE }
      );
    }

    // Load existing non-deleted products scoped strictly to target Seller for duplicate checks
    let existingQuery = supabaseAdmin
      .from("products")
      .select("id, name, sku, sf_weight_grams, sf_packaging")
      .is("deleted_at", null)
      .limit(2000);

    if (targetSeller.sellerUserId) {
      existingQuery = existingQuery.eq("owner_id", targetSeller.sellerUserId);
    } else {
      existingQuery = existingQuery.is("owner_id", null);
    }

    const existingRes = await existingQuery;
    const existingProducts =
      !existingRes.error && Array.isArray(existingRes.data) ? existingRes.data : [];

    const summary = validateBulkProductRows({
      rows: parsed.rows,
      existingProducts,
    });

    if (mode === "preview") {
      return NextResponse.json(
        {
          success: true,
          mode: "preview",
          fileName,
          fileFormat,
          targetSeller,
          summary,
        },
        { headers: NO_STORE }
      );
    }

    // COMMIT MODE — re-validated strictly on server
    const validRows = summary.rows.filter((r) => r.status === "valid" && r.normalized);
    if (validRows.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "No valid non-duplicate rows are available to import. Fix row errors first.",
          summary,
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const nowIso = new Date().toISOString();
    const createdProductIds: string[] = [];
    const insertFailures: Array<{ rowNumber: number; name: string; error: string }> = [];

    // Create batch record first if table exists so created products link to batch ID
    let batchId: string | null = null;
    const batchCreate = await supabaseAdmin
      .from("sf_product_import_batches")
      .insert({
        seller_user_id: targetSeller.sellerUserId,
        seller_code: targetSeller.sellerCode,
        seller_business_name: targetSeller.sellerBusinessName,
        file_name: fileName,
        file_format: fileFormat,
        total_rows: summary.totalRows,
        valid_rows: summary.validCount,
        imported_rows: 0,
        duplicate_rows: summary.duplicateCount,
        error_rows: summary.errorCount,
        status: "partial",
        created_product_ids: [],
        error_summary: summary.rows
          .filter((r) => r.status !== "valid")
          .slice(0, 100)
          .map((r) => ({
            rowNumber: r.rowNumber,
            status: r.status,
            name: r.rawPreview.name,
            reason: r.duplicateReason || r.errors.join("; "),
          })),
        imported_by: auth.user.id,
        imported_by_email: auth.user.email ?? null,
        created_at: nowIso,
      })
      .select("id")
      .maybeSingle();

    if (!batchCreate.error && batchCreate.data?.id) {
      batchId = String(batchCreate.data.id);
    }

    for (const row of validRows) {
      const n = row.normalized!;
      const insertPayload: Record<string, unknown> = {
        name: n.name,
        description: n.description,
        price: n.price,
        sf_mrp: n.mrp,
        stock: n.stock,
        image_url: n.image_url,
        category: n.category,
        sku: n.sku,
        is_active: n.is_active,
        approval_status: "approved",
        owner_id: targetSeller.sellerUserId,
        seller_id: targetSeller.sellerUserId,
        seller_business_name: targetSeller.sellerBusinessName,
        created_by_admin_id: auth.user.id,
        ...(batchId ? { import_batch_id: batchId } : {}),
        sf_halwa_type: n.sf_halwa_type,
        sf_weight_grams: n.sf_weight_grams,
        sf_packaging: n.sf_packaging,
        sf_variant_group: n.sf_variant_group,
        sf_length_cm: n.sf_length_cm,
        sf_breadth_cm: n.sf_breadth_cm,
        sf_height_cm: n.sf_height_cm,
        sf_accepting_orders: true,
        sf_out_of_stock: n.sf_out_of_stock,
      };

      let ins = await supabaseAdmin
        .from("products")
        .insert(insertPayload)
        .select("id, name")
        .single();

      if (ins.error && isMissingTableOrColumnError(ins.error)) {
        const basePayload = {
          name: n.name,
          description: n.description,
          price: n.price,
          stock: n.stock,
          image_url: n.image_url,
          category: n.category,
          is_active: n.is_active,
          owner_id: targetSeller.sellerUserId,
          seller_id: targetSeller.sellerUserId,
          sf_halwa_type: n.sf_halwa_type,
          sf_weight_grams: n.sf_weight_grams,
          sf_packaging: n.sf_packaging,
          sf_variant_group: n.sf_variant_group,
          sf_mrp: n.mrp,
          sf_accepting_orders: true,
          sf_out_of_stock: n.sf_out_of_stock,
        };
        ins = await supabaseAdmin.from("products").insert(basePayload).select("id, name").single();
      }

      if (ins.error || !ins.data?.id) {
        insertFailures.push({
          rowNumber: row.rowNumber,
          name: n.name,
          error: ins.error?.message || "Insert failed",
        });
        continue;
      }

      const newProductId = String(ins.data.id);
      createdProductIds.push(newProductId);

      // Append product history record
      await supabaseAdmin
        .from("sf_product_history")
        .insert({
          product_id: newProductId,
          product_name: n.name,
          seller_user_id: targetSeller.sellerUserId,
          actor_user_id: auth.user.id,
          actor_role: "admin",
          actor_email: auth.user.email ?? null,
          action: "bulk_imported",
          after_snapshot: {
            name: n.name,
            sku: n.sku,
            price: n.price,
            mrp: n.mrp,
            stock: n.stock,
            owner_id: targetSeller.sellerUserId,
          },
          import_batch_id: batchId,
          notes: `Bulk imported from ${fileName} (Row #${row.rowNumber}) for ${targetSeller.sellerBusinessName}`,
        })
        .then(() => {});
    }

    const finalStatus =
      createdProductIds.length === 0
        ? "failed"
        : insertFailures.length > 0 || summary.errorCount > 0 || summary.duplicateCount > 0
          ? "partial"
          : "completed";

    if (batchId) {
      await supabaseAdmin
        .from("sf_product_import_batches")
        .update({
          imported_rows: createdProductIds.length,
          error_rows: summary.errorCount + insertFailures.length,
          status: finalStatus,
          created_product_ids: createdProductIds,
        })
        .eq("id", batchId)
        .then(() => {});
    }

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "admin_bulk_product_import",
        route: "/api/admin/products/bulk-import",
        details: {
          actor_email: auth.user.email ?? null,
          actor_role: "admin",
          batch_id: batchId,
          file_name: fileName,
          seller_user_id: targetSeller.sellerUserId,
          seller_business_name: targetSeller.sellerBusinessName,
          imported_rows: createdProductIds.length,
          duplicate_rows: summary.duplicateCount,
          error_rows: summary.errorCount + insertFailures.length,
          status: finalStatus,
        },
      })
      .then(() => {});

    return NextResponse.json(
      {
        success: true,
        mode: "commit",
        batchId,
        status: finalStatus,
        importedCount: createdProductIds.length,
        duplicateCount: summary.duplicateCount,
        errorCount: summary.errorCount + insertFailures.length,
        insertFailures,
        targetSeller,
        message: `Imported ${createdProductIds.length} product(s) for ${targetSeller.sellerBusinessName}.`,
      },
      { status: 201, headers: NO_STORE }
    );
  } catch (err) {
    console.error("BULK IMPORT ERROR:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Unable to process bulk product import.",
      },
      { status: 400, headers: NO_STORE }
    );
  }
}

/**
 * PATCH /api/admin/products/bulk-import
 * Safe Rollback: soft-archives (`deleted_at = NOW(), is_active = false`) every
 * product created by a specific import batch without breaking historical order integrity.
 */
export async function PATCH(request: Request) {
  if (!isSupabaseAdminConfigured) {
    return NextResponse.json(
      { success: false, error: "Database is not configured." },
      { status: 503, headers: NO_STORE }
    );
  }

  const auth = await requireAdmin(request);
  if (!auth.user) {
    return NextResponse.json(
      { success: false, error: auth.error || "Admin permission required." },
      { status: auth.status || 403, headers: NO_STORE }
    );
  }

  try {
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    const action = String(body?.action || "").trim().toLowerCase();
    const batchId = String(body?.batch_id || "").trim();
    const reason = String(body?.reason || "Rolled back by Admin").trim().slice(0, 400);

    if (action !== "rollback" || !UUID_RE.test(batchId)) {
      return NextResponse.json(
        { success: false, error: "Valid rollback action and batch ID are required." },
        { status: 400, headers: NO_STORE }
      );
    }

    const { data: batch, error: fetchErr } = await supabaseAdmin
      .from("sf_product_import_batches")
      .select("*")
      .eq("id", batchId)
      .maybeSingle();

    if (fetchErr || !batch) {
      return NextResponse.json(
        { success: false, error: "Import batch not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    if (batch.status === "rolled_back") {
      return NextResponse.json(
        { success: false, error: "This import batch has already been rolled back." },
        { status: 409, headers: NO_STORE }
      );
    }

    const productIds: string[] = Array.isArray(batch.created_product_ids)
      ? batch.created_product_ids.map(String).filter(Boolean)
      : [];

    const nowIso = new Date().toISOString();
    let archivedCount = 0;

    if (productIds.length > 0) {
      const { data: archivedRows, error: archiveErr } = await supabaseAdmin
        .from("products")
        .update({ is_active: false, deleted_at: nowIso })
        .in("id", productIds)
        .is("deleted_at", null)
        .select("id, name, owner_id");

      if (archiveErr) {
        return NextResponse.json(
          { success: false, error: "Failed to archive imported products during rollback." },
          { status: 503, headers: NO_STORE }
        );
      }

      archivedCount = (archivedRows || []).length;

      if (archivedRows && archivedRows.length > 0) {
        await supabaseAdmin
          .from("sf_product_history")
          .insert(
            archivedRows.map((p) => ({
              product_id: String(p.id),
              product_name: String(p.name || ""),
              seller_user_id: p.owner_id ? String(p.owner_id) : null,
              actor_user_id: auth.user.id,
              actor_role: "admin",
              actor_email: auth.user.email ?? null,
              action: "bulk_rolled_back",
              after_snapshot: { is_active: false, deleted_at: nowIso },
              import_batch_id: batchId,
              notes: reason,
            }))
          )
          .then(() => {});
      }
    }

    await supabaseAdmin
      .from("sf_product_import_batches")
      .update({
        status: "rolled_back",
        rolled_back_by: auth.user.id,
        rolled_back_at: nowIso,
        rollback_reason: reason,
      })
      .eq("id", batchId);

    await supabaseAdmin
      .from("sf_audit_events")
      .insert({
        user_id: auth.user.id,
        event_type: "admin_bulk_product_import_rollback",
        route: "/api/admin/products/bulk-import",
        details: {
          actor_email: auth.user.email ?? null,
          actor_role: "admin",
          batch_id: batchId,
          archived_count: archivedCount,
          reason,
        },
      })
      .then(() => {});

    return NextResponse.json(
      {
        success: true,
        archivedCount,
        message: `Rolled back batch and safely archived ${archivedCount} imported product(s).`,
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    console.error("BULK IMPORT ROLLBACK ERROR:", err);
    return NextResponse.json(
      { success: false, error: "Could not roll back bulk import batch." },
      { status: 500, headers: NO_STORE }
    );
  }
}
