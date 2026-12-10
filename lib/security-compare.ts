import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time string comparison via SHA-256 digests + `crypto.timingSafeEqual`.
 * Hashing both inputs to fixed 32-byte digests avoids early length-mismatch returns
 * while preserving exact equality semantics for non-empty secrets and tokens.
 */
export function timingSafeEqualStrings(
  expected: string | null | undefined,
  provided: string | null | undefined
): boolean {
  if (!expected || !provided) return false;
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  const providedDigest = createHash("sha256").update(provided, "utf8").digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}
