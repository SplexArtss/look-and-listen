// Films a page whose positions are known at every moment, then measures them in the finished film.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname,
  script = join(here, "../skills/film-page/scripts/film.mjs"),
  fixture = join(here, "fixtures/film"),
  folder = mkdtempSync(join(tmpdir(), "films-")),
  at = (name) => join(folder, name);
if (spawnSync("ffmpeg", ["-version"]).status !== 0) {
  console.log("skip film-page, ffmpeg is not installed");
  process.exit(0);
}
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
const W = 640,
  H = 360,
  pictures = (file) => {
    const d = spawnSync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-vf", `scale=${W}:${H}`, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"],
      { maxBuffer: 1e9 },
    ).stdout;
    return {
      count: d.length / (W * H * 3),
      px: (f, x, y) => [...d.subarray((f * W * H + y * W + x) * 3, (f * W * H + y * W + x) * 3 + 3)],
    };
  };
const left = (film, f, y) => {
    for (let x = 0; x < W; x++) if (film.px(f, x, y).every((v) => v > 170)) return x;
    return -1;
  },
  near = (a, b, by) => Math.abs(a - b) <= by,
  probe = (file) =>
    JSON.parse(
      spawnSync("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], {
        encoding: "utf8",
      }).stdout,
    );

spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "sine=440:duration=1", at("tone.wav")]);
writeFileSync(
  at("chance.html"),
  `<!doctype html><title>x</title><link rel="icon" href="data:,"><body><script>const c = crypto.getRandomValues(new Uint8Array(3)); document.body.style.background = "rgb(" + c + ")"; setInterval(() => { document.body.style.opacity = 0.5 + performance.now() % 500 / 1000; }, 50)</script>`,
);
const size = ["--size", "640x360"];
const [main, late, sound, chance, gif, webm, missing, odd] = await Promise.all([
  run(
    fixture,
    ...size,
    "--seconds",
    "4",
    "--do",
    "1 click text=Go",
    "--do",
    "2.5 scroll 700 1",
    "--out",
    at("main.mp4"),
  ),
  run(fixture, ...size, "--from", "2", "--seconds", "1", "--fps", "60", "--out", at("late.mp4")),
  run(
    fixture,
    "--size",
    "320x180",
    "--scale",
    "2",
    "--seconds",
    "2",
    "--sound",
    at("tone.wav"),
    "--out",
    at("sound.mp4"),
  ),
  run(at("chance.html"), ...size, "--seconds", "3", "--out", at("chance.mp4")),
  run(fixture, ...size, "--seconds", "1", "--fps", "10", "--out", at("a.gif")),
  run(fixture, ...size, "--seconds", "1", "--fps", "10", "--out", at("a.webm")),
  run(fixture, ...size, "--seconds", "1", "--do", "0.5 click #missing", "--out", at("no.mp4")),
  run(fixture, "--size", "641x360"),
]);

const film = pictures(at("main.mp4")),
  wrong = { css: [], raf: [], waapi: [], timer: [] };
for (let f = 0; f < film.count; f++) {
  const x = (f / 30) * 100;
  for (const [name, y] of [
    ["css", 30],
    ["raf", 70],
    ["waapi", 150],
  ])
    if (!near(left(film, f, y), x, 1.5)) wrong[name].push(f);
  if (!near(left(film, f, 110), Math.floor(f / 3 + 1e-6) * 10, 1.5)) wrong.timer.push(f);
}
test("has every picture", main.code === 0 && film.count === 120, `${film.count} ${main.out}${main.err}`);
for (const [name, list] of Object.entries(wrong))
  test(`every picture is exact: ${name}`, !list.length, `wrong in ${list.length}: ${list.slice(0, 8)}`);
const white = (f, x) => film.px(f, x, 340).every((v) => v > 170);
test("waits until everything is built", white(0, 10));
test("time waits while something loads", !white(14, 50) && white(16, 50));
test("clicks at the right time", left(film, 29, 190) === -1 && left(film, 34, 190) === 0);
test(
  "plays transitions",
  film.px(28, 30, 270)[2] < 60 &&
    near(film.px(48, 30, 270)[2], 40 + 0.5 * 215, 30) &&
    film.px(70, 30, 270)[2] > 230,
  `${film.px(48, 30, 270)}`,
);
test("scrolls", film.px(119, 330, 230)[1] > 200 && film.px(70, 330, 230)[1] < 90);
test(
  "keeps the colours",
  film.px(5, 600, 20).every((v, i) => near(v, [200, 60, 40][i], 5)),
  `${film.px(5, 600, 20)}`,
);
const second = pictures(at("late.mp4"));
test(
  "--from and --fps",
  second.count === 60 && near(left(second, 0, 70), 200, 1.5) && near(left(second, 30, 70), 250, 1.5),
  `${second.count} ${left(second, 0, 70)} ${late.err}`,
);
const s = probe(at("sound.mp4"));
test(
  "--sound and --scale",
  s.streams.length === 2 && s.streams[0].width === 640 && near(+s.format.duration, 2, 0.1),
  JSON.stringify(s.format) + sound.err,
);
test(
  "notices a page that differs every time",
  chance.code === 0 && chance.out.includes("filmed in one go"),
  chance.out + chance.err,
);
test(
  "gif and webm",
  [gif, webm].every((r) => r.code === 0) &&
    statSync(at("a.gif")).size > 1000 &&
    statSync(at("a.webm")).size > 1000,
  gif.err + webm.err,
);
test("draws a sheet", existsSync(at("main-sheet.jpg")));
test("explains a missing element", missing.code === 2 && missing.err.includes("#missing"), missing.err);
test("explains an odd size", odd.code === 2 && odd.err.includes("even"), odd.err);
rmSync(folder, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
