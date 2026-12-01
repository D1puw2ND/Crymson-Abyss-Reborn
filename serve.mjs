import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
const base = resolve(process.env.TEMPLATE_ROOT || process.cwd()),
  port = Number(process.env.PORT || 4188);
createServer(async (req, res) => {
  try {
    const path = resolve(
      base,
      "." +
        new URL(req.url, "http://localhost").pathname.replace(
          /\/$/,
          "/index.html",
        ),
    );
    if (!path.startsWith(base + "/")) throw new Error("Invalid path");
    const body = await readFile(path);
    res.setHeader(
      "Content-Type",
      extname(path) === ".js"
        ? "text/javascript"
        : extname(path) === ".json"
          ? "application/json"
          : "text/html",
    );
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`http://127.0.0.1:${port}`));
