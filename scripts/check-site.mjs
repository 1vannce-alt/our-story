// Checks the site without a browser: node scripts/check-site.mjs
//   1. Every .js file, and every script written inside a page, has valid syntax.
//   2. Every local file that a page or stylesheet links to exists, with the same upper and lower case.
//   3. Every local chapter in the list on the landing page has an index.html.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));

// GitHub Pages serves only committed files, so ask git and not the disk.
const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" }).split("\0").filter(Boolean);
const known = new Set(files);
const problems = [];
let links = 0;

const isLocal = (link) => link && !/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(link);

function checkLink(from, link) {
  if (!isLocal(link)) return;
  links += 1;
  if (link.startsWith("/")) {
    problems.push(`${from}: links to ${link}, but the site is served under /our-story/. Use a relative path`);
    return;
  }
  const clean = decodeURIComponent(link.replaceAll("&amp;", "&").split(/[?#]/)[0]);
  let target = path.posix.normalize(path.posix.join(path.posix.dirname(from), clean));
  if (clean === "") target = from;
  else if (clean.endsWith("/") || target === ".") target = path.posix.join(target, "index.html");
  // Pages also opens a folder that is linked without its last slash.
  if (known.has(`${target}/index.html`)) return;
  if (!known.has(target)) problems.push(`${from}: links to ${link}, but ${target} is not in the repo`);
}

for (const file of files) {
  if (/\.m?js$/.test(file)) {
    const run = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
    if (run.status !== 0) problems.push(`${file}: syntax error\n${run.stderr.trim()}`);
  }
  if (file.endsWith(".html")) {
    const html = readFileSync(file, "utf8").replace(/<!--[\s\S]*?-->/g, "");
    for (const tag of html.matchAll(/<[a-z][^>]*>/gi)) {
      for (const m of tag[0].matchAll(/\s(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) checkLink(file, m[1] ?? m[2]);
    }
    for (const [, attributes, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      // Plain scripts only. Modules and data blocks have a type.
      if (/\s(?:src|type)\s*=/i.test(attributes)) continue;
      try {
        new vm.Script(code, { filename: file });
      } catch (error) {
        problems.push(`${file}: syntax error in a script inside the page\n${error.stack.split("\n    at ")[0]}`);
      }
    }
  }
  if (/\.(css|html)$/.test(file)) {
    // Scripts are left out, because fullUrl(url) in one is not a stylesheet link.
    const css = readFileSync(file, "utf8").replace(/<script[\s\S]*?<\/script>|<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//gi, "");
    for (const m of css.matchAll(/\burl\(\s*["']?([^"')]+)["']?\s*\)/gi)) checkLink(file, m[1].trim());
  }
}

// The landing page builds its links in a script, from lines like: url: "monthsary/chapter-01/"
const chapters = [...readFileSync("index.html", "utf8").replace(/^\s*\/\/.*$/gm, "").matchAll(/\burl:\s*["']([^"']+)["']/g)].map((m) => m[1]);
if (chapters.length === 0) problems.push("index.html: found no chapters. If the list changed shape, update this script");
for (const url of chapters) checkLink("index.html", url);

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`Site OK: ${links} local links in ${files.length} files.`);
