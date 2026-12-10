/**
 * SWAMY FOODS — Phase 1: Bulk CSV & Excel (.xlsx) Product Import Engine
 *
 * Features:
 * - Zero external heavy Excel dependencies (pure RFC-4180 CSV/TSV parser +
 *   safe built-in Node `zlib` XLSX OpenXML reader with strict size/entry limits).
 * - Strict row-level validation (name, selling price, MRP >= price, stock,
 *   halwa type, weight, packaging, dimensions, image URL, publish/hide status).
 * - Duplicate detection BOTH within the uploaded file AND against existing
 *   products belonging to the target Seller (by SKU or normalized name+weight+packaging).
 * - Sample CSV template generator for Admin onboarding speed.
 */

import zlib from "zlib";

export const BULK_IMPORT_MAX_ROWS = 500;
export const BULK_IMPORT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

const VALID_HALWA_TYPES = new Set([
  "normal",
  "kaju",
  "badam",
  "mixed_dry_fruits",
  "organic_bellam",
]);

const VALID_PACKAGING = new Set(["regular", "gift"]);

export type RawBulkRow = Record<string, string>;

export type NormalizedBulkProductRow = {
  rowNumber: number;
  name: string;
  description: string;
  category: string;
  sku: string | null;
  price: number;
  mrp: number | null;
  stock: number;
  image_url: string | null;
  sf_halwa_type: string | null;
  sf_weight_grams: number | null;
  sf_packaging: string | null;
  sf_variant_group: string | null;
  sf_length_cm: number | null;
  sf_breadth_cm: number | null;
  sf_height_cm: number | null;
  is_active: boolean;
  sf_out_of_stock: boolean;
  dedupeKey: string;
};

export type BulkRowValidationResult = {
  rowNumber: number;
  status: "valid" | "duplicate" | "error";
  errors: string[];
  duplicateReason: string | null;
  normalized: NormalizedBulkProductRow | null;
  rawPreview: {
    name: string;
    sku: string;
    category: string;
    price: string;
    mrp: string;
    stock: string;
  };
};

export type BulkImportValidationSummary = {
  totalRows: number;
  validCount: number;
  duplicateCount: number;
  errorCount: number;
  rows: BulkRowValidationResult[];
};

const HEADER_ALIASES: Record<string, string> = {
  name: "name",
  product_name: "name",
  title: "name",
  description: "description",
  product_description: "description",
  category: "category",
  sku: "sku",
  product_sku: "sku",
  price: "price",
  selling_price: "price",
  mrp: "mrp",
  sf_mrp: "mrp",
  stock: "stock",
  stock_quantity: "stock",
  quantity: "stock",
  image_url: "image_url",
  image: "image_url",
  halwa_type: "halwa_type",
  sf_halwa_type: "halwa_type",
  weight_grams: "weight_grams",
  sf_weight_grams: "weight_grams",
  weight: "weight_grams",
  packaging: "packaging",
  sf_packaging: "packaging",
  variant_group: "variant_group",
  sf_variant_group: "variant_group",
  length_cm: "length_cm",
  breadth_cm: "breadth_cm",
  height_cm: "height_cm",
  status: "status",
  publish: "status",
  is_active: "status",
  out_of_stock: "out_of_stock",
};

function canonicalHeader(raw: string): string {
  const cleaned = String(raw || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
  return HEADER_ALIASES[cleaned] || cleaned;
}

/**
 * RFC-4180 compliant CSV / TSV parser supporting quoted fields, embedded commas,
 * escaped quotes (""), and CRLF/LF line endings.
 */
export function parseDelimitedText(
  text: string,
  delimiter: "," | "\t" = ","
): { headers: string[]; rows: RawBulkRow[] } {
  const cleanText = String(text || "").replace(/^\uFEFF/, "");
  const matrix: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i += 1) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && next === "\n") {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n" || ch === "\r") {
      row.push(cell);
      matrix.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    matrix.push(row);
  }

  const nonEmpty = matrix.filter((r) => r.some((c) => c.trim() !== ""));
  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0].map(canonicalHeader);
  const rows: RawBulkRow[] = [];

  for (let r = 1; r < nonEmpty.length; r += 1) {
    const record: RawBulkRow = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      record[key] = String(nonEmpty[r][c] ?? "").trim();
    }
    rows.push(record);
  }

  return { headers, rows };
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function columnLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i += 1) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * Minimal, hardened ZIP entry extractor for `.xlsx` OpenXML workbooks
 * (reads ONLY `xl/sharedStrings.xml` and `xl/worksheets/sheet1.xml` with strict
 * decompression size caps to avoid zip bombs).
 */
function extractZipEntries(
  buf: Buffer,
  wantedNames: Set<string>
): Map<string, string> {
  const result = new Map<string, string>();
  const MAX_UNCOMPRESSED = 10 * 1024 * 1024; // 10 MB per XML entry

  // Locate End of Central Directory (EOCD) signature 0x06054b50
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid Excel (.xlsx) file structure.");
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let entryIdx = 0; entryIdx < totalEntries; entryIdx += 1) {
    if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) {
      break;
    }
    const compressionMethod = buf.readUInt16LE(cdOffset + 10);
    const compressedSize = buf.readUInt32LE(cdOffset + 20);
    const uncompressedSize = buf.readUInt32LE(cdOffset + 24);
    const fileNameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);

    const fileName = buf
      .subarray(cdOffset + 46, cdOffset + 46 + fileNameLen)
      .toString("utf8");

    cdOffset += 46 + fileNameLen + extraLen + commentLen;

    if (!wantedNames.has(fileName)) continue;
    if (uncompressedSize > MAX_UNCOMPRESSED) {
      throw new Error("Excel worksheet is too large to process safely.");
    }
    if (
      localHeaderOffset + 30 > buf.length ||
      buf.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      continue;
    }

    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) continue;

    const rawSlice = buf.subarray(dataStart, dataEnd);
    let contentBuf: Buffer;
    if (compressionMethod === 0) {
      contentBuf = rawSlice;
    } else if (compressionMethod === 8) {
      contentBuf = zlib.inflateRawSync(rawSlice, { maxOutputLength: MAX_UNCOMPRESSED });
    } else {
      throw new Error("Unsupported compression method in Excel file.");
    }

    result.set(fileName, contentBuf.toString("utf8"));
  }

  return result;
}

/**
 * Parses an Excel `.xlsx` buffer (first worksheet) into canonical header/row objects.
 */
export function parseXlsxBuffer(buffer: Buffer): { headers: string[]; rows: RawBulkRow[] } {
  const entries = extractZipEntries(
    buffer,
    new Set(["xl/sharedStrings.xml", "xl/worksheets/sheet1.xml"])
  );

  const sheetXml = entries.get("xl/worksheets/sheet1.xml");
  if (!sheetXml) {
    throw new Error("Could not find worksheet data inside the Excel (.xlsx) file.");
  }

  // Parse shared strings
  const sharedStrings: string[] = [];
  const sharedXml = entries.get("xl/sharedStrings.xml") || "";
  const siMatches = sharedXml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) || [];
  for (const si of siMatches) {
    const tParts = Array.from(si.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map((m) =>
      decodeXmlEntities(m[1] || "")
    );
    sharedStrings.push(tParts.join(""));
  }

  // Parse rows from sheet1.xml
  const matrix: string[][] = [];
  const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) || [];

  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowXml)) !== null) {
      const attrs = m[1] || "";
      const inner = m[2] || "";
      const refMatch = attrs.match(/\br="([A-Z]+)\d+"/);
      const typeMatch = attrs.match(/\bt="([^"]+)"/);
      const colIdx = refMatch ? columnLettersToIndex(refMatch[1]) : cells.length;
      const cellType = typeMatch ? typeMatch[1] : "";

      let value = "";
      if (cellType === "s") {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        const sIdx = vMatch ? Number(vMatch[1]) : -1;
        value = Number.isInteger(sIdx) && sIdx >= 0 ? sharedStrings[sIdx] ?? "" : "";
      } else if (cellType === "inlineStr") {
        const tParts = Array.from(inner.matchAll(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g)).map((p) =>
          decodeXmlEntities(p[1] || "")
        );
        value = tParts.join("");
      } else {
        const vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        value = vMatch ? decodeXmlEntities(vMatch[1] || "") : "";
      }

      while (cells.length <= colIdx) cells.push("");
      cells[colIdx] = value.trim();
    }
    if (cells.some((c) => c !== "")) {
      matrix.push(cells);
    }
  }

  if (matrix.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = matrix[0].map(canonicalHeader);
  const rows: RawBulkRow[] = [];
  for (let r = 1; r < matrix.length; r += 1) {
    const rec: RawBulkRow = {};
    for (let c = 0; c < headers.length; c += 1) {
      const key = headers[c];
      if (!key) continue;
      rec[key] = String(matrix[r][c] ?? "").trim();
    }
    rows.push(rec);
  }

  return { headers, rows };
}

function buildDedupeKey(params: {
  sku: string | null;
  name: string;
  weightGrams: number | null;
  packaging: string | null;
}): string {
  if (params.sku) {
    return `sku:${params.sku.toLowerCase()}`;
  }
  return `nwp:${params.name.toLowerCase().replace(/\s+/g, " ")}|${params.weightGrams ?? ""}|${params.packaging ?? ""}`;
}

function isSafeImageUrl(url: string): boolean {
  if (!url) return true;
  if (url.startsWith("/")) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Validates parsed rows against business rules and existing seller products.
 */
export function validateBulkProductRows(params: {
  rows: RawBulkRow[];
  existingProducts: Array<{
    sku?: string | null;
    name?: string | null;
    sf_weight_grams?: number | null;
    sf_packaging?: string | null;
  }>;
}): BulkImportValidationSummary {
  const existingSkuSet = new Set<string>();
  const existingNwpSet = new Set<string>();

  for (const prod of params.existingProducts) {
    const sku = typeof prod.sku === "string" && prod.sku.trim() ? prod.sku.trim().toLowerCase() : null;
    if (sku) existingSkuSet.add(sku);
    const name = String(prod.name || "").trim().toLowerCase().replace(/\s+/g, " ");
    if (name) {
      existingNwpSet.add(
        `${name}|${prod.sf_weight_grams ?? ""}|${String(prod.sf_packaging || "").toLowerCase()}`
      );
    }
  }

  const seenInFile = new Map<string, number>();
  const results: BulkRowValidationResult[] = [];
  let validCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;

  const limitedRows = params.rows.slice(0, BULK_IMPORT_MAX_ROWS);

  limitedRows.forEach((row, index) => {
    const rowNumber = index + 2; // Row 1 is CSV/Excel header
    const errors: string[] = [];

    const name = String(row.name || "").trim();
    const description = String(row.description || "").trim().slice(0, 2000);
    const category = String(row.category || "Halwa").trim().slice(0, 100) || "Halwa";
    const sku = String(row.sku || "").trim().slice(0, 64) || null;
    const rawPrice = String(row.price || "").trim();
    const rawMrp = String(row.mrp || "").trim();
    const rawStock = String(row.stock || "").trim();
    const imageUrl = String(row.image_url || "").trim() || null;

    if (name.length < 2 || name.length > 160) {
      errors.push("Product name must be 2–160 characters.");
    }

    const price = Number(rawPrice);
    if (!rawPrice || !Number.isFinite(price) || price <= 0) {
      errors.push("Selling price must be a number greater than 0.");
    }

    let mrp: number | null = null;
    if (rawMrp !== "") {
      const parsedMrp = Number(rawMrp);
      if (!Number.isFinite(parsedMrp) || parsedMrp <= 0) {
        errors.push("MRP must be a number greater than 0 (or blank).");
      } else if (Number.isFinite(price) && parsedMrp < price) {
        errors.push("MRP cannot be less than Selling Price.");
      } else {
        mrp = Math.round(parsedMrp * 100) / 100;
      }
    }

    const stock = rawStock === "" ? 0 : Number(rawStock);
    if (!Number.isInteger(stock) || stock < 0) {
      errors.push("Stock must be a whole number (0 or more).");
    }

    if (imageUrl && !isSafeImageUrl(imageUrl)) {
      errors.push("Image URL must be a valid https:// URL or relative /path.");
    }

    const rawHalwa = String(row.halwa_type || "").trim().toLowerCase();
    const rawPackaging = String(row.packaging || "").trim().toLowerCase();
    const variantGroup = String(row.variant_group || "").trim().slice(0, 120) || null;

    if (rawHalwa && !VALID_HALWA_TYPES.has(rawHalwa)) {
      errors.push(
        "Invalid halwa_type. Allowed: normal, kaju, badam, mixed_dry_fruits, organic_bellam."
      );
    }
    if (rawPackaging && !VALID_PACKAGING.has(rawPackaging)) {
      errors.push("Invalid packaging. Allowed: regular, gift.");
    }

    let weightGrams: number | null = null;
    const rawWeight = String(row.weight_grams || "").trim();
    if (rawWeight !== "") {
      const parsedW = Number(rawWeight);
      if (!Number.isInteger(parsedW) || parsedW < 1 || parsedW > 100000) {
        errors.push("weight_grams must be a whole number between 1 and 100000.");
      } else {
        weightGrams = parsedW;
      }
    }

    const rawL = String(row.length_cm || "").trim();
    const rawB = String(row.breadth_cm || "").trim();
    const rawH = String(row.height_cm || "").trim();
    let lengthCm: number | null = null;
    let breadthCm: number | null = null;
    let heightCm: number | null = null;
    if (rawL || rawB || rawH) {
      const l = Number(rawL);
      const b = Number(rawB);
      const h = Number(rawH);
      if (
        !rawL ||
        !rawB ||
        !rawH ||
        !Number.isFinite(l) ||
        !Number.isFinite(b) ||
        !Number.isFinite(h) ||
        l <= 0 ||
        b <= 0 ||
        h <= 0 ||
        l > 300 ||
        b > 300 ||
        h > 300
      ) {
        errors.push("Provide all 3 dimensions (length_cm, breadth_cm, height_cm) between 1 and 300 cm, or leave all blank.");
      } else {
        lengthCm = Math.round(l * 100) / 100;
        breadthCm = Math.round(b * 100) / 100;
        heightCm = Math.round(h * 100) / 100;
      }
    }

    const rawStatus = String(row.status || "published").trim().toLowerCase();
    const isActive = !["hidden", "draft", "false", "0", "no", "inactive"].includes(rawStatus);
    const rawOos = String(row.out_of_stock || "").trim().toLowerCase();
    const outOfStock = ["true", "1", "yes", "out_of_stock"].includes(rawOos) || stock === 0;

    const rawPreview = {
      name,
      sku: sku || "",
      category,
      price: rawPrice,
      mrp: rawMrp,
      stock: rawStock || "0",
    };

    if (errors.length > 0) {
      errorCount += 1;
      results.push({
        rowNumber,
        status: "error",
        errors,
        duplicateReason: null,
        normalized: null,
        rawPreview,
      });
      return;
    }

    const dedupeKey = buildDedupeKey({
      sku,
      name,
      weightGrams,
      packaging: rawPackaging || null,
    });

    const nwpKey = `${name.toLowerCase().replace(/\s+/g, " ")}|${weightGrams ?? ""}|${rawPackaging}`;
    let duplicateReason: string | null = null;

    if (sku && existingSkuSet.has(sku.toLowerCase())) {
      duplicateReason = `SKU "${sku}" already exists for this seller.`;
    } else if (existingNwpSet.has(nwpKey)) {
      duplicateReason = `Product "${name}" with the same weight/packaging already exists for this seller.`;
    } else if (seenInFile.has(dedupeKey)) {
      duplicateReason = `Duplicate of row #${seenInFile.get(dedupeKey)} inside this file.`;
    }

    const normalized: NormalizedBulkProductRow = {
      rowNumber,
      name,
      description,
      category,
      sku,
      price: Math.round(price * 100) / 100,
      mrp,
      stock,
      image_url: imageUrl,
      sf_halwa_type: rawHalwa || null,
      sf_weight_grams: weightGrams,
      sf_packaging: rawPackaging || null,
      sf_variant_group: variantGroup || (rawHalwa && rawPackaging ? name : null),
      sf_length_cm: lengthCm,
      sf_breadth_cm: breadthCm,
      sf_height_cm: heightCm,
      is_active: isActive,
      sf_out_of_stock: outOfStock,
      dedupeKey,
    };

    if (duplicateReason) {
      duplicateCount += 1;
      results.push({
        rowNumber,
        status: "duplicate",
        errors: [],
        duplicateReason,
        normalized,
        rawPreview,
      });
      return;
    }

    seenInFile.set(dedupeKey, rowNumber);
    validCount += 1;
    results.push({
      rowNumber,
      status: "valid",
      errors: [],
      duplicateReason: null,
      normalized,
      rawPreview,
    });
  });

  return {
    totalRows: limitedRows.length,
    validCount,
    duplicateCount,
    errorCount,
    rows: results,
  };
}

/**
 * Generates a ready-to-use CSV template with SWAMY FOODS example rows.
 */
export function generateBulkProductCsvTemplate(): string {
  const headers = [
    "name",
    "sku",
    "category",
    "description",
    "halwa_type",
    "weight_grams",
    "packaging",
    "variant_group",
    "mrp",
    "price",
    "stock",
    "length_cm",
    "breadth_cm",
    "height_cm",
    "image_url",
    "status",
    "out_of_stock",
  ];
  const sample1 = [
    '"Madugula Special Kaju Halwa 500g"',
    "SF-KAJU-500-REG",
    "Halwa",
    '"Authentic slow-cooked Madugula wheat milk halwa loaded with roasted cashews."',
    "kaju",
    "500",
    "regular",
    '"Madugula Special Kaju Halwa"',
    "550",
    "490",
    "40",
    "18",
    "14",
    "8",
    "",
    "published",
    "false",
  ];
  const sample2 = [
    '"Madugula Organic Bellam Halwa 1kg Gift Box"',
    "SF-BELLAM-1000-GIFT",
    "Halwa",
    '"Traditional organic jaggery Madugula Halwa in festive gift packaging."',
    "organic_bellam",
    "1000",
    "gift",
    '"Madugula Organic Bellam Halwa"',
    "1100",
    "980",
    "25",
    "24",
    "18",
    "10",
    "",
    "published",
    "false",
  ];
  return [headers.join(","), sample1.join(","), sample2.join(",")].join("\n");
}
