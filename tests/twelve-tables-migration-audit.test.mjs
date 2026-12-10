import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const MIGRATION_PATH = path.join(
  ROOT,
  "database/migrations/20261208_12_missing_tables_consolidated.sql"
);
const VERIFY_PATH = path.join(
  ROOT,
  "database/migrations/20261208_12_missing_tables_verify.sql"
);

const TWELVE_TABLES = [
  "sf_partners",
  "sf_seller_suborders",
  "sf_partner_settlements",
  "sf_refunds",
  "sf_seller_price_submissions",
  "sf_partner_documents",
  "sf_shipments",
  "sf_referrals",
  "sf_reward_ledger",
  "sf_partner_order_alerts",
  "sf_notification_events",
  "sf_push_subscriptions",
];

function walkTsFiles(dir, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, acc);
    else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
  }
  return acc;
}

function extractSqlColumns(sql, tableName) {
  const cols = new Set();
  const lines = sql.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tableName}\\b`, "i").test(lines[i])) {
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s*\)\s*;/.test(lines[j])) break;
        const m = lines[j].match(
          /^\s+([a-z_][a-z0-9_]*)\s+(?:uuid|text|integer|bigint|numeric|boolean|timestamptz|date|jsonb|text\[\]|uuid\[\]|smallint)/i
        );
        if (m && !["constraint", "primary", "unique", "check", "foreign"].includes(m[1].toLowerCase())) {
          cols.add(m[1]);
        }
      }
    }
    if (new RegExp(`ALTER TABLE (?:IF EXISTS )?public\\.${tableName}\\b`, "i").test(lines[i])) {
      let block = lines[i];
      let j = i;
      while (!block.includes(";") && j + 1 < lines.length) {
        j++;
        block += "\n" + lines[j];
      }
      const addRe = /ADD COLUMN (?:IF NOT EXISTS )?([a-z_][a-z0-9_]*)\b/gi;
      let m;
      while ((m = addRe.exec(block)) !== null) cols.add(m[1]);
    }
  }
  return cols;
}

test("20261208 consolidated migration defines all 12 missing tables safely and idempotently", () => {
  const sql = fs.readFileSync(MIGRATION_PATH, "utf8");

  assert.match(sql, /^BEGIN;/m, "Migration must begin an atomic transaction");
  assert.match(sql, /^COMMIT;/m, "Migration must commit the atomic transaction");
  assert.match(sql, /^NOTIFY pgrst, 'reload schema';/m, "Migration must refresh PostgREST schema cache");

  const sqlNoComments = sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");

  // Strict zero-destructive safety rules (executable SQL only)
  assert.doesNotMatch(sqlNoComments, /\bDROP\s+TABLE\b/i, "Must never run DROP TABLE");
  assert.doesNotMatch(sqlNoComments, /^\s*TRUNCATE\b/im, "Must never run TRUNCATE");
  assert.doesNotMatch(sqlNoComments, /\bDELETE\s+FROM\b/i, "Must never run DELETE FROM");

  // Must not alter or seed existing production business tables
  for (const coreTable of ["orders", "products", "categories", "addresses", "profiles", "sf_coupons", "sf_profiles"]) {
    assert.doesNotMatch(
      sqlNoComments,
      new RegExp(`^\\s*(ALTER\\s+TABLE|INSERT\\s+INTO|UPDATE)\\s+(IF\\s+EXISTS\\s+)?public\\.${coreTable}\\b`, "im"),
      `12-table migration must not mutate pre-existing table public.${coreTable}`
    );
  }

  for (const table of TWELVE_TABLES) {
    assert.match(
      sqlNoComments,
      new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}\\b`),
      `Missing CREATE TABLE IF NOT EXISTS for public.${table}`
    );
    assert.match(
      sqlNoComments,
      new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY;`),
      `Missing RLS enablement for public.${table}`
    );
    assert.match(
      sqlNoComments,
      new RegExp(`REVOKE ALL ON TABLE public\\.${table} FROM PUBLIC, anon, authenticated`),
      `Missing least-privilege REVOKE on public.${table}`
    );
  }

  // Zero permissive USING (true) or WITH CHECK (true) policies
  assert.doesNotMatch(sqlNoComments, /USING\s*\(\s*true\s*\)/i, "Must never create permissive USING (true) RLS policies");
  assert.doesNotMatch(sqlNoComments, /WITH\s+CHECK\s*\(\s*true\s*\)/i, "Must never create permissive WITH CHECK (true) RLS policies");

  // Strict append-only immutability on sf_reward_ledger
  assert.match(sql, /CREATE TRIGGER trg_sf_reward_ledger_immutable[\s\S]*?BEFORE UPDATE OR DELETE ON public\.sf_reward_ledger/);
  assert.match(sql, /CREATE TRIGGER trg_sf_reward_ledger_no_truncate[\s\S]*?BEFORE TRUNCATE ON public\.sf_reward_ledger/);
  assert.match(sql, /GRANT SELECT, INSERT ON TABLE public\.sf_reward_ledger TO service_role;/);
});

test("20261208 verification SQL is strictly read-only and covers all 12 tables", () => {
  const verifySql = fs.readFileSync(VERIFY_PATH, "utf8");

  assert.doesNotMatch(
    verifySql,
    /^\s*(CREATE|ALTER|DROP|TRUNCATE|INSERT|UPDATE|DELETE|GRANT|REVOKE)\b/im,
    "Verification SQL must be 100% read-only"
  );

  for (const table of TWELVE_TABLES) {
    assert.ok(verifySql.includes(`'${table}'`), `Verification SQL must check ${table}`);
  }
});

test("Every application query across app/, components/, and lib/ matches 20261208 migration columns", () => {
  const sellerShipmentsPath = path.join(
    ROOT,
    "database/migrations/20261208_seller_shipments_and_privacy_rls.sql"
  );
  const sql =
    fs.readFileSync(MIGRATION_PATH, "utf8") +
    "\n" +
    (fs.existsSync(sellerShipmentsPath)
      ? fs.readFileSync(sellerShipmentsPath, "utf8")
      : "");
  const schemaByTable = Object.fromEntries(
    TWELVE_TABLES.map((t) => [t, extractSqlColumns(sql, t)])
  );

  const files = [
    ...walkTsFiles(path.join(ROOT, "app")),
    ...walkTsFiles(path.join(ROOT, "lib")),
    ...walkTsFiles(path.join(ROOT, "components")),
  ];

  const mismatches = [];
  for (const file of files) {
    const rel = path.relative(ROOT, file);
    const src = fs.readFileSync(file, "utf8");
    for (const table of TWELVE_TABLES) {
      const re = new RegExp(`\\.from\\(["']${table}["']\\)`, "g");
      let match;
      while ((match = re.exec(src)) !== null) {
        let rest = src.slice(match.index + match[0].length, match.index + 1600);
        const cut = rest.search(/\.from\(|;\s*\n|\n\s*supabase(?:Admin)?\s*\n|\n\s*\)\s*,/);
        if (cut !== -1) rest = rest.slice(0, cut);

        for (const sm of rest.matchAll(/\.select\(\s*["'`]([^"'`]+)["'`]/g)) {
          if (sm[1].trim() === "*") continue;
          const cleaned = sm[1].replace(/\([^)]*\)/g, "");
          for (const part of cleaned.split(",")) {
            const col = part.trim().split(/\s+/)[0].split(":").pop().trim();
            if (/^[a-z_][a-z0-9_]*$/.test(col) && !schemaByTable[table].has(col)) {
              mismatches.push(`${table}.select:${col} (${rel})`);
            }
          }
        }
        for (const fm of rest.matchAll(
          /\.(?:eq|neq|in|order|gt|gte|lt|lte|is|ilike|contains)\(\s*["']([a-z_][a-z0-9_]*)["']/g
        )) {
          if (!schemaByTable[table].has(fm[1])) {
            mismatches.push(`${table}.filter:${fm[1]} (${rel})`);
          }
        }
      }
    }
  }

  assert.deepEqual(mismatches, [], `Found schema/app mismatches: ${mismatches.join(", ")}`);
});

test("Client components never import supabaseAdmin or reference SUPABASE_SERVICE_ROLE_KEY", () => {
  const files = [
    ...walkTsFiles(path.join(ROOT, "app")),
    ...walkTsFiles(path.join(ROOT, "components")),
  ];
  const violations = [];
  for (const file of files) {
    const src = fs.readFileSync(file, "utf8");
    if (/^\s*["']use client["'];?/m.test(src)) {
      if (src.includes("supabaseAdmin") || src.includes("SUPABASE_SERVICE_ROLE_KEY")) {
        violations.push(path.relative(ROOT, file));
      }
    }
  }
  assert.deepEqual(violations, [], `Service-role key/client leaked to client files: ${violations.join(", ")}`);
});
