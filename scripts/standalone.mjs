import fs from "node:fs/promises";
const names = await fs.readdir("dist/assets");
const js = (
  await fs.readFile(
    "dist/assets/" + names.find((f) => f.endsWith(".js")),
    "utf8",
  )
).replace(/<\/script/gi, "<\\/script");
const cssName = names.find((f) => f.endsWith(".css"));
const css = cssName ? await fs.readFile("dist/assets/" + cssName, "utf8") : "";
await fs.writeFile(
  "打开原型.html",
  `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>项目管理工具</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`,
);
console.log("Standalone offline prototype: 打开原型.html");
