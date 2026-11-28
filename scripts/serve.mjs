import http from "node:http";
import fs from "node:fs/promises";
const html = new URL("../打开原型.html", import.meta.url);
http
  .createServer(async (req, res) => {
    if (req.url === "/favicon.ico") {
      res.writeHead(204);
      return res.end();
    }
    if (req.url === "/userscripts/bridge.user.js") {
      // Local install / update source for the Tampermonkey bridge.
      res.setHeader("Content-Type", "text/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      return res.end(await fs.readFile(new URL("../userscripts/项目实施云文档桥接.user.js", import.meta.url)));
    }
    if (!["/", "/index.html"].includes(req.url)) {
      res.writeHead(404);
      return res.end("Not found");
    }
    try {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.setHeader("Cache-Control", "no-store");
      res.end(await fs.readFile(html));
    } catch {
      res.writeHead(503);
      res.end("Build the prototype first.");
    }
  })
  .on("error", (error) => {
    // A second start (e.g. double-clicking the launcher twice) finds the App already running.
    if (error.code === "EADDRINUSE") console.log(`App 已在运行：http://127.0.0.1:${process.env.PORT || 5174}/`);
    else throw error;
  })
  .listen(Number(process.env.PORT || 5174), "127.0.0.1", () =>
    console.log(`Prototype: http://127.0.0.1:${process.env.PORT || 5174}/`),
  );
