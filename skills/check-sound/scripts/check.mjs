#!/usr/bin/env node
// node check.mjs <sound or video file ...> [--loop] [--target -14] [--against other.wav]
// node check.mjs <url | file.html | folder> --page [--press "#play"] [--seconds 10] [--save recording.wav]
import { closeSync, mkdirSync, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { analyse, draw } from "./analyse.mjs";
import { openBrowser } from "./browser.mjs";
import { collect, heardAll, plantEar, sinceStart, startRecording } from "./record.mjs";
import { serve } from "./serve.mjs";

const HELP = `Usage
  node check.mjs <file ...>                    one or more sound or video files
  node check.mjs <url | html | folder> --page  records what a page plays
Options
  --loop             the sound is meant to repeat, check the seam
  --target -14       wanted loudness in LUFS (video and music platforms about -14, podcasts -16, TV -23)
  --against file     compare with a sound that is right
  --press selector   for --page: click this first, for example "#play" or "text=Start". Repeat it for several clicks
  --seconds 10       for --page: how long to listen, after the last press
  --root folder      for --page: serve this folder
  --save file.wav    for --page: keep the recording
  --out folder       where pictures go. Default: a new folder in the temp directory
  --json             print JSON instead of text`;

function options(args) {
  const o = { files: [], press: [], seconds: 10 },
    flags = ["loop", "page", "json", "help"],
    values = ["target", "against", "press", "seconds", "root", "save", "out"];
  for (let i = 0; i < args.length; i++) {
    const a = args[i],
      name = a.replace(/^--/, "");
    if (!a.startsWith("--")) o.files.push(a);
    else if (flags.includes(name)) o[name] = true;
    else if (values.includes(name)) {
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value.`);
      if (name === "press") o.press.push(v);
      else o[name] = ["target", "seconds"].includes(name) ? Number(v) : v;
    } else throw new Error(`Unknown option ${a}.\n${HELP}`);
  }
  if (o.target !== undefined && !(o.target < 0 && o.target > -70))
    throw new Error("--target is a loudness in LUFS, for example -14.");
  if (!(o.seconds > 0 && o.seconds <= 300)) throw new Error("--seconds has to be between 1 and 300.");
  return o;
}

/** The rate the file was made with. Decoding at another one would blur clicks and clipping. */
function rateOf(file) {
  const head = Buffer.alloc(65536),
    f = openSync(file, "r"),
    size = readSync(f, head, 0, head.length, 0);
  closeSync(f);
  let rate = 0;
  if (head.toString("latin1", 0, 4) === "RIFF") {
    for (let at = 12; at + 16 < size; at += 8 + head.readUInt32LE(at + 4) + (head.readUInt32LE(at + 4) & 1))
      if (head.toString("latin1", at, at + 4) === "fmt ") {
        rate = head.readUInt32LE(at + 12);
        break;
      }
  } else if (head.toString("latin1", 0, 4) === "fLaC")
    rate = (head[18] << 12) | (head[19] << 4) | (head[20] >> 4);
  else if (extname(file).toLowerCase() === ".mp3") {
    const from =
      head.toString("latin1", 0, 3) === "ID3"
        ? 10 + ((head[6] << 21) | (head[7] << 14) | (head[8] << 7) | head[9])
        : 0;
    for (let i = from; i + 3 < size; i++)
      if (head[i] === 0xff && (head[i + 1] & 0xe0) === 0xe0 && ((head[i + 2] >> 2) & 3) !== 3) {
        rate =
          [44100, 48000, 32000][(head[i + 2] >> 2) & 3] / ({ 3: 1, 2: 2, 0: 4 }[(head[i + 1] >> 3) & 3] ?? 1);
        break;
      }
  }
  return rate >= 8000 && rate <= 96000 ? rate : 48000;
}

async function decode(page, url, rate) {
  return page.run(
    async (url, rate) => {
      const bytes = await (await fetch(url)).arrayBuffer();
      let sound;
      try {
        sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(bytes);
      } catch {
        return "The browser cannot read this file, or there is no sound in it. Convert it first: ffmpeg -i input -vn output.wav";
      }
      window.__sound = {
        rate: sound.sampleRate,
        channels: Array.from({ length: sound.numberOfChannels }, (_, c) => sound.getChannelData(c)),
      };
      return null;
    },
    url,
    rate,
  );
}

async function measure(page, title, o, picture) {
  const result = await page.run(analyse, { loop: !!o.loop, target: o.target ?? null });
  if (!result.silent) {
    writeFileSync(picture, Buffer.from(await page.run(draw, title), "base64"));
    result.picture = picture;
  }
  return result;
}

/** Copies the recording out of the page in pieces and writes a 16 bit WAV. */
async function save(page, file) {
  const { rate, frames, count } = await page.run(() => ({
      rate: window.__sound.rate,
      frames: window.__sound.channels[0].length,
      count: window.__sound.channels.length,
    })),
    parts = [],
    size = 200000;
  for (let at = 0; at < frames; at += size)
    parts.push(
      Buffer.from(
        await page.run(
          (at, size) => {
            const c = window.__sound.channels,
              n = Math.min(size, c[0].length - at),
              out = new Int16Array(n * c.length);
            for (let i = 0; i < n; i++)
              for (let k = 0; k < c.length; k++)
                out[i * c.length + k] = Math.max(-1, Math.min(1, c[k][at + i])) * 32767;
            const bytes = new Uint8Array(out.buffer);
            let text = "";
            for (let i = 0; i < bytes.length; i += 8192)
              text += String.fromCharCode(...bytes.subarray(i, i + 8192));
            return btoa(text);
          },
          at,
          size,
        ),
        "base64",
      ),
    );
  const data = Buffer.concat(parts),
    head = Buffer.alloc(44);
  head.write("RIFF");
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(count, 22);
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * count * 2, 28);
  head.writeUInt16LE(count * 2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  mkdirSync(dirname(resolve(file)), { recursive: true });
  writeFileSync(file, Buffer.concat([head, data]));
}

async function press(page, selector) {
  const spot = await page.run(async (selector) => {
    const wanted = selector.startsWith("text=") ? selector.slice(5).toLowerCase() : null,
      byText = () => {
        const text = (e) =>
          (e.innerText || e.value || e.getAttribute("aria-label") || "").trim().toLowerCase();
        return [...document.querySelectorAll("button,a,summary,label,input,select,[role],[onclick]")]
          .filter((e) => e.checkVisibility() && text(e).includes(wanted))
          .sort((a, b) => text(a).length - text(b).length)[0];
      },
      find = () => (wanted === null ? document.querySelector(selector) : byText()); // the shortest text that fits, so the button and not the group around it
    let el;
    for (let i = 0; i < 30 && !(el = find()); i++) await new Promise((done) => setTimeout(done, 100));
    if (!el) return null;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    const r = el.getBoundingClientRect(),
      x = r.left + r.width / 2,
      y = r.top + r.height / 2,
      hit = document.elementFromPoint(x, y);
    return { x, y, free: !!hit && (el.contains(hit) || hit.contains(el)) };
  }, selector);
  if (!spot) throw new Error(`Nothing on the page matches "${selector}".`);
  if (!spot.free) throw new Error(`"${selector}" is covered by something else and cannot be clicked.`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
    await page.call("Input.dispatchMouseEvent", {
      type,
      x: spot.x,
      y: spot.y,
      ...(type !== "mouseMoved" && { button: "left", clickCount: 1 }),
    });
}

async function checkPage(browser, o, out) {
  let url = o.files[0],
    server;
  if (!/^https?:\/\//i.test(url)) {
    const path = resolve(url),
      folder = statSync(path).isDirectory(),
      root = o.root ? resolve(o.root) : folder ? path : dirname(path),
      inside = relative(root, path);
    if (inside.startsWith("..")) throw new Error(`${path} is not inside ${root}.`);
    server = await serve(root);
    url =
      server.url + inside.split(/[\\/]/).map(encodeURIComponent).join("/") + (folder && inside ? "/" : "");
  }
  const page = await browser.newPage({ width: 1366, height: 768 }),
    errors = [];
  page.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
    errors.push((d.exception?.description ?? d.text).split("\n")[0]),
  );
  try {
    await page.call("Page.setBypassCSP", { enabled: true });
    await page.call("Page.addScriptToEvaluateOnNewDocument", { source: `(${plantEar})()` });
    await page.go(url);
    await page.wait(800);
    await page.run(startRecording);
    for (const [i, selector] of o.press.entries()) {
      if (i) await page.wait(400);
      await press(page, selector);
    }
    // The seconds count from the last press, however long it took to get there
    const length = o.seconds + (o.press.length ? await page.run(sinceStart) : 0);
    await page.wait((o.seconds + 1.4) * 1000); // the ear hears everything one second late
    for (let i = 0; i < 20 && !(await page.run(heardAll, length)); i++) await page.wait(200);
    const { contexts, heard, problems } = await page.run(collect, length);
    const result = await measure(
      page,
      `${o.files[0]}${o.press.length ? `, after ${o.press.join(", ")}` : ""}`,
      { ...o, loop: true },
      join(out, "page.png"),
    );
    result.found = result.found.filter((f) => !f.kind.startsWith("loop-")); // a recording is cut anywhere
    for (const text of problems)
      result.found.push({ level: "hint", kind: "not-recorded", text, times: [], count: 0 });
    for (const text of new Set(errors))
      result.found.push({ level: "error", kind: "script-error", text, times: [], count: 0 });
    if (result.silent)
      result.found[0].text = contexts
        ? "The page set up sound, but nothing was heard."
        : `The page played nothing.${o.press.length ? "" : " Most pages wait for a click, use --press."}`;
    if (o.save && !result.silent) {
      await save(page, o.save);
      result.saved = resolve(o.save);
    }
    return { name: o.files[0], ...result };
  } finally {
    await page.close();
    server?.close();
  }
}

async function checkFile(browser, file, o, out, index) {
  const path = resolve(file);
  try {
    if (!statSync(path).isFile()) throw 0;
  } catch {
    throw new Error(
      `"${file}" is not a file.${/^https?:|\.html?$/i.test(file) ? " For a page, add --page." : ""}`,
    );
  }
  const server = await serve(dirname(path)),
    page = await browser.newPage({ width: 800, height: 600 });
  try {
    await page.go(`${server.url}%00`).catch(() => {});
    const problem = await decode(page, `${server.url}${encodeURIComponent(basename(path))}`, rateOf(path));
    if (problem)
      return {
        name: file,
        found: [{ level: "error", kind: "unreadable", text: problem, times: [], count: 0 }],
      };
    return {
      name: file,
      ...(await measure(
        page,
        basename(path),
        o,
        join(out, `${index}-${basename(path).replace(/[^\w.-]+/g, "_")}.png`),
      )),
    };
  } finally {
    await page.close();
    server.close();
  }
}

function compare(a, b) {
  if (a.silent || b.silent || !a.share || !b.share) return [];
  const lines = [
    `loudness ${a.loudness} against ${b.loudness} LUFS, length ${a.seconds} against ${b.seconds} s`,
    `brightness (centre) ${a.centre} against ${b.centre} Hz, character: ${a.character} against ${b.character}`,
  ];
  const bands = a.share
    .map((s, i) => ({ name: s.name, d: 10 * Math.log10((s.percent + 0.05) / (b.share[i].percent + 0.05)) }))
    .filter((s) => Math.abs(s.d) >= 3)
    .map((s) => `${s.name}: ${Math.abs(s.d).toFixed(0)} dB ${s.d > 0 ? "more" : "less"}`);
  return [
    ...lines,
    bands.length
      ? `at the same loudness it has ${bands.join(", ")}`
      : "the balance of low and high is about the same",
  ];
}

function print(r) {
  const times = (f) =>
    f.times.length
      ? `\n        at ${f.times.map((t) => `${t} s`).join(", ")}${f.count > f.times.length ? ` and ${f.count - f.times.length} more` : ""}`
      : "";
  const lines = [
    `${r.name}: ${["error", "warning", "hint"].map((l) => `${r.found.filter((f) => f.level === l).length} ${l}s`).join(", ")}`,
    ...r.found.map((f) => `${f.level.toUpperCase().padEnd(7)} ${f.kind}\n        ${f.text}${times(f)}`),
  ];
  if (r.loudness !== undefined)
    lines.push(
      "",
      `  length     ${r.seconds} s, ${r.rate} Hz, ${r.stereo}`,
      `  loudness   ${r.loudness} LUFS overall, ${r.loudest} at the loudest moment, peak ${r.peak} dB`,
      `  silence    ${r.silenceBefore} s before, ${r.silenceAfter} s after`,
      `  character  ${r.character}, centre ${r.centre} Hz, strongest ${r.strongest.join(", ") || "nothing stands out"}`,
      `  balance    ${r.share.map((s) => `${s.name} ${s.percent}%`).join(", ")}`,
      `  starts     ${r.starts.length ? `${r.starts.slice(0, 24).join(", ")}${r.starts.length > 24 ? ` and ${r.starts.length - 24} more` : ""} s` : "none, it is one steady sound"}`,
    );
  if (r.repeats) lines.push(`  repeats    every ${r.repeats} s`);
  if (r.comparison?.length) lines.push(`  compared   ${r.comparison.join("\n             ")}`);
  if (r.picture) lines.push(`  picture    ${r.picture}`);
  if (r.saved) lines.push(`  recording  ${r.saved}`);
  return lines.join("\n");
}

try {
  const o = options(process.argv.slice(2));
  if (o.help || !o.files.length) {
    console.log(HELP);
    process.exit(o.help ? 0 : 2);
  }
  const out = resolve(o.out ?? join(tmpdir(), `check-sound-${Date.now()}`));
  mkdirSync(out, { recursive: true });
  const browser = await openBrowser();
  let results;
  try {
    if (o.page) results = [await checkPage(browser, o, out)];
    else {
      results = [];
      const queue = [...o.files.entries()];
      await Promise.all(
        [0, 1, 2].map(async () => {
          while (queue.length) {
            const [i, file] = queue.shift();
            results[i] = await checkFile(browser, file, o, out, i + 1);
          }
        }),
      );
    }
    if (o.against) {
      const right = await checkFile(browser, o.against, { ...o, target: undefined }, out, 0);
      for (const r of results) r.comparison = compare(r, right);
    }
  } finally {
    await browser.close();
  }
  console.log(
    o.json
      ? JSON.stringify(results, null, 2)
      : `${results.map(print).join("\n\n")}\n\nLook at the pictures. No measurement can say whether it sounds good, somebody has to listen.`,
  );
  process.exitCode = results.some((r) => r.found.some((f) => f.level === "error")) ? 1 : 0;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
