#!/usr/bin/env node
// node watch.mjs <video> [--from 2 --to 5] [--pictures 24] [--at 3.2 --frames 12] [--out folder] [--json]
import { spawn } from "node:child_process";
import { mkdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const HELP = `Usage
  node watch.mjs <video>              cuts, tempo, damage and a sheet with pictures
  node watch.mjs <video> --at 3.2     every single picture around this moment
Options
  --from 2 --to 5    only this part
  --pictures 24      how many pictures on the sheet
  --frames 12        for --at: how many pictures in a row
  --out folder       where the sheet goes. Default: a new folder in the temp directory
  --json             print JSON instead of text`;

function options(args) {
  const o = { pictures: 24, frames: 12, from: 0 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i],
      name = a.replace(/^--/, "");
    if (!a.startsWith("--")) {
      if (o.file) throw new Error("Give one video at a time.");
      o.file = a;
    } else if (name === "json" || name === "help") o[name] = true;
    else if (["from", "to", "at", "pictures", "frames", "out"].includes(name)) {
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value.`);
      o[name] = name === "out" ? v : Number(v);
      if (name !== "out" && !(o[name] >= 0)) throw new Error(`${a} has to be a number.`);
    } else throw new Error(`Unknown option ${a}.\n${HELP}`);
  }
  o.pictures = Math.max(1, Math.min(60, Math.round(o.pictures)));
  o.frames = Math.max(2, Math.min(40, Math.round(o.frames)));
  return o;
}

/** Runs a program and hands over what it prints, piece by piece. */
const run = (name, args, take, input) =>
  new Promise((done, fail) => {
    const p = spawn(name, args, { stdio: [input ? "pipe" : "ignore", "pipe", "pipe"] });
    let text = "";
    p.stdout.on("data", take);
    p.stderr.on("data", (d) => {
      text += d;
    });
    p.on("error", (e) =>
      fail(
        e.code === "ENOENT"
          ? new Error(`This needs ${name}. Get it from https://ffmpeg.org and try again.`)
          : e,
      ),
    );
    p.on("close", (code) =>
      code ? fail(new Error(`${name} failed: ${text.trim().split("\n").slice(-2).join(" ")}`)) : done(),
    );
    if (input) {
      p.stdin.on("error", () => {});
      p.stdin.end(input);
    }
  });

async function facts(file) {
  let text = "";
  await run("ffprobe", ["-v", "error", "-show_streams", "-show_format", "-of", "json", file], (d) => {
    text += d;
  });
  const { streams, format } = JSON.parse(text),
    v = streams.find((s) => s.codec_type === "video" && !s.disposition?.attached_pic),
    a = streams.find((s) => s.codec_type === "audio");
  if (!v) throw new Error("There are no pictures in this file.");
  const rate = (r) => {
      const [x, y] = (r ?? "0/1").split("/").map(Number);
      return y ? x / y : 0;
    },
    turn = Math.abs(v.side_data_list?.find((s) => s.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
  const [sx, sy] = (v.sample_aspect_ratio ?? "1:1").split(":").map(Number),
    wide = Math.round(v.width * (sx && sy ? sx / sy : 1)),
    seconds = +(v.duration ?? format.duration ?? 0),
    fps = rate(v.avg_frame_rate) || rate(v.r_frame_rate) || 25;
  return {
    width: turn ? v.height : wide,
    height: turn ? wide : v.height,
    fps: +fps.toFixed(3),
    seconds,
    codec: v.codec_name,
    pixels: v.pix_fmt,
    bits: +(format.bit_rate ?? 0),
    start: +(v.start_time ?? 0) - +(format.start_time ?? 0),
    sound: a ? { codec: a.codec_name, seconds: +(a.duration ?? format.duration ?? 0) } : null,
  };
}

/** Reads the video as small raw pictures, one after the other. */
async function read(file, { width, height, first = 0, info, limit }, take) {
  const size = width * height * 3,
    box = Buffer.alloc(size);
  let filled = 0,
    count = 0;
  await run(
    "ffmpeg",
    [
      "-v",
      "error",
      ...(first ? ["-ss", String(Math.max(0, info.start + (first - 0.5) / info.fps))] : []),
      "-i",
      file,
      ...(limit ? ["-frames:v", String(limit)] : []),
      "-map",
      "0:v:0",
      "-fps_mode",
      "passthrough",
      "-vf",
      `scale=${width}:${height}:flags=area,setsar=1`,
      "-pix_fmt",
      "rgb24",
      "-f",
      "rawvideo",
      "-",
    ],
    (d) => {
      for (let at = 0; at < d.length;) {
        const n = Math.min(size - filled, d.length - at);
        d.copy(box, filled, at, at + n);
        filled += n;
        at += n;
        if (filled === size) {
          take(box, count++);
          filled = 0;
        }
      }
    },
  );
  return count;
}

/** Digits of 5 by 7 dots, enough to write times. */
const DIGITS = {
  0: "01110100011000110001100011000101110",
  1: "00100011000010000100001000010001110",
  2: "01110100010000100010001000100011111",
  3: "11111000100010000010000011000101110",
  4: "00010001100101010010111110001000010",
  5: "11111100001111000001000011000101110",
  6: "00110010001000011110100011000101110",
  7: "11111000010001000100010000100001000",
  8: "01110100011000101110100011000101110",
  9: "01110100011000101111000010001001100",
  ".": "00000000000000000000000000110001100",
  s: "00000000000111010000011100000111110",
};

/** A picture to paint on, without any library. */
function canvas(width, height, colour = [30, 30, 30]) {
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < data.length; i++) data[i] = colour[i % 3];
  const box = (x, y, w, h, c) => {
    for (let j = Math.max(0, Math.round(y)); j < Math.min(height, y + h); j++)
      for (let i = Math.max(0, Math.round(x)); i < Math.min(width, x + w); i++) {
        const o = (j * width + i) * 3;
        data[o] = c[0];
        data[o + 1] = c[1];
        data[o + 2] = c[2];
      }
  };
  return {
    data,
    width,
    height,
    box,
    text(words, x, y, c = [255, 255, 255], size = 2) {
      for (const letter of words) {
        const dots = DIGITS[letter];
        if (dots)
          for (let i = 0; i < 35; i++)
            if (dots[i] === "1") box(x + (i % 5) * size, y + Math.floor(i / 5) * size, size, size, c);
        x += 6 * size;
      }
      return x;
    },
    picture(p, x, y, w, h) {
      for (let j = 0; j < h; j++) p.copy(data, ((y + j) * width + x) * 3, j * w * 3, (j + 1) * w * 3);
    },
  };
}
const save = (c, file) =>
  run(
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
      `${c.width}x${c.height}`,
      "-i",
      "-",
      "-frames:v",
      "1",
      ...(file.endsWith(".jpg") ? ["-q:v", "3"] : []),
      file,
    ],
    () => {},
    c.data,
  );

/** Walks through all pictures once and remembers only a few numbers of each. */
async function measure(file, info, start, limit) {
  const width = 96,
    height = Math.max(24, Math.min(172, 2 * Math.round((48 * info.height) / info.width))),
    cells = width * height,
    moved = [],
    light = [],
    bright = [],
    history = [],
    shots = [],
    dark = Array.from({ length: height }, () => 0),
    side = Array.from({ length: width }, () => 0);
  const linear = Array.from({ length: 256 }, (_, v) =>
      v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    ),
    extreme = new Float32Array(cells),
    direction = new Int8Array(cells),
    turns = [],
    recent = [];
  let flashing = 0,
    flashAt = null,
    first = null,
    before = null;
  const count = await read(file, { width, height, first: start, info, limit }, (p, f) => {
    let sum = 0,
      diff = 0,
      best = 0;
    const now = Buffer.from(p);
    for (let i = 0; i < p.length; i++) {
      sum += p[i];
      if (p[i] > best) best = p[i];
      if (before) diff += Math.abs(p[i] - before[i]);
    }
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 3,
          m = Math.max(p[o], p[o + 1], p[o + 2]);
        if (m > dark[y]) dark[y] = m;
        if (m > side[x]) side[x] = m;
      }
    let up = 0,
      down = 0;
    for (let c = 0; c < cells; c++) {
      // more than three flashes a second can trigger seizures, WCAG 2.3.1
      const l = 0.2126 * linear[p[c * 3]] + 0.7152 * linear[p[c * 3 + 1]] + 0.0722 * linear[p[c * 3 + 2]],
        step = l - extreme[c];
      if (!f) {
        extreme[c] = l;
        continue;
      }
      if (Math.abs(step) >= 0.1 && Math.min(l, extreme[c]) < 0.8 && Math.sign(step) !== direction[c]) {
        direction[c] = Math.sign(step);
        extreme[c] = l;
        if (step > 0) up++;
        else down++;
      } else if (Math.sign(step) === direction[c]) extreme[c] = l;
    }
    recent.push([up / cells, down / cells]);
    if (recent.length > 3) recent.shift(); // many places have to change together, a turning object is no flash
    const together = [0, 1].map((k) => recent.reduce((a, r) => a + r[k], 0)),
      way = together[0] >= together[1] ? 1 : -1,
      area = Math.max(...together);
    if (area >= 0.1 && Math.min(...together) < area / 3 && way !== turns.at(-1)?.way)
      turns.push({ f, way, area });
    while (turns.length && turns[0].f <= f - info.fps) turns.shift();
    if (turns.length > 6) {
      flashing = Math.max(flashing, Math.min(...turns.map((s) => s.area)));
      flashAt ??= turns[0].f;
    }
    moved.push(before ? diff / p.length : 0);
    light.push(sum / p.length);
    bright.push(best);
    history.push(now);
    if (history.length > 7) history.shift();
    first ??= now;
    // A flash of one to four pictures looks like two cuts, but the picture before comes back.
    if (history.length >= 3)
      for (let k = 2; k < history.length; k++) {
        const old = history[history.length - 1 - k];
        let d = 0;
        for (let i = 0; i < now.length; i += 3) d += Math.abs(now[i] - old[i]);
        shots.push([f - k, f, d / (now.length / 3)]);
      }
    before = now;
  });
  let ends = 0;
  if (first && before) for (let i = 0; i < first.length; i++) ends += Math.abs(first[i] - before[i]);
  return {
    count,
    width,
    height,
    moved,
    light,
    bright,
    back: shots,
    dark,
    side,
    flashing,
    flashAt,
    ends: ends / (cells * 3),
  };
}

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : 0;
};

function judge(info, m, from) {
  const { moved, light, bright, count } = m,
    fps = info.fps,
    time = (f) => +(from + f / fps).toFixed(2),
    found = [],
    add = (level, kind, text) => found.push({ level, kind, text }),
    cuts = [],
    flashes = [],
    jumps = new Set();
  const same = new Map();
  for (const [a, b, d] of m.back) if (d < 6 && !(same.get(a) < b)) same.set(a, b);
  for (let f = 1; f < count; f++) {
    const around = [];
    for (let k = f - 6; k <= f + 6; k++) if (k > 0 && k < count && k !== f) around.push(moved[k]);
    const usual = median(around),
      top = Math.max(0, [...around].sort((a, b) => b - a)[1] ?? 0);
    const sides = [
      [-6, -1],
      [1, 6],
    ].map(([a, b]) => median(moved.slice(Math.max(1, f + a), Math.max(1, f + b + 1))));
    if (
      moved[f] < 9 ||
      moved[f] < usual * 3.5 ||
      moved[f] < Math.max(...sides) * 2.2 ||
      (moved[f] < top * 1.6 && usual > 2)
    )
      continue;
    const back = same.get(f - 1);
    if (back && back - f <= 5 && Math.max(...moved.slice(f + 1, back + 1)) > moved[f] * 0.4) {
      flashes.push(time(f));
      for (let k = f; k <= back; k++) jumps.add(k);
      f = back;
      continue;
    }
    if (cuts.length && f - cuts.at(-1) < 3) continue;
    cuts.push(f);
    jumps.add(f);
  }
  const runs = (ok, least) => {
    const list = [];
    for (let f = 0, start = null; f <= count; f++) {
      if (f < count && ok(f)) start ??= f;
      else if (start !== null) {
        if ((f - start) / fps >= least) list.push([start, f - 1]);
        start = null;
      }
    }
    return list;
  };
  const black = runs((f) => bright[f] < 26, 2 / fps),
    still = runs((f) => f > 0 && moved[f] < 0.06, 0.8).filter(
      ([a, b]) => !black.some(([c, d]) => a <= d && b >= c),
    );
  if (black.length && black[0][0] === 0)
    add(
      "warning",
      "black-start",
      `The first ${((black[0][1] + 1) / fps).toFixed(2)} s are black. That is also the preview picture on most platforms.`,
    );
  for (const [a, b] of black)
    if (a > 0)
      add(
        b === count - 1 ? "hint" : "warning",
        b === count - 1 ? "black-end" : "black",
        `Black from ${time(a)} to ${time(b)} s.`,
      );
  for (const [a, b] of still) add("hint", "still", `Nothing moves from ${time(a - 1)} to ${time(b)} s.`);
  // Pictures that are missing or doubled: no movement for one picture while everything around it moves at full speed. Something that turns around slows down first.
  const zero = (f) => moved[f] < Math.max(0.02, 0.01 * Math.min(moved[f - 1] ?? 0, moved[f + 1] ?? 0)),
    busy = (f) => moved[f] > 0.35,
    stutter = [],
    lost = [];
  let inside = 0,
    pairs = 0;
  for (let f = 2; f < count - 2; f++)
    if (zero(f) && busy(f - 1) && busy(f + 1)) {
      stutter.push(f);
      if (zero(f - 2) || zero(f + 2)) pairs++;
      const usual = median(
        [f - 5, f - 4, f - 3, f - 2, f + 2, f + 3, f + 4, f + 5]
          .filter((k) => k > 0 && k < count)
          .map((k) => moved[k]),
      );
      if (
        usual > 0.35 &&
        [2, 3].every((k) => busy(f - k) && busy(f + k)) &&
        (Math.max(moved[f - 1], moved[f + 1]) > usual * 1.35 ||
          Math.min(moved[f - 1], moved[f + 1]) > usual * 0.7) &&
        bright[f] >= 26 &&
        ![f - 1, f, f + 1].some((k) => jumps.has(k))
      )
        lost.push(time(f));
    }
  for (let f = 1; f < count; f++) if (busy(f) || (zero(f) && (busy(f - 1) || busy(f + 1)))) inside++;
  if (stutter.length > 6 && pairs > stutter.length * 0.7 && stutter.length > inside * 0.35)
    add(
      "warning",
      "doubled",
      `Every picture comes twice. It is really about ${Math.round(fps / 2)} pictures a second in a file with ${Math.round(fps)}.`,
    );
  else if (lost.length)
    add(
      "warning",
      "stutter",
      `${lost.length} picture${lost.length > 1 ? "s stand" : " stands"} still in the middle of a movement: ${lost.slice(0, 10).join(", ")}${lost.length > 10 ? " …" : ""} s. Pictures were lost when it was recorded.`,
    );
  if (flashes.length)
    add(
      "hint",
      "flash",
      `Another picture flashes up for a moment at ${flashes.slice(0, 10).join(", ")} s. Fine as an effect, otherwise a mistake in the edit.`,
    );
  if (m.flashing > 0.1)
    add(
      "error",
      "flicker",
      `More than three flashes a second on at least ${Math.min(100, Math.round(m.flashing * 100))}% of the picture, from ${time(m.flashAt)} s. This can trigger seizures.`,
    );
  for (let i = 0; i < cuts.length; i++) {
    const end = cuts[i + 1] ?? count;
    if ((end - cuts[i]) / fps < 0.17 && end - cuts[i] < 5 && i < cuts.length - 1)
      add("hint", "short-shot", `The shot at ${time(cuts[i])} s lasts only ${end - cuts[i]} pictures.`);
  }
  const bars = (list) => {
      let a = 0,
        b = 0;
      while (a < list.length / 2 && list[a] < 12) a++;
      while (b < list.length / 2 && list[list.length - 1 - b] < 12) b++;
      return [a / list.length, b / list.length];
    },
    [t, b] = bars(m.dark),
    [l, r] = bars(m.side);
  if (Math.max(...light) > 12) {
    if (Math.min(t, b) > 0.03 && Math.abs(t - b) < 0.03)
      add("hint", "bars", `Black bars above and below, ${Math.round(t * 100)}% of the height each.`);
    if (Math.min(l, r) > 0.03 && Math.abs(l - r) < 0.03)
      add("hint", "bars", `Black bars left and right, ${Math.round(l * 100)}% of the width each.`);
  }
  if (info.sound && Math.abs(info.sound.seconds - info.seconds) > 0.25)
    add(
      "warning",
      "sound-length",
      `The sound lasts ${info.sound.seconds.toFixed(2)} s, the pictures ${info.seconds.toFixed(2)} s.`,
    );
  if (!/^yuvj?420p$/.test(info.pixels) && info.codec === "h264")
    add(
      "warning",
      "pixel-format",
      `${info.pixels} does not play in Safari, QuickTime and on many phones. Export with -pix_fmt yuv420p.`,
    );
  if (info.width % 2 || info.height % 2)
    add("hint", "odd-size", `${info.width}x${info.height} is an odd size, some players refuse it.`);
  const lengths = [0, ...cuts, count].slice(1).map((c, i) => (c - [0, ...cuts][i]) / fps),
    order = { error: 0, warning: 1, hint: 2 };
  found.sort((a, b) => order[a.level] - order[b.level]);
  return {
    cuts: cuts.map(time),
    cutFrames: cuts,
    shots: {
      count: lengths.length,
      average: +(lengths.reduce((a, b) => a + b, 0) / lengths.length).toFixed(2),
      shortest: +Math.min(...lengths).toFixed(2),
      longest: +Math.max(...lengths).toFixed(2),
    },
    loops: count > 10 && m.ends < Math.max(2.5, median(moved) * 1.5),
    found,
  };
}

/** Movement as bars, so that rhythm and easing can be seen: one bar for each slice of time. */
function drawMovement(c, m, cuts, x, y, w, h) {
  const n = m.count,
    slices = Math.min(n, Math.floor(w / 3)),
    size = w / slices,
    value = [];
  for (let i = 0; i < slices; i++) {
    const a = Math.floor((i * n) / slices),
      b = Math.max(a + 1, Math.floor(((i + 1) * n) / slices));
    let best = 0;
    for (let f = a; f < b; f++) if (!cuts.includes(f)) best = Math.max(best, m.moved[f]);
    value.push(best);
  }
  const top = Math.max(1, ...value);
  c.box(x, y, w, h, [18, 18, 18]);
  value.forEach((v, i) => {
    const t = Math.max(1, Math.sqrt(v / top) * (h - 4));
    c.box(x + i * size, y + h - t, Math.max(1, size - 1), t, [92, 200, 255]);
  });
  for (const f of cuts) c.box(x + (f / n) * w - 1, y, 2, h, [255, 90, 80]);
}

async function sheet(file, info, m, cuts, o, start, limit, out) {
  // The first picture after every cut is the most telling one, the rest is spread evenly.
  const fps = info.fps,
    want = Math.min(o.pictures, m.count),
    chosen = new Set();
  let starts = [0, ...cuts].map((f) => Math.min(m.count - 1, f + Math.min(2, Math.round(fps * 0.06))));
  if (starts.length > want)
    starts = Array.from({ length: want }, (_, i) => starts[Math.floor((i * starts.length) / want)]);
  starts.forEach((f) => chosen.add(f));
  chosen.add(m.count - 1);
  while (chosen.size < want) {
    const list = [...chosen].sort((a, b) => a - b);
    let gap = 0,
      at = null;
    for (let i = 0; i < list.length; i++) {
      const next = list[i + 1] ?? list[i];
      if (next - list[i] > gap) {
        gap = next - list[i];
        at = list[i] + Math.round(gap / 2);
      }
    }
    if (gap < 2 || at === null) break;
    chosen.add(at);
  }
  const list = [...chosen].sort((a, b) => a - b),
    tall = info.height > info.width,
    columns = Math.min(list.length, tall ? 8 : 6),
    w = tall ? 196 : 264,
    h = Math.round((w * info.height) / info.width),
    rows = Math.ceil(list.length / columns),
    chart = 84,
    c = canvas(columns * (w + 6) + 6, rows * (h + 28) + chart + 36);
  let i = 0;
  await read(file, { width: w, height: h, first: start, info, limit }, (p, f) => {
    if (f !== list[i]) return;
    const x = 6 + (i % columns) * (w + 6),
      y = 6 + Math.floor(i / columns) * (h + 28),
      cut = cuts.some((k) => f - k >= 0 && f - k <= 2);
    c.picture(p, x, y, w, h);
    c.text(`${(o.from + f / fps).toFixed(2)}s`, x + 2, y + h + 5, cut ? [255, 120, 110] : [255, 255, 255]);
    i++;
  });
  const y = rows * (h + 28) + 6,
    long = c.width - 12;
  drawMovement(c, m, cuts, 6, y, long, chart);
  const length = m.count / fps,
    step = [0.5, 1, 2, 5, 10, 20, 30, 60, 120, 300, 600].find((s) => length / s <= 16) ?? 1200;
  for (let t = Math.ceil(o.from / step) * step; t < o.from + length; t += step) {
    const x = 6 + ((t - o.from) / length) * long;
    c.box(x, y + chart, 1, 5, [160, 160, 160]);
    c.text(String(+t.toFixed(1)), Math.min(x, c.width - 40), y + chart + 8, [190, 190, 190]);
  }
  await save(c, out);
  return list.length;
}

async function strip(file, info, o, out) {
  const fps = info.fps,
    start = Math.max(0, Math.round(o.at * fps) - Math.floor(o.frames / 3)),
    tall = info.height > info.width,
    columns = tall ? 6 : 4,
    w = tall ? 264 : 396,
    h = Math.round((w * info.height) / info.width),
    rows = Math.ceil(o.frames / columns),
    c = canvas(columns * (w + 6) + 6, rows * (h + 28) + 6),
    moved = [];
  let before = null,
    shown = 0;
  await read(file, { width: w, height: h, first: start, info, limit: o.frames }, (p, i) => {
    if (i >= o.frames) return;
    const x = 6 + (i % columns) * (w + 6),
      y = 6 + Math.floor(i / columns) * (h + 28);
    c.picture(p, x, y, w, h);
    c.text(`${((start + i) / fps).toFixed(3)}s`, x + 2, y + h + 5);
    let d = 0;
    if (before) for (let k = 0; k < p.length; k++) d += Math.abs(p[k] - before[k]);
    moved.push(+(d / p.length).toFixed(2));
    before = Buffer.from(p);
    shown++;
  });
  if (!shown)
    throw new Error(`The video has no picture at ${o.at} s, it is ${info.seconds.toFixed(2)} s long.`);
  await save(c, out);
  return { first: +(start / fps).toFixed(3), shown, moved };
}

async function main() {
  const o = options(process.argv.slice(2));
  if (o.help || !o.file) {
    console.log(HELP);
    return o.help ? 0 : 2;
  }
  const file = resolve(o.file);
  try {
    if (!statSync(file).isFile()) throw 0;
  } catch {
    throw new Error(`"${o.file}" is not a file.`);
  }
  const info = await facts(file),
    folder = resolve(o.out ?? join(tmpdir(), `watch-video-${Date.now()}`)),
    name = basename(file).replace(/[^\w.-]+/g, "_");
  mkdirSync(folder, { recursive: true });
  const head = [
    `${o.file}`,
    `  ${info.width}x${info.height}, ${+info.fps.toFixed(2)} pictures a second, ${info.seconds.toFixed(2)} s, ${info.codec} ${info.pixels}, ${(info.bits / 1e6).toFixed(1)} Mbit/s, ${info.sound ? `sound ${info.sound.codec}` : "no sound"}`,
  ];
  if (o.at !== undefined) {
    const picture = join(folder, `${name}-at-${o.at}.jpg`),
      s = await strip(file, info, o, picture);
    if (o.json) console.log(JSON.stringify({ info, ...s, picture }, null, 2));
    else
      console.log(
        [
          ...head,
          `  ${s.shown} pictures in a row from ${s.first} s`,
          `  movement from picture to picture: ${s.moved.slice(1).join(", ")}`,
          "",
          "Look at this picture",
          `  ${picture}`,
        ].join("\n"),
      );
    return 0;
  }
  if (o.from >= info.seconds)
    throw new Error(`--from ${o.from} is behind the end, the video is ${info.seconds.toFixed(2)} s long.`);
  if (o.to !== undefined && o.to <= o.from) throw new Error("--to has to be later than --from.");
  const start = Math.round(o.from * info.fps),
    limit = o.to === undefined ? undefined : Math.max(1, Math.round(o.to * info.fps) - start);
  o.from = start / info.fps;
  const m = await measure(file, info, start, limit);
  if (!m.count) throw new Error("No pictures could be read.");
  const r = judge(info, m, o.from),
    picture = join(folder, `${name}-sheet.jpg`),
    shown = await sheet(file, info, m, r.cutFrames, o, start, limit, picture);
  delete r.cutFrames;
  if (o.json) {
    console.log(JSON.stringify({ info, ...r, picture }, null, 2));
    return r.found.some((f) => f.level === "error") ? 1 : 0;
  }
  const s = r.shots;
  console.log(
    [
      ...head,
      r.cuts.length
        ? `  ${r.cuts.length} hard cut${r.cuts.length > 1 ? "s" : ""} or sudden change${r.cuts.length > 1 ? "s" : ""} at ${r.cuts.slice(0, 60).join(", ")}${r.cuts.length > 60 ? " …" : ""} s`
        : "  no hard cuts",
      ...(r.cuts.length
        ? [`  ${s.count} shots, ${s.average} s on average, from ${s.shortest} to ${s.longest} s`]
        : []),
      ...(r.loops ? ["  the last picture is like the first, it can run as a loop"] : []),
      ...r.found.map((f) => `${f.level.toUpperCase().padEnd(7)} ${f.kind}  ${f.text}`),
      "",
      `Look at this sheet, ${shown} pictures. Red times come right after a cut. Below: how much moves, red lines are cuts`,
      `  ${picture}`,
    ].join("\n"),
  );
  return r.found.some((f) => f.level === "error") ? 1 : 0;
}
main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(error.message);
    process.exitCode = 2;
  },
);
