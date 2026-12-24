// node test/run.mjs [name ...]   runs the tests, two at a time
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";

const wanted = process.argv.slice(2),
  queue = readdirSync(import.meta.dirname).filter(
    (f) => f.endsWith(".mjs") && f !== "run.mjs" && (!wanted.length || wanted.some((w) => f.includes(w))),
  );
let failed = 0;
const one = (file) =>
  new Promise((done) => {
    const began = Date.now(),
      p = spawn(process.execPath, [join(import.meta.dirname, file)]);
    let text = "";
    for (const s of [p.stdout, p.stderr])
      s.on("data", (d) => {
        text += d;
      });
    p.on("close", (code) => {
      if (code) failed++;
      const count = (text.match(/^ok /gm) ?? []).length,
        skip = text.match(/^skip .*/gm) ?? [];
      console.log(
        code
          ? `FAIL ${file}\n${text}`
          : `ok   ${file}  ${count} checks in ${Math.round((Date.now() - began) / 1000)} s${skip.map((s) => `\n     ${s}`).join("")}`,
      );
      done();
    });
  });
await Promise.all(
  [1, 2].map(async () => {
    while (queue.length) await one(queue.shift());
  }),
);
process.exit(failed ? 1 : 0);
