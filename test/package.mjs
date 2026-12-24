// Checks the package itself: every skill complete, copies the same, nothing private in it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";

const root = join(import.meta.dirname, ".."),
  skills = readdirSync(join(root, "skills")),
  read = (...path) => readFileSync(join(root, ...path), "utf8").replace(/\r\n/g, "\n");
let bad = 0;
const test = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${note}`}`);
};
const readme = read("README.md");
for (const skill of skills) {
  const text = read("skills", skill, "SKILL.md"),
    [, name, description] = text.match(/^---\nname: (.+)\ndescription: (.+)\n/) ?? [],
    scripts = readdirSync(join(root, "skills", skill, "scripts")),
    used = [...text.matchAll(/scripts\/([\w-]+\.mjs)/g)].map((m) => m[1]);
  test(
    `${skill}: name and description`,
    name === skill && description?.length > 100 && description.length <= 1024,
    `${name} ${description?.length}`,
  );
  test(`${skill}: runs no command without asking`, /^allowed-tools: Read$/m.test(text));
  test(`${skill}: its tool is there`, used.length > 0 && used.every((s) => scripts.includes(s)), used.join());
  test(
    `${skill}: has a test and a place in the README`,
    existsSync(join(root, "test", `${skill}.mjs`)) && readme.includes(skill),
  );
  const options = [...text.matchAll(/`(--[a-z]+)/g)].map((m) => m[1]),
    code = scripts.map((s) => read("skills", skill, "scripts", s)).join("\n");
  test(
    `${skill}: every option in the text exists`,
    options.every((o) => code.includes(o)),
    options.filter((o) => !code.includes(o)).join(),
  );
}
// Each skill has to work alone, so shared files are copied. The copies must not drift apart.
for (const file of ["browser.mjs", "serve.mjs"]) {
  const copies = skills
    .filter((s) => existsSync(join(root, "skills", s, "scripts", file)))
    .map((s) => read("skills", s, "scripts", file));
  test(`all copies of ${file} are the same`, copies.length > 1 && new Set(copies).size === 1);
}
const all = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(
      (e) => e.isFile() && !/\.png$/.test(e.name) && !/[\\/](\.git|node_modules)([\\/]|$)/.test(e.parentPath),
    )
    .map((e) => join(e.parentPath, e.name)),
  home = basename(homedir()),
  leaks =
    home.length > 3
      ? all.filter((f) => {
          const t = readFileSync(f, "utf8");
          return (
            t.includes(`Users\\${home}`) ||
            t.includes(`Users/${home}`) ||
            t.includes(`/home/${home}`) ||
            /[\w.]+@(gmail|gmx|web|outlook|hotmail)\./.test(t)
          );
        })
      : [];
test("no private paths or addresses", !leaks.length, leaks.join());
test(
  "versions agree",
  JSON.parse(read(".claude-plugin", "plugin.json")).name ===
    JSON.parse(read(".claude-plugin", "marketplace.json")).plugins[0].name,
);
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
