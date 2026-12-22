import fs from "node:fs";
import path from "node:path";

const htmlSource = fs.readFileSync("lib/wickline-html.ts", "utf8");
const html = htmlSource.match(/wicklineHtmlBase64 = "([^"]+)"/)?.[1] ?? "";
const fallbackSource = fs.readFileSync("lib/wickline-static-assets.ts", "utf8");
const encodedFallbacks = [...fallbackSource.matchAll(/"base64":"([^"]+)"/g)].map((match) => match[1]);
const required = ["data/us-stocks.json", "data/us-etfs.json", "favicon.svg"];

if (html.length < 1000) {
  throw new Error("Generated Wickline HTML fallback is empty before Worker bundling");
}
if (encodedFallbacks.length !== required.length || encodedFallbacks.some((value) => value.length < 100)) {
  throw new Error("Generated Wickline static fallback payloads are incomplete");
}
for (const asset of required) {
  if (!fallbackSource.includes(asset)) {
    throw new Error("Generated fallback module is missing " + asset);
  }
}

function collectCodeFiles(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (absolute === path.join(".open-next", "assets")) continue;
      files.push(...collectCodeFiles(absolute));
    } else if (/\.(?:m?js|cjs)$/.test(entry.name)) {
      files.push(absolute);
    }
  }
  return files;
}

const codeFiles = collectCodeFiles(".open-next");
if (!codeFiles.length) throw new Error("No compiled OpenNext Worker/server JavaScript files were found");

function findEmbedded(prefix) {
  for (const file of codeFiles) {
    if (fs.readFileSync(file, "utf8").includes(prefix)) return file;
  }
  return null;
}

const htmlFile = findEmbedded(html.slice(0, 128));
if (!htmlFile) {
  throw new Error("Compiled OpenNext Worker/server bundles do not contain the generated Wickline HTML fallback");
}
const fallbackFiles = encodedFallbacks.map((value) => findEmbedded(value.slice(0, 96)));
if (fallbackFiles.some((file) => !file)) {
  throw new Error("Compiled OpenNext Worker/server bundles are missing one or more generated Wickline static fallback payloads");
}

console.log("Verified generated Wickline HTML fallback in", htmlFile);
console.log("Verified all three static fallback payloads in", [...new Set(fallbackFiles)].join(", "));
