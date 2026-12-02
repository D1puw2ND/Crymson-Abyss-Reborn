import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname, sep, relative, isAbsolute } from "node:path";

const base = resolve(process.env.TEMPLATE_ROOT || process.cwd());
const port = Number(process.env.PORT || 4188);

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".md": "text/plain; charset=utf-8",
};

createServer(async (req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
    const path = resolve(base, "." + urlPath.replace(/\/$/, "/index.html"));
    // works on Windows (backslashes) and POSIX: file must be inside `base`
    const rel = relative(base, path);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("Invalid path");
    const body = await readFile(path);
    res.setHeader("Content-Type", TYPES[extname(path).toLowerCase()] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-store");
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
