import { SOURCE_BUNDLE } from "./source-bundle.js";

const FALLBACK_MANIFEST = [
  "index.html",
  "src/main.js",
  "src/sdk-bootstrap.js",
  "src/abyss/audio.js",
  "src/abyss/data.js",
  "src/abyss/engine.js",
  "src/abyss/exporter.js",
  "src/abyss/i18n.js",
  "src/abyss/save.js",
  "src/abyss/source-bundle.js",
  "src/abyss/sprites.js",
  "src/abyss/worlds/world1.js",
  "src/abyss/worlds/world2.js",
  "src/abyss/worlds/world3.js",
  "src/abyss/worlds/world4.js",
  "src/abyss/worlds/world5.js",
  "serve.mjs",
  "package.json",
  "README.md",
];

// Standard CRC32 table for ZIP archive integrity
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Builds a standards-compliant uncompressed (Store) ZIP archive Blob
 * from a plain object mapping relative file paths to UTF-8 strings or Uint8Arrays.
 */
export function createZipBlob(filesMap) {
  const encoder = new TextEncoder();
  const entries = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts = [];
  const centralParts = [];

  for (const [rawPath, rawContent] of Object.entries(filesMap)) {
    const nameStr = rawPath.replace(/^\/+/, "");
    const nameBytes = encoder.encode(nameStr);
    const dataBytes =
      rawContent instanceof Uint8Array
        ? rawContent
        : encoder.encode(String(rawContent));
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    // Local File Header (30 bytes + filename)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // signature
    lv.setUint16(4, 20, true); // version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 flag
    lv.setUint16(8, 0, true); // compression: 0 (store)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // extra length
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    entries.push({ nameBytes, crc, size, offset, dosTime, dosDate });
    offset += localHeader.length + dataBytes.length;
  }

  let centralSize = 0;
  for (const e of entries) {
    // Central Directory File Header (46 bytes + filename)
    const ch = new Uint8Array(46 + e.nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true); // signature
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 flag
    cv.setUint16(10, 0, true); // compression: store
    cv.setUint16(12, e.dosTime, true);
    cv.setUint16(14, e.dosDate, true);
    cv.setUint32(16, e.crc, true);
    cv.setUint32(20, e.size, true);
    cv.setUint32(24, e.size, true);
    cv.setUint16(28, e.nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra len
    cv.setUint16(32, 0, true); // comment len
    cv.setUint16(34, 0, true); // disk number
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, e.offset, true); // local header offset
    ch.set(e.nameBytes, 46);

    centralParts.push(ch);
    centralSize += ch.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // signature
  ev.setUint16(4, 0, true); // disk num
  ev.setUint16(6, 0, true); // start disk
  ev.setUint16(8, entries.length, true); // entries on disk
  ev.setUint16(10, entries.length, true); // total entries
  ev.setUint32(12, centralSize, true); // central dir size
  ev.setUint32(16, offset, true); // central dir offset
  ev.setUint16(20, 0, true); // comment length

  return new Blob([...localParts, ...centralParts, eocd], {
    type: "application/zip",
  });
}

async function resolveSourceFiles() {
  if (SOURCE_BUNDLE && typeof SOURCE_BUNDLE === "object" && Object.keys(SOURCE_BUNDLE).length > 0) {
    return SOURCE_BUNDLE;
  }

  // Dev / standalone HTTP fallback: fetch editable source files directly
  if (typeof fetch === "function" && globalThis.location && /^https?:$/i.test(globalThis.location.protocol)) {
    const files = {};
    for (const path of FALLBACK_MANIFEST) {
      try {
        const res = await fetch(`./${path}`, { cache: "no-store" });
        if (res.ok) {
          files[path] = await res.text();
        }
      } catch {
        // Ignore individual missing optional files
      }
    }
    if (files["index.html"] && files["src/main.js"]) {
      return files;
    }
  }

  return null;
}

/**
 * Exports the complete editable source code of Crimson Abyss: Reborn as a ZIP file.
 * Returns { ok, filename, fileCount, bytes } on success, or { ok: false, reason } if unavailable.
 */
export async function exportSourceCodeZip(lang = "id") {
  if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return {
      ok: false,
      reason:
        lang === "id"
          ? "Browser ini tidak mendukung pembuatan dan pengunduhan file ZIP secara lokal."
          : "This browser does not support local ZIP file generation and download.",
    };
  }

  const files = await resolveSourceFiles();
  if (!files || !files["index.html"] || !files["src/main.js"]) {
    return {
      ok: false,
      reason:
        lang === "id"
          ? "Source code asli tidak tersedia di lingkungan saat ini (misalnya dibuka langsung lewat file:// tanpa bundle). Jalankan melalui server lokal atau versi build untuk mengekspor ZIP."
          : "Original source code is not accessible in this environment (e.g., opened via file:// without an embedded source bundle). Run via a local HTTP server or built release to export.",
    };
  }

  const blob = createZipBlob(files);
  if (!blob || blob.size < 100) {
    return {
      ok: false,
      reason:
        lang === "id"
          ? "Gagal menyusun arsip ZIP source code yang valid."
          : "Failed to assemble a valid source code ZIP archive.",
    };
  }

  const filename = "crimson-abyss-reborn-source.zip";
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  return {
    ok: true,
    filename,
    fileCount: Object.keys(files).length,
    bytes: blob.size,
  };
}
