// Makes sounds with known faults and clean ones that look suspicious, then listens to them.
import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = import.meta.dirname,
  script = join(here, "../skills/check-sound/scripts/check.mjs"),
  folder = mkdtempSync(join(tmpdir(), "sounds-")),
  rate = 44100;
const run = (...args) =>
  new Promise((done) =>
    execFile(process.execPath, [script, ...args], { encoding: "utf8", maxBuffer: 1e8 }, (error, out, err) =>
      done({ code: error?.code ?? 0, out, err }),
    ),
  );
let bad = 0;
const test = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${note}`}`);
};

function wav(name, seconds, ...sides) {
  const frames = Math.round(seconds * rate),
    b = Buffer.alloc(44 + frames * sides.length * 2);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(sides.length, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * sides.length * 2, 28);
  b.writeUInt16LE(sides.length * 2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(frames * sides.length * 2, 40);
  for (let i = 0; i < frames; i++)
    sides.forEach((f, c) =>
      b.writeInt16LE(
        Math.round(Math.max(-1, Math.min(1, f(i / rate, i))) * 32767),
        44 + (i * sides.length + c) * 2,
      ),
    );
  const file = join(folder, `${name}.wav`);
  writeFileSync(file, b);
  return file;
}
const sine = (hz, t) => Math.sin(2 * Math.PI * hz * t),
  fade = (t, s, f = 0.03) => Math.max(0, Math.min(1, t / f, (s - t) / f));
let seed = 1;
const noise = () => {
  seed = (seed * 16807) % 2147483647;
  return seed / 1073741823.5 - 1;
};
const hit = (t, at, hz = 180) =>
  t < at ? 0 : Math.exp(-(t - at) * 14) * sine(hz, t - at) * Math.min(1, (t - at) / 0.002);

const broken = {
  clicks: wav("clicks", 2, (t) => 0.4 * sine(220, t) * fade(t, 2) * (t > 0.7005 && t < 1.2 ? 0 : 1)),
  clipping: wav("clipping", 2, (t) => 1.8 * sine(300, t) * fade(t, 2)),
  dropouts: wav("dropouts", 2, (t) => (t > 1 && t < 1.02 ? 0 : 0.4 * sine(300.7, t) * fade(t, 2))),
  "abrupt-end": wav("abrupt", 1.0007, (t) => 0.4 * sine(300, t) * Math.min(1, t / 0.03)),
  offset: wav("offset", 2, (t) => (0.1 + 0.2 * sine(300, t)) * fade(t, 2)),
  "out-of-phase": wav(
    "phase",
    2,
    (t) => 0.3 * sine(300, t) * fade(t, 2),
    (t) => -0.3 * sine(300, t) * fade(t, 2),
  ),
  "one-side": wav(
    "side",
    2,
    (t) => 0.3 * sine(300, t) * fade(t, 2),
    () => 0,
  ),
  rumble: wav("rumble", 2, (t) => (0.5 * sine(30, t) + 0.05 * sine(500, t)) * fade(t, 2)),
  silent: wav("silent", 1, () => 0),
};
const clean = {
  "deep sine": wav("deep", 3, (t) => 0.7 * sine(70, t) * fade(t, 3)),
  "white noise": wav("noise", 3, (t) => 0.3 * noise() * fade(t, 3)),
  "drum hits": wav("drums", 4, (t) => 0.7 * [0.5, 1, 1.5, 2, 2.5, 3].reduce((a, s) => a + hit(t, s), 0)),
  "clock ticks": wav("ticks", 3, (t) => {
    const p = t % 0.5;
    return t > 2.6 ? 0 : 0.5 * noise() * Math.exp(-p * 400) * Math.min(1, p / 0.0005);
  }),
  "pauses with fades": wav("pauses", 3, (t) => {
    const p = t % 1;
    return p > 0.8 ? 0 : 0.4 * sine(500, t) * fade(p, 0.8, 0.01);
  }),
};
const half = 1 + 0.25 / 220,
  spliced = wav("spliced", 2, (t) => 0.4 * sine(220, t) * (t > half ? -1 : 1) * fade(t, 2));
// Sounds of old games jump all the time, and that is right.
const pulse = (hz, t, on = 0.5) => ((t * hz) % 1 < on ? 1 : -1),
  saw = (hz, t) => 2 * ((t * hz) % 1) - 1,
  games = {
    ...Object.fromEntries(
      [41, 55, 110, 220, 440, 700, 1500].flatMap((hz) => [
        [`square ${hz}`, wav(`square${hz}`, 1, (t) => 0.3 * pulse(hz, t) * fade(t, 1))],
        [`sawtooth ${hz}`, wav(`saw${hz}`, 1, (t) => 0.3 * saw(hz, t) * fade(t, 1))],
      ]),
    ),
    "narrow pulse": wav("pulse", 1, (t) => 0.3 * pulse(150, t, 0.2) * fade(t, 1)),
    "loud square": wav("loudsquare", 1, (t) => 0.7 * pulse(200, t) * fade(t, 1)),
    laser: wav("laser", 0.6, (t) => 0.3 * pulse(1, 80 * t + 150 * (1 - Math.exp(-t * 6))) * fade(t, 0.6)),
    tune: wav(
      "tune",
      1,
      (t) => 0.3 * pulse([262, 330, 392, 523][Math.floor(t * 4) % 4], t) * fade(t % 0.25, 0.25),
    ),
    "bass and tone": wav("bass", 1, (t) => (0.25 * saw(55, t) + 0.3 * sine(330, t)) * fade(t, 1)),
  },
  crackling = wav(
    "crackling",
    2,
    (t) => (0.1 * saw(110, t) + (t > 1.0011 && t < 1.2 ? 0.5 : 0)) * fade(t, 2),
  );
const seam = wav("seam", 1.00113, (t) => 0.4 * sine(300, t)),
  smooth = wav("smooth", 1, (t) => 0.4 * sine(300, t));
const loud = wav("loud", 5, (t) => 0.5 * sine(997, t) * fade(t, 5)),
  mixed = wav(
    "mixed",
    8,
    (t) => (0.2 * noise() + 0.3 * sine(110, t) * (t > 4 ? 1 : 0.1)) * fade(t, 8),
    (t) => (0.1 * noise() + 0.2 * sine(330, t)) * fade(t, 8),
  ),
  pattern = wav("pattern", 14, (t) => {
    const p = t % 2.5;
    return 0.6 * (hit(p, 0.1, 120) + hit(p, 0.8, 900) + hit(p, 1.5, 300));
  });
const page = join(here, "fixtures/sound-page");
writeFileSync(join(folder, "tone.wav"), readFileSync(clean["deep sine"]));
const mine = join(folder, "page");
mkdirSync(mine);
writeFileSync(join(mine, "index.html"), readFileSync(join(page, "index.html")));
writeFileSync(join(mine, "tone.wav"), readFileSync(clean["pauses with fades"]));

const [all, loops, target, versus, beep, stop, file, nothing, wrong] = await Promise.all([
  run(
    "--json",
    ...Object.values(broken),
    ...Object.values(clean),
    spliced,
    crackling,
    ...Object.values(games),
    loud,
    mixed,
    pattern,
  ),
  run("--json", "--loop", seam, smooth),
  run("--json", "--target", "-14", mixed),
  run("--json", "--against", loud, clean["white noise"]),
  run(mine, "--page", "--press", "#beep", "--seconds", "2", "--save", join(folder, "beep.wav"), "--json"),
  run(mine, "--page", "--press", "text=hard stop", "--seconds", "2", "--json"),
  run(mine, "--page", "--press", "#file", "--seconds", "3", "--json"),
  run(mine, "--page", "--press", "#nothing", "--seconds", "1", "--json"),
  run("nowhere.wav"),
]);
const results = JSON.parse(all.out),
  of = (path) => results.find((r) => r.name === path),
  kinds = (r) => r.found.map((f) => f.kind),
  first = (r) => JSON.parse(r.out)[0];

for (const [kind, path] of Object.entries(broken))
  test(`finds ${kind}`, kinds(of(path)).includes(kind), JSON.stringify(of(path).found));
// A piece is missing in the middle of the tone: a click, but nothing new begins there.
test(
  "a click is not a start",
  kinds(of(spliced)).includes("clicks") && !of(spliced).starts.some((t) => t > 0.9),
  JSON.stringify([of(spliced).found, of(spliced).starts]),
);
test(
  "says when the clicks are",
  of(broken.clicks)
    .found.find((f) => f.kind === "clicks")
    ?.times.some((t) => Math.abs(t - 0.7) < 0.01),
  JSON.stringify(of(broken.clicks).found),
);
for (const [name, path] of Object.entries(clean))
  test(`no false alarm: ${name}`, !of(path).found.length, JSON.stringify(of(path).found));
for (const [name, path] of Object.entries(games))
  test(
    `no false alarm: ${name}`,
    !of(path).found.some((f) => ["clicks", "clipping", "dropouts", "abrupt-end"].includes(f.kind)),
    JSON.stringify(of(path).found),
  );
test(
  "still finds a click over a sawtooth",
  kinds(of(crackling)).includes("clicks"),
  JSON.stringify(of(crackling).found),
);
test(
  "hears when things start",
  [0.5, 1, 1.5, 2, 2.5, 3].every((t) => of(clean["drum hits"]).starts.some((s) => Math.abs(s - t) < 0.03)) &&
    of(clean["drum hits"]).starts.length === 6,
  JSON.stringify(of(clean["drum hits"]).starts),
);
test("names the pitch", of(loud).strongest[0]?.startsWith("997 Hz (B5"), of(loud).strongest.join());
test(
  "tells noise from tones",
  of(clean["white noise"]).character === "noise" && of(loud).character === "tones",
);
test(
  "notices repetition",
  Math.abs((of(pattern).repeats ?? 0) - 2.5) < 0.06 &&
    !of(mixed).repeats &&
    !of(clean["white noise"]).repeats,
  `${of(pattern).repeats} ${of(mixed).repeats}`,
);
test(
  "draws pictures",
  results.filter((r) => !r.silent).every((r) => existsSync(r.picture)),
);
const [s1, s2] = JSON.parse(loops.out);
test("--loop finds a bad seam", kinds(s1).includes("loop-seam"), JSON.stringify(s1.found));
test("--loop accepts a good one", !s2.found.length, JSON.stringify(s2.found));
test("--target", kinds(first(target)).includes("off-target"));
test("--against", first(versus).comparison.join().includes("above 10 kHz"), first(versus).comparison?.join());
test(
  "hears Web Audio on a page",
  Math.abs(parseInt(first(beep).strongest?.[0]) - 660) < 6 && !first(beep).found.length,
  beep.out + beep.err,
);
test("saves the recording", existsSync(join(folder, "beep.wav")));
test("hears a hard stop on a page", kinds(first(stop)).includes("clicks"), stop.out + stop.err);
test(
  "hears <audio> on a page",
  Math.abs(parseInt(first(file).strongest?.[0]) - 500) < 6,
  file.out + file.err,
);
test("says when a page is silent", kinds(first(nothing)).join() === "silent", nothing.out + nothing.err);
test("explains a wrong path", wrong.code === 2 && wrong.err.includes("not a file"));
const ffmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;
for (const [name, path] of [
  ["sine", loud],
  ["stereo mix", mixed],
  ["drums", clean["drum hits"]],
]) {
  if (!ffmpeg) {
    console.log(`skip loudness of ${name}, ffmpeg is not installed`);
    continue;
  }
  const text = spawnSync(
      "ffmpeg",
      ["-hide_banner", "-nostats", "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"],
      { encoding: "utf8" },
    ).stderr,
    i = +text.match(/I:\s+(-?[\d.]+) LUFS\s+Threshold/)[1],
    p = +text.match(/Peak:\s+(-?[\d.]+)/)[1];
  test(
    `same loudness and peak as ffmpeg: ${name}`,
    Math.abs(i - of(path).loudness) <= 0.2 && Math.abs(p - of(path).peak) <= 0.3,
    `${i} ${p} against ${of(path).loudness} ${of(path).peak}`,
  );
}
rmSync(folder, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
