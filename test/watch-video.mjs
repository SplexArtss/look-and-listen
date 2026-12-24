// Paints videos picture by picture, so that every cut and every fault is known, then watches them.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname,
  script = join(here, "../skills/watch-video/scripts/watch.mjs"),
  folder = mkdtempSync(join(tmpdir(), "videos-")),
  W = 160,
  H = 90,
  at = (name) => join(folder, name);
if (spawnSync("ffmpeg", ["-version"]).status !== 0) {
  console.log("skip watch-video, ffmpeg is not installed");
  process.exit(0);
}
let bad = 0;
const test = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${note}`}`);
};
const run = (...args) =>
  new Promise((done) =>
    execFile(process.execPath, [script, ...args, "--out", folder], { encoding: "utf8" }, (error, out, err) =>
      done({ code: error?.code ?? 0, out, err, ...(out.startsWith("{") && JSON.parse(out)) }),
    ),
  );

function video(name, fps, frames, paint, { sound, format = "yuv420p" } = {}) {
  const d = Buffer.alloc(W * H * 3 * frames);
  for (let f = 0; f < frames; f++)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = paint(f, x, y),
          o = ((f * H + y) * W + x) * 3;
        d[o] = c[0];
        d[o + 1] = c[1];
        d[o + 2] = c[2];
      }
  const r = spawnSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-s",
      `${W}x${H}`,
      "-r",
      String(fps),
      "-i",
      "-",
      ...(sound ? ["-f", "lavfi", "-t", String(sound), "-i", "sine=300"] : []),
      "-c:v",
      "libx264",
      "-crf",
      "12",
      "-pix_fmt",
      format,
      ...(sound ? ["-c:a", "aac"] : []),
      at(name),
    ],
    { input: d, maxBuffer: 1e9 },
  );
  if (r.status) throw new Error(String(r.stderr));
  return at(name);
}
// Four scenes that look alike in brightness and move all the time.
const wave = (v) => 128 + 100 * Math.sin(v),
  scene = (n, f, x, y) =>
    [
      (f, x, y) => [wave((x + f * 2) / 12), wave(y / 9), 90],
      (f, x, y) => [60, wave((x - y + f * 3) / 15), wave(x / 20)],
      (f, x, y) => [wave((y + f) / 7), 70, wave((x + y) / 25)],
      (f, x, y) => {
        const d = Math.hypot(x - 80 - 40 * Math.sin(f / 15), y - 45);
        return d < 25 ? [240, 200, 60] : [40, 60, 110];
      },
    ][n](f, x, y),
  mix = (a, b, p) => a.map((v, i) => v * (1 - p) + b[i] * p);

const files = {
  cuts: video("cuts.mp4", 30, 150, (f, x, y) => scene(f < 30 ? 0 : f < 45 ? 1 : f < 105 ? 2 : 3, f, x, y), {
    sound: 5,
  }),
  fade: video("fade.mp4", 30, 90, (f, x, y) =>
    mix(scene(0, f, x, y), scene(1, f, x, y), Math.max(0, Math.min(1, (f - 30) / 20))),
  ),
  fast: video("fast.mp4", 30, 90, (f, x, y) => {
    const s = f < 45 ? (f * f) / 12 : 337 - (90 - f) ** 2 / 12;
    return [wave((x + s) / 18), wave((x + s) / 31 + y / 20), 80];
  }),
  dark: video("dark.mp4", 30, 60, (f, x, y) =>
    Math.hypot(x - 20 - f, y - 45) < 5 ? [250, 200, 80] : [0, 0, 0],
  ),
  flash: video("flash.mp4", 30, 60, (f, x, y) =>
    f === 30 || f === 31 ? [250, 250, 250] : scene(3, f, x, y),
  ),
  flicker: video("flicker.mp4", 30, 90, (f) => (f > 20 && f % 6 < 3 ? [240, 240, 240] : [15, 15, 15])),
  turning: video("turning.mp4", 30, 90, (f, x, y) => {
    const w = 30 * Math.abs(Math.cos(f / 4));
    return Math.abs(x - 80) < w && Math.abs(y - 45) < 30 ? [240, 200, 60] : [10, 10, 20];
  }),
  black: video("black.mp4", 30, 90, (f, x, y) => (f < 15 ? [0, 0, 0] : scene(3, f, x, y)), { sound: 5 }),
  doubled: video("doubled.mp4", 60, 180, (f, x, y) => scene(0, f >> 1, x, y)),
  stutter: video("stutter.mp4", 30, 90, (f, x, y) => scene(0, f === 40 || f === 62 ? f - 1 : f, x, y)),
  still: video("still.mp4", 30, 90, (f, x, y) => scene(0, f < 30 ? f : 30, x, y)),
  rush: video("rush.mp4", 30, 90, (f, x, y) => {
    const g = f === 40 || f === 47 ? f - 1 : f,
      a = Math.floor((x + g * 13) / 7),
      b = Math.floor(y / 7),
      v = (a * 7919 + b * 104729) % 223;
    return [v, 255 - v, 90];
  }),
  ending: video("ending.mp4", 30, 60, (f, x, y) => scene(0, f < 30 ? f : f === 30 ? 29 : 31, x, y)),
  bars: video("bars.mp4", 30, 45, (f, x, y) => (y < 12 || y >= 78 ? [0, 0, 0] : scene(0, f, x, y)), {
    format: "yuv444p",
  }),
  loop: video("loop.mp4", 30, 60, (f, x, y) => [wave(x / 12 + (f / 60) * 2 * Math.PI), wave(y / 9), 90]),
  counted: video(
    "counted.mp4",
    30,
    200,
    (f, x) => ((f >> Math.floor(x / 20)) & 1 ? [230, 230, 230] : [25, 25, 25]),
    { sound: 6.67 },
  ),
};
const names = Object.keys(files),
  r = {},
  results = await Promise.all([
    ...names.map((n) => run(files[n], "--json")),
    run(files.counted, "--at", "4", "--frames", "4", "--json"),
    run(files.cuts, "--from", "1.2", "--to", "3", "--json"),
    run(files.cuts),
    run(at("missing.mp4")),
    run(files.cuts, "--at", "99"),
  ]);
names.forEach((n, i) => {
  r[n] = results[i];
});
const [strip, part, plain, missing, late] = results.slice(names.length),
  kinds = (n) => r[n].found.map((f) => f.kind).join();

test("finds the cuts", String(r.cuts.cuts) === "1,1.5,3.5" && r.cuts.shots.count === 4, `${r.cuts.cuts}`);
test("nothing else to say about a good video", !kinds("cuts"), kinds("cuts"));
for (const n of ["fade", "fast", "dark", "turning", "loop", "ending"])
  test(
    `no false cut or alarm: ${n}`,
    !r[n].cuts.length && !r[n].found.some((f) => f.level !== "hint"),
    `${r[n].cuts} ${kinds(n)}`,
  );
test(
  "a flash is not a cut",
  !r.flash.cuts.length && kinds("flash") === "flash",
  `${r.flash.cuts} ${kinds("flash")}`,
);
test("finds flicker", kinds("flicker").includes("flicker") && r.flicker.code === 1, kinds("flicker"));
test(
  "finds a black start",
  kinds("black").includes("black-start") &&
    r.black.found.find((f) => f.kind === "black-start").text.includes("0.50 s"),
  JSON.stringify(r.black.found),
);
test("finds sound that is too long", kinds("black").includes("sound-length"));
test("finds doubled pictures", kinds("doubled") === "doubled", kinds("doubled"));
test(
  "finds lost pictures",
  r.stutter.found[0]?.kind === "stutter" && r.stutter.found[0].text.includes("1.33, 2.07"),
  JSON.stringify(r.stutter.found),
);
test(
  "finds lost pictures in fast movement",
  r.rush.found[0]?.text?.includes("1.33, 1.57"),
  JSON.stringify(r.rush.found),
);
test("finds standstill", kinds("still") === "still", kinds("still"));
test("finds bars and the wrong pixel format", kinds("bars") === "pixel-format,bars", kinds("bars"));
test("notices a loop", r.loop.loops && !r.cuts.loops);
const w =
    strip.info &&
    spawnSync("ffmpeg", ["-v", "error", "-i", strip.picture, "-pix_fmt", "rgb24", "-f", "rawvideo", "-"], {
      maxBuffer: 1e8,
    }).stdout,
  wide = 4 * 402 + 6,
  shown = [0, 1, 2, 3].map((i) =>
    [0, 1, 2, 3, 4, 5, 6, 7].reduce(
      (n, bit) =>
        n + (w[(100 * wide + 6 + i * 402 + Math.round((bit + 0.5) * 49.5)) * 3] > 128 ? 1 << bit : 0),
      0,
    ),
  );
test(
  "--at shows exactly these pictures",
  strip.first === 3.967 && String(shown) === "119,120,121,122",
  `${strip.first} ${shown}`,
);
test("--from and --to", String(part.cuts) === "1.5", `${part.cuts} ${part.err}`);
test(
  "draws a sheet and prints text",
  existsSync(r.cuts.picture) && plain.out.includes("3 hard cuts") && plain.code === 0,
  plain.out + plain.err,
);
test(
  "explains mistakes",
  missing.code === 2 &&
    missing.err.includes("not a file") &&
    late.code === 2 &&
    late.err.includes("no picture at 99"),
  missing.err + late.err,
);
rmSync(folder, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
