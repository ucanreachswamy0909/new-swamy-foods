/**
 * SWAMY FOODS — Structural Video Container Validator (SF-SEC-012)
 *
 * Validates actual container structure for uploaded video files (Admin-only video reviews):
 * - `video/mp4`: ISO BMFF box walker + required `ftyp` with MP4/ISO brand +
 *   `moov -> mvhd` + at least one `trak -> mdia -> hdlr("vide") + minf(vmhd + stbl/stsd)`.
 *   Supports both faststart (`moov` before `mdat`) and Android/camera (`mdat` before `moov`)
 *   and fragmented MP4 (`moof` + `mdat` + init `moov`).
 * - `video/quicktime`: Supports both modern QuickTime `.mov` (iPhone/macOS with `ftyp`)
 *   AND legacy QuickTime `.mov` (without `ftyp`, starting with `wide`, `mdat`, `moov`, `free`,
 *   `skip`, or `pnot`). Requires full top-level box traversal to EOF + `moov -> mvhd` +
 *   video track (`hdlr` subtype `"vide"` + `vmhd` + `stbl -> stsd`).
 * - `video/webm`: Strict RFC 8794 EBML VINT structural parser requiring `DocType === "webm"`
 *   (explicitly rejects Matroska `"matroska"` because `video/x-matroska` is not supported) +
 *   `Segment` (fixed-size or unknown-size MediaRecorder streaming) + `Tracks -> TrackEntry`
 *   with `TrackType === 1` (video). Rejects audio-only WebM (`TrackType === 2` only).
 */

export type SupportedVideoMime = "video/mp4" | "video/webm" | "video/quicktime";

export type VideoValidationResult =
  | {
      ok: true;
      container: "mp4" | "quicktime" | "webm";
      hasVideoTrack: true;
    }
  | {
      ok: false;
      error: string;
    };

export const ALLOWED_VIDEO_MIME_SET = new Set<string>([
  "video/mp4",
  "video/webm",
  "video/quicktime",
]);

export const MAX_VIDEO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB

const MAX_TOP_LEVEL_ISO_BOXES = 128;
const MAX_CHILD_ISO_BOXES = 128;

const ISO_TOP_LEVEL_BOXES = new Set([
  "ftyp",
  "moov",
  "mdat",
  "free",
  "skip",
  "wide",
  "pnot",
  "moof",
  "mfra",
  "meta",
  "meco",
  "styp",
  "sidx",
  "ssix",
  "prft",
  "pdin",
  "uuid",
  "junk",
  "pict",
]);

const RECOGNIZED_MP4_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "hvc1",
  "hev1",
  "M4V ",
  "m4v ",
  "dash",
  "msdh",
  "msix",
  "f4v ",
  "3gp4",
  "3gp5",
  "3gp6",
  "3gp7",
  "3g2a",
  "3g2b",
  "qt  ",
  "mp71",
  "msnv",
  "ndas",
  "ndsc",
  "ndsh",
  "ndsm",
  "ndsp",
  "ndss",
  "ndxc",
  "ndxh",
  "ndxm",
  "ndxp",
  "ndxs",
]);

type IsoBox = {
  type: string;
  start: number;
  headerSize: number;
  end: number;
};

function isPrintableFourCC(buf: Buffer, offset: number): boolean {
  if (offset + 4 > buf.length) return false;
  for (let i = 0; i < 4; i += 1) {
    const c = buf[offset + i];
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function readFourCC(buf: Buffer, offset: number): string {
  return buf.toString("ascii", offset, offset + 4);
}

function hasDisallowedNonVideoSignature(buf: Buffer): boolean {
  if (buf.length < 4) return true;

  // Reject images, archives, PDFs, executables
  if (
    (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) || // PNG
    (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) || // JPEG
    (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) || // GIF
    (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) || // %PDF
    (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) || // ZIP
    (buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46) || // ELF
    (buf[0] === 0x4d && buf[1] === 0x5a) || // MZ (PE/EXE)
    (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46) // RIFF (WAV/AVI/WebP)
  ) {
    return true;
  }

  // Reject HTML / SVG / XML / script preambles (allowing leading UTF-8 BOM or whitespace)
  const headText = buf
    .subarray(0, Math.min(buf.length, 64))
    .toString("utf8")
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();

  if (
    headText.startsWith("<!doctype") ||
    headText.startsWith("<html") ||
    headText.startsWith("<svg") ||
    headText.startsWith("<script") ||
    headText.startsWith("<?xml") ||
    headText.startsWith("#!")
  ) {
    return true;
  }

  return false;
}

function readIsoBoxes(
  buf: Buffer,
  rangeStart: number,
  rangeEnd: number,
  maxBoxes: number,
  strictTopLevel: boolean
): IsoBox[] | null {
  const boxes: IsoBox[] = [];
  let offset = rangeStart;

  while (offset < rangeEnd) {
    if (boxes.length >= maxBoxes) return null;
    if (offset + 8 > rangeEnd) return null;

    const size32 = buf.readUInt32BE(offset);
    if (!isPrintableFourCC(buf, offset + 4)) return null;
    const type = readFourCC(buf, offset + 4);

    if (strictTopLevel && !ISO_TOP_LEVEL_BOXES.has(type)) {
      return null;
    }

    let headerSize = 8;
    let boxEnd: number;

    if (size32 === 0) {
      boxEnd = rangeEnd;
    } else if (size32 === 1) {
      if (offset + 16 > rangeEnd) return null;
      const largeSize = buf.readBigUInt64BE(offset + 8);
      if (largeSize < BigInt(16) || largeSize > BigInt(rangeEnd - offset)) {
        return null;
      }
      headerSize = 16;
      boxEnd = offset + Number(largeSize);
    } else if (size32 >= 8) {
      if (offset + size32 > rangeEnd) return null;
      boxEnd = offset + size32;
    } else {
      // Box sizes 2..7 are illegal in ISO BMFF / QuickTime
      return null;
    }

    boxes.push({ type, start: offset, headerSize, end: boxEnd });
    offset = boxEnd;
  }

  if (offset !== rangeEnd) return null;
  return boxes;
}

function validateFtypBox(buf: Buffer, box: IsoBox, requireMp4Brand: boolean): boolean {
  const payloadStart = box.start + box.headerSize;
  const payloadLen = box.end - payloadStart;
  // Minimum ftyp payload: 4-byte major_brand + 4-byte minor_version = 8 bytes (total box >= 16)
  if (payloadLen < 8 || (payloadLen - 8) % 4 !== 0) return false;
  if (!isPrintableFourCC(buf, payloadStart)) return false;

  const majorBrand = readFourCC(buf, payloadStart);
  const brands: string[] = [majorBrand];

  for (let pos = payloadStart + 8; pos + 4 <= box.end; pos += 4) {
    if (!isPrintableFourCC(buf, pos)) return false;
    brands.push(readFourCC(buf, pos));
  }

  if (!requireMp4Brand) {
    return true;
  }

  return brands.some((brand) => RECOGNIZED_MP4_BRANDS.has(brand));
}

function validateMvhdBox(buf: Buffer, box: IsoBox): boolean {
  const payloadStart = box.start + box.headerSize;
  const payloadLen = box.end - payloadStart;
  if (payloadLen < 100) return false;
  const version = buf[payloadStart];
  if (version === 0) {
    return payloadLen >= 100; // FullBox (4) + v0 mvhd body (96) = 100
  }
  if (version === 1) {
    return payloadLen >= 112; // FullBox (4) + v1 mvhd body (108) = 112
  }
  return false;
}

function validateStsdBox(buf: Buffer, box: IsoBox): boolean {
  const payloadStart = box.start + box.headerSize;
  const payloadLen = box.end - payloadStart;
  // FullBox (4 bytes version+flags) + entry_count (4 bytes) = 8 bytes minimum
  if (payloadLen < 8) return false;
  const entryCount = buf.readUInt32BE(payloadStart + 4);
  if (entryCount < 1) return false;

  // Validate at least the first sample entry box sits cleanly within stsd
  const firstEntryOffset = payloadStart + 8;
  if (firstEntryOffset + 8 > box.end) return false;
  const entrySize = buf.readUInt32BE(firstEntryOffset);
  if (entrySize < 16 || firstEntryOffset + entrySize > box.end) return false;
  if (!isPrintableFourCC(buf, firstEntryOffset + 4)) return false;

  return true;
}

function isValidVideoTrak(buf: Buffer, trakBox: IsoBox): boolean {
  const trakChildren = readIsoBoxes(
    buf,
    trakBox.start + trakBox.headerSize,
    trakBox.end,
    MAX_CHILD_ISO_BOXES,
    false
  );
  if (!trakChildren) return false;

  const mdiaBox = trakChildren.find((b) => b.type === "mdia");
  if (!mdiaBox) return false;

  const mdiaChildren = readIsoBoxes(
    buf,
    mdiaBox.start + mdiaBox.headerSize,
    mdiaBox.end,
    MAX_CHILD_ISO_BOXES,
    false
  );
  if (!mdiaChildren) return false;

  // 1. Verify hdlr FullBox declares handler_type / component_subtype === "vide"
  // Layout: [box header (8)] [version+flags (4)] [pre_defined / component_type (4)] [handler_type (4)]
  const hdlrBox = mdiaChildren.find((b) => b.type === "hdlr");
  if (!hdlrBox) return false;
  const hdlrPayloadStart = hdlrBox.start + hdlrBox.headerSize;
  const hdlrPayloadLen = hdlrBox.end - hdlrPayloadStart;
  if (hdlrPayloadLen < 24) return false;
  const handlerTypeOffset = hdlrPayloadStart + 8;
  if (!isPrintableFourCC(buf, handlerTypeOffset)) return false;
  const handlerType = readFourCC(buf, handlerTypeOffset);
  if (handlerType !== "vide") return false;

  // 2. Verify minf contains Video Media Header (`vmhd`) AND `stbl -> stsd` with >= 1 codec entry
  const minfBox = mdiaChildren.find((b) => b.type === "minf");
  if (!minfBox) return false;

  const minfChildren = readIsoBoxes(
    buf,
    minfBox.start + minfBox.headerSize,
    minfBox.end,
    MAX_CHILD_ISO_BOXES,
    false
  );
  if (!minfChildren) return false;

  const vmhdBox = minfChildren.find((b) => b.type === "vmhd");
  if (!vmhdBox) return false;
  // vmhd FullBox payload is at least 12 bytes (4 version/flags + 2 graphicsmode + 6 opcolor)
  if (vmhdBox.end - (vmhdBox.start + vmhdBox.headerSize) < 12) return false;

  const stblBox = minfChildren.find((b) => b.type === "stbl");
  if (!stblBox) return false;

  const stblChildren = readIsoBoxes(
    buf,
    stblBox.start + stblBox.headerSize,
    stblBox.end,
    MAX_CHILD_ISO_BOXES,
    false
  );
  if (!stblChildren) return false;

  const stsdBox = stblChildren.find((b) => b.type === "stsd");
  if (!stsdBox) return false;

  return validateStsdBox(buf, stsdBox);
}

function validateIsoBmffVideo(
  buf: Buffer,
  mime: "video/mp4" | "video/quicktime"
): VideoValidationResult {
  const topBoxes = readIsoBoxes(buf, 0, buf.length, MAX_TOP_LEVEL_ISO_BOXES, true);
  if (!topBoxes || topBoxes.length === 0) {
    return {
      ok: false,
      error: "Uploaded video has an invalid or corrupted MP4/MOV container structure.",
    };
  }

  const ftypBox = topBoxes.find((b) => b.type === "ftyp");
  if (mime === "video/mp4") {
    if (!ftypBox || !validateFtypBox(buf, ftypBox, true)) {
      return {
        ok: false,
        error: "Uploaded MP4 file is missing a valid MP4 file-type header (ftyp).",
      };
    }
  } else if (ftypBox) {
    // Modern QuickTime MOV with ftyp: validate ftyp box syntax
    if (!validateFtypBox(buf, ftypBox, false)) {
      return {
        ok: false,
        error: "Uploaded QuickTime MOV file has a malformed file-type header.",
      };
    }
  }

  const hasMediaData = topBoxes.some((b) => b.type === "mdat" || b.type === "moof");
  if (!hasMediaData) {
    return {
      ok: false,
      error: "Uploaded video container is missing media data (mdat/moof).",
    };
  }

  const moovBox = topBoxes.find((b) => b.type === "moov");
  if (!moovBox) {
    return {
      ok: false,
      error: "Uploaded video container is missing its movie header (moov).",
    };
  }

  const moovChildren = readIsoBoxes(
    buf,
    moovBox.start + moovBox.headerSize,
    moovBox.end,
    MAX_CHILD_ISO_BOXES,
    false
  );
  if (!moovChildren) {
    return {
      ok: false,
      error: "Uploaded video container has a malformed moov structure.",
    };
  }

  const mvhdBox = moovChildren.find((b) => b.type === "mvhd");
  if (!mvhdBox || !validateMvhdBox(buf, mvhdBox)) {
    return {
      ok: false,
      error: "Uploaded video container is missing a valid movie header (mvhd).",
    };
  }

  const trakBoxes = moovChildren.filter((b) => b.type === "trak");
  if (trakBoxes.length === 0) {
    return {
      ok: false,
      error: "Uploaded video container does not declare any media tracks.",
    };
  }

  const hasVideoTrack = trakBoxes.some((trak) => isValidVideoTrak(buf, trak));
  if (!hasVideoTrack) {
    return {
      ok: false,
      error: "Uploaded file does not contain a valid video track (audio-only or metadata-only files are not allowed).",
    };
  }

  return {
    ok: true,
    container: mime === "video/quicktime" ? "quicktime" : "mp4",
    hasVideoTrack: true,
  };
}

// =====================================================
// RFC 8794 EBML / STRICT WEBM STRUCTURAL PARSER
// =====================================================

type EbmlElement = {
  id: number;
  dataStart: number;
  dataSize: number | null; // null represents unknown-size VINT (valid on Segment/Cluster)
  end: number | null;
};

function readEbmlElementId(
  buf: Buffer,
  offset: number,
  limit: number
): { id: number; length: number } | null {
  if (offset >= limit) return null;
  const first = buf[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 4 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 4 || offset + length > limit) return null;

  let id = 0;
  for (let i = 0; i < length; i += 1) {
    id = id * 256 + buf[offset + i];
  }
  return { id, length };
}

function readEbmlVintSize(
  buf: Buffer,
  offset: number,
  limit: number
): { size: number | null; length: number } | null {
  if (offset >= limit) return null;
  const first = buf[offset];
  if (first === 0) return null;

  let length = 1;
  let mask = 0x80;
  while (length <= 8 && (first & mask) === 0) {
    mask >>= 1;
    length += 1;
  }
  if (length > 8 || offset + length > limit) return null;

  const firstDataBits = first & (mask - 1);
  let value = BigInt(firstDataBits);
  let allOnes = firstDataBits === mask - 1;

  for (let i = 1; i < length; i += 1) {
    const b = buf[offset + i];
    if (b !== 0xff) allOnes = false;
    value = (value << BigInt(8)) | BigInt(b);
  }

  if (allOnes) {
    return { size: null, length }; // Unknown size (used by streaming/MediaRecorder WebM)
  }

  if (value > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { size: Number(value), length };
}

function readEbmlElement(
  buf: Buffer,
  offset: number,
  limit: number
): EbmlElement | null {
  const idInfo = readEbmlElementId(buf, offset, limit);
  if (!idInfo) return null;
  const sizeInfo = readEbmlVintSize(buf, offset + idInfo.length, limit);
  if (!sizeInfo) return null;

  const dataStart = offset + idInfo.length + sizeInfo.length;
  if (sizeInfo.size === null) {
    return { id: idInfo.id, dataStart, dataSize: null, end: null };
  }

  const end = dataStart + sizeInfo.size;
  if (end > limit) return null;

  return { id: idInfo.id, dataStart, dataSize: sizeInfo.size, end };
}

function tracksContainVideoTrack(
  buf: Buffer,
  tracksStart: number,
  tracksEnd: number
): boolean {
  let pos = tracksStart;
  let count = 0;

  while (pos < tracksEnd && count < 64) {
    count += 1;
    const entry = readEbmlElement(buf, pos, tracksEnd);
    if (!entry || entry.end === null) return false;

    if (entry.id === 0xae) {
      // TrackEntry (0xAE)
      let childPos = entry.dataStart;
      let childCount = 0;
      while (childPos < entry.end && childCount < 64) {
        childCount += 1;
        const child = readEbmlElement(buf, childPos, entry.end);
        if (!child || child.end === null) return false;

        // TrackType (0x83): 1 = video, 2 = audio
        if (child.id === 0x83 && child.dataSize !== null && child.dataSize >= 1 && child.dataSize <= 4) {
          let trackType = 0;
          for (let i = 0; i < child.dataSize; i += 1) {
            trackType = trackType * 256 + buf[child.dataStart + i];
          }
          if (trackType === 1) {
            return true;
          }
        }
        childPos = child.end;
      }
    }

    pos = entry.end;
  }

  return false;
}

const WEBM_SEGMENT_KNOWN_CHILDREN = new Set([
  0x114d9b74, // SeekHead
  0x1549a966, // Info
  0x1654ae6b, // Tracks
  0x1f43b675, // Cluster
  0x1c53bb6b, // Cues
  0x1254c367, // Tags
  0xec, // Void
  0xbf, // CRC-32
]);

function validateWebmVideo(buf: Buffer): VideoValidationResult {
  // 1. Parse top-level EBML Header (0x1A45DFA3) at byte 0
  const ebmlHeader = readEbmlElement(buf, 0, buf.length);
  if (!ebmlHeader || ebmlHeader.id !== 0x1a45dfa3 || ebmlHeader.end === null) {
    return {
      ok: false,
      error: "Uploaded WebM file is missing a valid EBML header.",
    };
  }

  // 2. Walk EBML Header children and enforce strict DocType === "webm" (rejects Matroska)
  let docType: string | null = null;
  let headerPos = ebmlHeader.dataStart;
  let headerChildCount = 0;

  while (headerPos < ebmlHeader.end && headerChildCount < 32) {
    headerChildCount += 1;
    const child = readEbmlElement(buf, headerPos, ebmlHeader.end);
    if (!child || child.end === null) {
      return {
        ok: false,
        error: "Uploaded WebM EBML header is malformed.",
      };
    }

    if (child.id === 0x4282 && child.dataSize !== null) {
      docType = buf
        .subarray(child.dataStart, child.end)
        .toString("ascii")
        .replace(/\0+$/, "");
    }
    headerPos = child.end;
  }

  if (docType !== "webm") {
    return {
      ok: false,
      error: "Only genuine WebM files (DocType webm) are accepted; Matroska and other EBML types are not supported.",
    };
  }

  // 3. Parse top-level Segment (0x18538067) immediately after EBML Header
  const segment = readEbmlElement(buf, ebmlHeader.end, buf.length);
  if (!segment || segment.id !== 0x18538067) {
    return {
      ok: false,
      error: "Uploaded WebM file is missing a valid Segment element.",
    };
  }

  const segmentEnd = segment.end ?? buf.length;
  // For known-size WebM segments, disallow trailing non-EBML garbage after Segment
  if (segment.end !== null && segment.end !== buf.length) {
    return {
      ok: false,
      error: "Uploaded WebM container contains unexpected trailing data.",
    };
  }

  // 4. Walk top-level Segment children to validate WebM framing and verify a video track (TrackType === 1)
  let segPos = segment.dataStart;
  let segChildCount = 0;
  let sawValidWebmChild = false;
  let hasVideoTrack = false;

  while (segPos < segmentEnd && segChildCount < 128) {
    segChildCount += 1;
    const child = readEbmlElement(buf, segPos, segmentEnd);
    if (!child) {
      return {
        ok: false,
        error: "Uploaded WebM Segment contains malformed EBML elements.",
      };
    }

    if (WEBM_SEGMENT_KNOWN_CHILDREN.has(child.id)) {
      sawValidWebmChild = true;
    }

    if (child.id === 0x1654ae6b) {
      // Tracks element must have a finite size
      if (child.end === null) {
        return {
          ok: false,
          error: "Uploaded WebM Tracks element is malformed.",
        };
      }
      if (tracksContainVideoTrack(buf, child.dataStart, child.end)) {
        hasVideoTrack = true;
      }
    }

    // Stop scanning once we reach an unknown-size streaming Cluster (MediaRecorder)
    if (child.end === null) {
      if (child.id === 0x1f43b675) {
        break;
      }
      return {
        ok: false,
        error: "Uploaded WebM contains an unexpected unknown-size element.",
      };
    }

    segPos = child.end;
    if (hasVideoTrack && child.id === 0x1f43b675) {
      // Video track already verified and first Cluster reached cleanly
      break;
    }
  }

  if (!sawValidWebmChild || !hasVideoTrack) {
    return {
      ok: false,
      error: "Uploaded WebM file does not contain a valid video track (audio-only WebM files are not allowed).",
    };
  }

  return {
    ok: true,
    container: "webm",
    hasVideoTrack: true,
  };
}

/**
 * Validates that an uploaded video file matches its declared MIME type and contains
 * a genuine structural video container with at least one actual video track.
 */
export function validateVideoContainerBuffer(
  buffer: Buffer,
  mimeType: string
): VideoValidationResult {
  if (!ALLOWED_VIDEO_MIME_SET.has(mimeType)) {
    return {
      ok: false,
      error: "Only MP4, WebM, or MOV video files are supported.",
    };
  }

  if (!Buffer.isBuffer(buffer) || buffer.length <= 0 || buffer.length > MAX_VIDEO_UPLOAD_BYTES) {
    return {
      ok: false,
      error: "Video file must be non-empty and under 25 MB.",
    };
  }

  if (hasDisallowedNonVideoSignature(buffer)) {
    return {
      ok: false,
      error: "Uploaded file is not a valid MP4, MOV, or WebM video.",
    };
  }

  if (mimeType === "video/webm") {
    return validateWebmVideo(buffer);
  }

  return validateIsoBmffVideo(
    buffer,
    mimeType as "video/mp4" | "video/quicktime"
  );
}
