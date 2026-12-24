// One page is broken on purpose, one is fine but full of things that look suspicious.
import { execFile } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dirname,
  script = join(here, "../skills/check-page/scripts/check.mjs");
const run = (...args) =>
  new Promise((done) =>
    execFile(process.execPath, [script, ...args], { encoding: "utf8" }, (error, out, err) =>
      done({ code: error?.code ?? 0, out, err }),
    ),
  );
let bad = 0;
const test = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${note}`}`);
};

const expected = {
  "sideways-scroll": "div.wide",
  "cut-text": "p.cut",
  "text-on-text": "p.a",
  covered: "#covered",
  "ignores-clicks": "#deaf",
  "no-name": "#nameless",
  "broken-image": "#gone",
  "failed-request": "",
  "script-error": "",
  "console-error": "",
  "no-lang": "",
  "small-target": "div.tiny > a",
  "stretched-image": "#noalt",
  "no-alt": "#noalt",
  contrast: "p.pale",
  "no-focus-style": "#covered",
  "keeps-moving": "div.spin",
  "dead-button": "#dead",
  "dead-anchor": 'p > a "Leads nowhere',
  "dead-link": 'a "to a missing file',
  "invisible-text": "p.never",
};
const [broken, clean, text, live, missing, option, curtain, root] = await Promise.all([
  run(join(here, "fixtures/broken"), "--click", "--links", "--json"),
  run(join(here, "fixtures/clean/index.html"), "--click", "--links", "--json"),
  run(join(here, "fixtures/clean"), "--sizes", "500x700"),
  run("https://example.com", "--click"),
  run("nowhere"),
  run(here, "--colour"),
  run(join(here, "fixtures/curtain"), "--json", "--sizes", "phone"),
  run(join(here, "fixtures/clean"), "--root", here, "--sizes", "phone"),
]);

const b = JSON.parse(broken.out),
  c = JSON.parse(clean.out);
for (const [kind, where] of Object.entries(expected))
  test(
    `finds ${kind}`,
    b.found.some((f) => f.kind === kind && f.where.startsWith(where)),
    JSON.stringify(b.found.filter((f) => f.kind === kind)),
  );
test(
  "finds an error that only a click causes",
  b.found.some((f) => f.where.startsWith("#throws") && f.text.includes("undefinedFunction")),
);
test(
  "finds a button under a ::after",
  b.found.some((f) => f.kind === "covered" && f.where.startsWith("#veiled")),
);
test(
  "sideways scrolling only on the phone",
  b.found.find((f) => f.kind === "sideways-scroll")?.sizes.join() === "phone",
);
test("exit code 1 for errors", broken.code === 1);
test("no false alarm on the clean page", c.found.length === 0, JSON.stringify(c.found));
test("exit code 0 when clean", clean.code === 0);
test(
  "pictures exist",
  c.pictures.length >= 6 && c.pictures.every((p) => existsSync(p) && statSync(p).size > 2000),
);
test(
  "own window size and readable text",
  text.code === 0 && text.out.includes("500x700"),
  text.out + text.err,
);
test("does not press buttons on live sites", live.code === 2 && live.err.includes("local pages"));
test("explains a wrong path", missing.code === 2 && missing.err.includes("neither"));
test("explains a wrong option", option.code === 2 && option.err.includes("--colour"));
const g = JSON.parse(curtain.out).found;
test(
  "a curtain is one finding, not many",
  g.length === 1 && g[0].kind === "curtain" && g[0].where.startsWith("#gate"),
  JSON.stringify(g),
);
test("--root", root.code === 0, root.out + root.err);
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
