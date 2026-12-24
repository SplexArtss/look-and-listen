#!/usr/bin/env node
// node film.mjs <url | file.html | folder> --seconds 8 [--size 1920x1080] [--fps 30] [--do "1.5 click #play"] [--out film.mp4]
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { openBrowser } from "./browser.mjs";
import { stopTheClock } from "./clock.mjs";
import { serve } from "./serve.mjs";

const HELP = `Usage: node film.mjs <url | file.html | folder> [options]
  --seconds 8            length of the film
  --from 0               skip the first seconds of the page
  --size 1920x1080       size of the window. Reels: 1080x1920
  --scale 1              pixels per CSS pixel. --size 390x844 --scale 3 films the phone layout in 1170x2532
  --fps 30
  --do "TIME ACTION"     something a visitor does. Repeat the option for more:
                           "1.5 click #play"       also "click text=Start"
                           "2 hover .card"
                           "3 scroll 900 1.5"      to 900px in 1.5 seconds, also "3 scroll #prices 1.5"
                           "5 type #name Anna"
                           "6 key Escape"
  --pointer              show a mouse pointer that moves to clicks and hovers
  --sound file           put this sound under the film
  --root folder          serve this folder, for pages that use files outside their own
  --out film.mp4         also .webm or .gif. A sheet with pictures from the film is saved next to it
  --draft                a third of the pictures, for a first look
  --tabs 3               how many tabs work at the same time`;

function options(args) {
  const o = { seconds: 8, from: 0, size: "1920x1080", scale: 1, fps: 30, do: [], out: "film.mp4", tabs: 3 };
  for (let i = 0; i < args.length; i++) {
    const a = args[i],
      name = a.replace(/^--/, "");
    if (!a.startsWith("--")) {
      if (o.page) throw new Error("Give one page at a time.");
      o.page = a;
    } else if (["pointer", "draft", "help"].includes(name)) o[name] = true;
    else if (
      ["seconds", "from", "size", "scale", "fps", "do", "sound", "root", "out", "tabs"].includes(name)
    ) {
      const v = args[++i];
      if (v === undefined) throw new Error(`${a} needs a value.`);
      if (name === "do") o.do.push(v);
      else if (["seconds", "from", "scale", "fps", "tabs"].includes(name)) {
        o[name] = Number(v);
        if (!(o[name] >= 0) || (name !== "from" && !o[name])) throw new Error(`${a} has to be a number.`);
      } else o[name] = v;
    } else throw new Error(`Unknown option ${a}.\n${HELP}`);
  }
  const m = o.size.match(/^(\d{2,4})x(\d{2,4})$/);
  if (!m) throw new Error("--size looks like 1920x1080.");
  o.width = +m[1];
  o.height = +m[2];
  if ((o.width * o.scale) % 2 || (o.height * o.scale) % 2)
    throw new Error(
      `The film would be ${o.width * o.scale}x${o.height * o.scale}. Both have to be even whole numbers.`,
    );
  if (o.seconds > 600) throw new Error("More than ten minutes is too long for this way of filming.");
  if (!/\.(mp4|webm|gif)$/i.test(o.out)) throw new Error("--out has to end in .mp4, .webm or .gif.");
  if (o.draft) o.fps = Math.max(5, Math.round(o.fps / 3));
  o.tabs = Math.min(6, Math.max(1, Math.round(o.tabs)));
  o.actions = o.do
    .map((text) => {
      const [, time, kind, rest] =
        text.match(/^\s*([\d.]+)\s+(click|hover|scroll|type|key)\s+(.+?)\s*$/) ?? [];
      if (!kind) throw new Error(`Cannot read --do "${text}". It looks like "1.5 click #play".`);
      if (kind === "scroll") {
        const [, to, over] = rest.match(/^(.+?)(?:\s+([\d.]+))?$/);
        return { time: +time, kind, to, over: +(over ?? 1) };
      }
      if (kind === "type") {
        const [, target, words] = rest.match(/^(\S+)\s+(.+)$/) ?? [];
        if (!words) throw new Error(`--do "${text}" needs a field and a text.`);
        return { time: +time, kind, target, words };
      }
      return { time: +time, kind, target: rest };
    })
    .sort((a, b) => a.time - b.time);
  return o;
}

const ease = (p) => (p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2);

/** Opens the page and plays it picture by picture. Takes photos only between first and last. */
async function filmPart(browser, url, o, { first, last, photo, date, step }) {
  const page = await browser.newPage({ width: o.width, height: o.height }),
    errors = new Set();
  let open = 0,
    quiet = Date.now();
  const { scale, fps, actions } = o;
  if (scale !== 1)
    await page.call("Emulation.setDeviceMetricsOverride", {
      width: o.width,
      height: o.height,
      deviceScaleFactor: scale,
      mobile: false,
    });
  page.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
    errors.add((d.exception?.description ?? d.text).split("\n")[0]),
  );
  page.on("Network.requestWillBeSent", () => {
    open++;
    quiet = Date.now();
  });
  for (const e of ["Network.loadingFinished", "Network.loadingFailed"])
    page.on(e, () => {
      open--;
      quiet = Date.now();
    });
  try {
    await page.call("Page.addScriptToEvaluateOnNewDocument", { source: `(${stopTheClock})(${date}, 7)` });
    await page.go(url);
    await page.run(() => Promise.race([document.fonts.ready, window.__camera.wait(5000)]));
    // The clock of the page stands still while something loads, before the film and in the middle of it.
    let endless = 0,
      restless = false;
    const loaded = async (limit, calm) => {
      for (const began = Date.now(); Date.now() - began < limit; await page.wait(30))
        if (
          open <= endless &&
          Date.now() - quiet > calm &&
          (restless || !(await page.run(() => window.__camera.busy())))
        )
          return;
      endless = Math.max(0, open);
      restless = await page.run(() => window.__camera.busy());
    };
    await loaded(20000, 300);
    for (let i = 0; i < 3; i++) {
      await page.run(() => window.__camera.to(0));
      await loaded(8000, 120);
    }
    await page.run(() => window.__camera.start());
    const find = async (target) => {
      const spot = await page.run((target) => {
        const words = target.startsWith("text=") ? target.slice(5).toLowerCase() : null,
          find = () => {
            const text = (e) =>
              (e.innerText || e.value || e.getAttribute("aria-label") || "").trim().toLowerCase();
            return [...document.querySelectorAll("button,a,summary,label,input,select,[role],[onclick]")]
              .filter((e) => e.checkVisibility() && text(e).includes(words))
              .sort((a, b) => text(a).length - text(b).length)[0];
          },
          el = words === null ? document.querySelector(target) : find(); // the shortest text that fits, so the button and not the group around it
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
          page: r.top + scrollY,
          inside: r.top + r.height / 2 > 0 && r.top + r.height / 2 < innerHeight,
        };
      }, target);
      if (!spot) throw new Error(`Nothing on the page matches "${target}".`);
      return spot;
    };
    const mouse = (type, x, y, extra) => page.call("Input.dispatchMouseEvent", { type, x, y, ...extra });
    let pointer = { x: o.width * 0.62, y: o.height * 0.78 },
      travel = null,
      scroll = null,
      next = 0,
      release = null;
    const pressed = { button: "left", clickCount: 1 };
    for (let f = 0; f <= last; f++) {
      const time = f / fps;
      if (o.pointer && next < actions.length && !travel) {
        const a = actions[next];
        if ((a.kind === "click" || a.kind === "hover") && a.time - time <= 0.7) {
          const spot = await find(a.target);
          travel = { from: { ...pointer }, start: time, end: Math.max(a.time, time + 0.01), spot };
        }
      }
      if (travel) {
        const p = ease(Math.min(1, (time - travel.start) / (travel.end - travel.start)));
        pointer = {
          x: travel.from.x + (travel.spot.x - travel.from.x) * p,
          y: travel.from.y + (travel.spot.y - travel.from.y) * p,
        };
        await mouse("mouseMoved", pointer.x, pointer.y);
      }
      if (release && time >= release.time) {
        await mouse("mouseReleased", release.x, release.y, pressed);
        release = null;
      }
      for (; next < actions.length && actions[next].time <= time + 1e-6; next++) {
        const a = actions[next];
        if (a.kind === "click" || a.kind === "hover") {
          const spot = await find(a.target);
          if (!spot.inside)
            throw new Error(`"${a.target}" is outside of the picture at ${a.time} s. Scroll there first.`);
          pointer = { x: spot.x, y: spot.y };
          travel = null;
          await mouse("mouseMoved", spot.x, spot.y);
          if (a.kind === "click") {
            await mouse("mousePressed", spot.x, spot.y, pressed);
            release = { ...pointer, time: time + 0.09 };
          }
        } else if (a.kind === "scroll") {
          const y = /^\d+$/.test(a.to) ? +a.to : (await find(a.to)).page;
          scroll = {
            from: await page.run(() => scrollY),
            to: y,
            start: a.time,
            over: Math.max(0.01, a.over),
          };
        } else if (a.kind === "type") {
          await page.run((q) => document.querySelector(q)?.focus(), a.target);
          a.typed = 0;
        } else
          await page
            .call("Input.dispatchKeyEvent", { type: "keyDown", key: a.target, code: a.target })
            .then(() =>
              page.call("Input.dispatchKeyEvent", { type: "keyUp", key: a.target, code: a.target }),
            );
      }
      for (const a of actions)
        if (a.kind === "type" && a.typed !== undefined) {
          const due = Math.min(a.words.length, Math.floor((time - a.time) / 0.07) + 1);
          if (due > a.typed) {
            await page.call("Input.insertText", { text: a.words.slice(a.typed, due) });
            a.typed = due;
          }
        }
      if (scroll) {
        const p = Math.min(1, (time - scroll.start) / scroll.over);
        await page.run(
          (y) => scrollTo({ top: y, behavior: "instant" }),
          scroll.from + (scroll.to - scroll.from) * ease(p),
        );
        if (p >= 1) scroll = null;
      }
      const show = () =>
        page.run(
          async (ms, p) => {
            if (p) window.__camera.pointer(p.x, p.y, p.down);
            return window.__camera.to(ms);
          },
          time * 1000,
          o.pointer ? { ...pointer, down: !!release } : null,
        );
      if (((await show()) && !restless) || open > endless) {
        await loaded(5000, 60);
        await show();
      }
      if (f >= first) {
        const { data } = await page.call("Page.captureScreenshot", {
          format: "jpeg",
          quality: 95,
          optimizeForSpeed: true,
        });
        photo(f, Buffer.from(data, "base64"));
        step();
      }
    }
    return [
      ...[...errors].map((e) => `ERROR   script-error  ${e}`),
      ...(await page.run(() => window.__camera.missing())).map(
        (m) => `WARNING no-picture  ${m} shows nothing at the end of the film`,
      ),
    ];
  } finally {
    await page.close();
  }
}

/** How different are two pictures, 0 to 255. */
const difference = (page, a, b) =>
  page.run(
    async (a, b) => {
      const read = async (s) => {
        const i = new Image();
        i.src = `data:image/jpeg;base64,${s}`;
        await i.decode();
        const c = document.createElement("canvas");
        c.width = 240;
        c.height = Math.round((240 * i.height) / i.width);
        const g = c.getContext("2d");
        g.drawImage(i, 0, 0, c.width, c.height);
        return g.getImageData(0, 0, c.width, c.height).data;
      };
      const [p, q] = [await read(a), await read(b)];
      let sum = 0;
      for (let i = 0; i < p.length; i++) sum += Math.abs(p[i] - q[i]);
      return sum / (p.length * 0.75);
    },
    a.toString("base64"),
    b.toString("base64"),
  );

/** Twelve moments of the film on one picture. */
async function drawSheet(browser, pictures, file) {
  const page = await browser.newPage({ width: 800, height: 600 });
  try {
    writeFileSync(
      file,
      Buffer.from(
        await page.run(async (list) => {
          const images = await Promise.all(
              list.map(async ({ data }) => {
                const i = new Image();
                i.src = `data:image/jpeg;base64,${data}`;
                await i.decode();
                return i;
              }),
            ),
            tall = images[0].height > images[0].width,
            columns = tall ? 6 : 4,
            w = tall ? 250 : 400,
            h = Math.round((w * images[0].height) / images[0].width),
            c = document.createElement("canvas"),
            g = c.getContext("2d");
          c.width = columns * (w + 8) + 8;
          c.height = Math.ceil(images.length / columns) * (h + 30) + 8;
          g.fillStyle = "#222";
          g.fillRect(0, 0, c.width, c.height);
          g.font = "16px sans-serif";
          images.forEach((image, i) => {
            const x = 8 + (i % columns) * (w + 8),
              y = 8 + Math.floor(i / columns) * (h + 30);
            g.drawImage(image, x, y, w, h);
            g.fillStyle = "#fff";
            g.fillText(`${list[i].time.toFixed(2)} s`, x + 2, y + h + 18);
          });
          return c.toDataURL("image/jpeg", 0.88).split(",")[1];
        }, pictures),
        "base64",
      ),
    );
  } finally {
    await page.close();
  }
}

function encode(o, folder, out) {
  // The browser's JPEGs use the BT.601 matrix and the full range, video wants BT.709 and the limited one. Without this, colours shift.
  const colours =
      "scale=in_color_matrix=bt601:in_range=full:out_color_matrix=bt709:out_range=tv,format=yuv420p",
    tags = ["-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv"],
    kind = out.split(".").pop().toLowerCase();
  const args = [
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-framerate",
    String(o.fps),
    "-i",
    join(folder, "%06d.jpg"),
    ...(o.sound && kind !== "gif"
      ? ["-i", resolve(o.sound), "-map", "0:v", "-map", "1:a", "-af", "apad", "-t", String(o.seconds)]
      : []),
  ];
  if (kind === "gif")
    args.push(
      "-vf",
      "split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4",
    );
  else if (kind === "webm")
    args.push(
      "-vf",
      colours,
      ...tags,
      "-c:v",
      "libvpx-vp9",
      "-crf",
      "24",
      "-b:v",
      "0",
      "-row-mt",
      "1",
      ...(o.sound ? ["-c:a", "libopus"] : []),
    );
  else
    args.push(
      "-vf",
      colours,
      ...tags,
      "-c:v",
      "libx264",
      "-crf",
      "16",
      "-preset",
      "medium",
      "-movflags",
      "+faststart",
      ...(o.sound ? ["-c:a", "aac", "-b:a", "256k"] : []),
    );
  return new Promise((done, fail) => {
    const p = spawn("ffmpeg", [...args, out], { stdio: ["ignore", "ignore", "pipe"] });
    let text = "";
    p.stderr.on("data", (d) => {
      text += d;
    });
    p.on("error", fail);
    p.on("close", (code) =>
      code ? fail(new Error(`ffmpeg failed: ${text.trim().split("\n").slice(-3).join(" ")}`)) : done(),
    );
  });
}

async function main() {
  const o = options(process.argv.slice(2));
  if (o.help || !o.page) {
    console.log(HELP);
    return o.help ? 0 : 2;
  }
  if (spawnSync("ffmpeg", ["-version"]).status !== 0)
    throw new Error("This needs ffmpeg to write the film. Get it from https://ffmpeg.org and try again.");
  if (o.sound) statSync(o.sound);
  let url = o.page,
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
  const out = resolve(o.out),
    folder = mkdtempSync(join(tmpdir(), "film-")),
    began = Date.now(),
    date = Date.now(),
    skip = Math.round(o.from * o.fps),
    count = Math.max(1, Math.round(o.seconds * o.fps)),
    name = (i) => join(folder, `${String(i).padStart(6, "0")}.jpg`);
  mkdirSync(dirname(out), { recursive: true });
  const browser = await openBrowser();
  let shown = 0,
    taken = 0;
  const step = () => {
    const p = Math.floor((++taken / count) * 10);
    if (p > shown) {
      shown = p;
      if (process.stderr.isTTY) process.stderr.write(`\r${Math.min(100, p * 10)}%`);
    }
  };
  try {
    // Several tabs play the same film and photograph one part each. Neighbours share one picture, to prove that they agree.
    let tabs = Math.min(o.tabs, Math.ceil(count / 30)),
      errors = [],
      note = "";
    const shoot = async (tabs) => {
      const size = Math.ceil(count / tabs),
        shared = [],
        lists = await Promise.all(
          Array.from({ length: tabs }, (_, k) => {
            const first = k * size,
              last = Math.min(count - 1, first + size);
            return first >= count
              ? []
              : filmPart(
                  browser,
                  url,
                  { ...o, actions: o.actions.map((a) => ({ ...a })) },
                  {
                    first: first + skip,
                    last: last + skip,
                    date,
                    step,
                    photo: (f, data) => {
                      const i = f - skip;
                      if (i === first + size) shared.push([i, data]);
                      else writeFileSync(name(i), data);
                    },
                  },
                );
          }),
        );
      return { shared, errors: lists.flat() };
    };
    let result = await shoot(tabs);
    const judge = await browser.newPage({ width: 100, height: 100 });
    let worst = 0;
    for (const [i, data] of result.shared)
      worst = Math.max(worst, await difference(judge, data, readFileSync(name(i))));
    await judge.close();
    if (worst > 1.5) {
      note = "This page does not play the same way twice, so it was filmed in one go.";
      taken = shown = 0;
      result = await shoot(1);
      tabs = 1;
    }
    errors = [...new Set(result.errors)];
    await encode(o, folder, out);
    const moments = Array.from({ length: Math.min(12, count) }, (_, i) =>
        Math.round((i * (count - 1)) / Math.max(1, Math.min(12, count) - 1)),
      ),
      sheet = out.replace(/\.\w+$/, "-sheet.jpg");
    await drawSheet(
      browser,
      moments.map((i) => ({ time: i / o.fps, data: readFileSync(name(i)).toString("base64") })),
      sheet,
    );
    const still = [];
    let start = 0,
      before = readFileSync(name(0));
    for (let i = 1; i <= count; i++) {
      const now = i < count ? readFileSync(name(i)) : null;
      if (now && now.equals(before)) continue;
      if ((i - 1 - start) / o.fps >= 1) still.push([start / o.fps, (i - 1) / o.fps]);
      start = i;
      before = now;
    }
    const seconds = count / o.fps;
    console.log(
      [
        `${out}`,
        `  ${o.width * o.scale}x${o.height * o.scale}, ${o.fps} pictures a second, ${seconds.toFixed(2)} s, ${(statSync(out).size / 1e6).toFixed(1)} MB, filmed in ${Math.round((Date.now() - began) / 1000)} s`,
        ...(note ? [`  ${note}`] : []),
        ...errors,
        ...still.map(([a, b]) => `HINT    nothing moves from ${a.toFixed(2)} to ${b.toFixed(2)} s`),
        "",
        "Look at this sheet before you call it done",
        `  ${sheet}`,
      ].join("\n"),
    );
    return errors.some((e) => e.startsWith("ERROR")) ? 1 : 0;
  } finally {
    await browser.close();
    server?.close();
    rmSync(folder, { recursive: true, force: true });
  }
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
