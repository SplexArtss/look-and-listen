#!/usr/bin/env node
// node check.mjs <url | file.html | folder> [--click] [--sizes phone,tablet,laptop,desktop,1905x945] [--out folder] [--json]
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { audit, scrollThrough, settle } from "./audit.mjs";
import { openBrowser } from "./browser.mjs";
import { ask, PrivateAddress } from "./links.mjs";
import { serve } from "./serve.mjs";

const SIZES = {
  phone: [390, 844, true],
  tablet: [820, 1180, true],
  laptop: [1366, 768],
  desktop: [1920, 945],
};
const HELP = `Usage: node check.mjs <url | file.html | folder> [options]
  --click          press every button, each on a fresh page (local pages only)
  --links          ask every linked address whether it still exists
  --sizes a,b      ${Object.keys(SIZES).join(", ")} or WIDTHxHEIGHT. Default: all four
  --out folder     where screenshots go. Default: a new folder in the temp directory
  --root folder    serve this folder, for pages that use files outside their own
  --json           print JSON instead of text`;

function options(args) {
  const o = { sizes: Object.keys(SIZES) };
  for (let i = 0; i < args.length; i++) {
    const a = args[i],
      value = () => {
        if (args[i + 1] === undefined) throw new Error(`${a} needs a value.`);
        return args[++i];
      };
    if (a === "--click") o.click = true;
    else if (a === "--links") o.links = true;
    else if (a === "--json") o.json = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a === "--sizes") o.sizes = value().split(",");
    else if (a === "--out") o.out = value();
    else if (a === "--root") o.root = value();
    else if (a.startsWith("-")) throw new Error(`Unknown option ${a}.\n${HELP}`);
    else if (o.page) throw new Error("Give one page at a time.");
    else o.page = a;
  }
  o.sizes = o.sizes.map((s) => {
    if (SIZES[s]) return { label: s, width: SIZES[s][0], height: SIZES[s][1], phone: !!SIZES[s][2] };
    const m = s.match(/^(\d{3,4})x(\d{3,4})$/);
    if (!m)
      throw new Error(`Unknown size "${s}". Use ${Object.keys(SIZES).join(", ")} or for example 1440x900.`);
    return { label: s, width: +m[1], height: +m[2], phone: +m[1] < 600 };
  });
  return o;
}

const isLocal = (url) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);

/** Collects everything that goes wrong while a page runs. */
function listen(page, url) {
  const errors = new Map(),
    add = (kind, text, level = "error") => {
      const key = kind + text;
      errors.set(key, errors.get(key) ?? { level, kind, where: "", text });
    },
    requests = new Map();
  page.on("Runtime.exceptionThrown", ({ exceptionDetails: d }) =>
    add(
      "script-error",
      `${(d.exception?.description ?? d.text).split("\n")[0]}${d.url ? ` (${basename(new URL(d.url, url).pathname) || "page"}:${d.lineNumber + 1})` : ""}`,
    ),
  );
  page.on("Runtime.consoleAPICalled", ({ type, args }) => {
    if (type === "error")
      add(
        "console-error",
        args
          .map((a) => a.value ?? a.description ?? "")
          .join(" ")
          .split("\n")[0]
          .slice(0, 200),
      );
  });
  page.on("Network.requestWillBeSent", ({ requestId, request }) => requests.set(requestId, request.url));
  page.on("Network.responseReceived", ({ response }) => {
    if (response.status >= 400 && !/\/favicon\.ico$/.test(response.url))
      add("failed-request", `${response.status} ${response.url}`);
  });
  page.on("Network.loadingFailed", ({ requestId, canceled, errorText }) => {
    if (!canceled && errorText !== "net::ERR_ABORTED")
      add("failed-request", `${errorText} ${requests.get(requestId) ?? ""}`);
  });
  page.on("Page.javascriptDialogOpening", ({ message }) => {
    page.dialog = message || "(empty)";
    page.call("Page.handleJavaScriptDialog", { accept: false }).catch(() => {});
  });
  return errors;
}

async function picture(page, file, clip) {
  const { data } = await page.call("Page.captureScreenshot", {
    format: "jpeg",
    quality: 82,
    ...(clip && { clip, captureBeyondViewport: true }),
  });
  writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}

/** Runs a check that needs the same page from beginning to end. Mixed results of two pages would be worthless. */
async function onOnePage(page, work) {
  let off;
  const moved = new Promise((_, fail) => {
    off = page.on("Page.frameNavigated", ({ frame }) => {
      if (!frame.parentId) fail(new Error(`The page moved on to ${frame.url} while it was being looked at.`));
    });
  });
  try {
    const done = work().catch(async (error) => {
      await page.wait(300); // the browser may still be about to say where the page went
      throw error;
    });
    return await Promise.race([done, moved]);
  } finally {
    off();
  }
}

async function checkSize(browser, url, size, out) {
  const page = await browser.newPage(size),
    errors = listen(page, url),
    pictures = [];
  try {
    if (!(await page.go(url)))
      errors.set("slow", {
        level: "warning",
        kind: "slow",
        where: "",
        text: "Not finished loading after 20 seconds.",
      });
    await page.run(async () => {
      await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 3000))]);
    });
    await page.run(settle);
    return await onOnePage(page, async () => {
      pictures.push(await picture(page, join(out, `${size.label}-first-screen.jpg`)));
      // Scroll through once, so that lazy pictures and reveals get their chance
      await page.run(scrollThrough);
      await page.run(() => scrollTo({ top: 0, behavior: "instant" }));
      await page.run(settle);
      const { found, measured } = await page.run(audit, size);
      if (size.label === "phone" || size.label === "desktop") {
        const part = size.height * 2,
          count = Math.min(5, Math.ceil(measured.height / part)),
          scale = size.phone ? 1 : 0.6;
        await page.wait(150);
        for (let i = 0; i < count; i++)
          pictures.push(
            await picture(page, join(out, `${size.label}-part-${i + 1}.jpg`), {
              x: 0,
              y: i * part,
              width: size.width,
              height: Math.min(part, measured.height - i * part),
              scale,
            }),
          );
        if (measured.height > part * 5)
          found.push({
            level: "hint",
            kind: "long-page",
            where: "",
            text: `Pictures cover the first ${part * 5}px of ${measured.height}px.`,
          });
      }
      return { size, found: [...errors.values(), ...found], measured, pictures };
    });
  } finally {
    await page.close();
  }
}

/** Walks through the page with the Tab key and looks at what changes. */
async function checkKeyboard(browser, url) {
  const page = await browser.newPage({ width: 1366, height: 768 });
  try {
    await page.go(url);
    await page.run(settle);
    const missing = [];
    let steps = 0;
    await onOnePage(page, async () => {
      await page.run(() => {
        const look = (el) =>
          [el, el.parentElement, ...el.children]
            .filter(Boolean)
            .map((e) => {
              const s = getComputedStyle(e);
              return [
                s.outlineStyle === "none" ? "" : s.outlineStyle + s.outlineWidth + s.outlineColor,
                s.boxShadow,
                s.borderColor,
                s.borderWidth,
                s.backgroundColor,
                s.color,
                s.textDecoration,
                s.transform,
                s.filter,
              ].join("|");
            })
            .join("\n");
        const before = new Map(
          [...document.querySelectorAll("a[href],button,input,select,textarea,summary,[tabindex]")].map(
            (el) => [el, look(el)],
          ),
        );
        window.__focus = { look, before, seen: new Set() };
      });
      for (; steps < 40; steps++) {
        for (const type of ["keyDown", "keyUp"])
          await page.call("Input.dispatchKeyEvent", {
            type,
            key: "Tab",
            code: "Tab",
            windowsVirtualKeyCode: 9,
          });
        await page.wait(40);
        const now = await page.run(async () => {
          const el = document.activeElement,
            f = window.__focus;
          if (!el || el === document.body || f.seen.has(el)) return null;
          f.seen.add(el);
          if (!f.before.has(el)) return {};
          if (f.look(el) !== f.before.get(el)) return {};
          await new Promise((r) => setTimeout(r, 260));
          if (f.look(el) !== f.before.get(el)) return {};
          return {
            missing: `${
              el.id
                ? `#${el.id}`
                : el.localName +
                  [...el.classList]
                    .slice(0, 2)
                    .map((c) => `.${c}`)
                    .join("")
            } "${(el.innerText || el.getAttribute("aria-label") || el.name || "").trim().slice(0, 30)}"`,
          };
        });
        if (!now) break;
        if (now.missing) missing.push(now.missing);
      }
    });
    const found = missing.length
      ? [
          {
            level: "warning",
            kind: "no-focus-style",
            where: missing[0],
            text: `Nothing changes when it gets keyboard focus.${missing.length > 1 ? ` Same for ${missing.length - 1} more: ${missing.slice(1, 4).join(", ")}` : ""}`,
          },
        ]
      : [];
    await page.call("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "reduce" }],
    });
    await page.go(url);
    await page.wait(400);
    const loops = await page.run(() =>
      document
        .getAnimations()
        .filter(
          (a) =>
            a.playState === "running" &&
            a.effect?.getTiming().iterations === Infinity &&
            a.effect.target?.checkVisibility(),
        )
        .map((a) =>
          a.effect.target.id
            ? `#${a.effect.target.id}`
            : a.effect.target.localName +
              [...a.effect.target.classList]
                .slice(0, 2)
                .map((c) => `.${c}`)
                .join(""),
        ),
    );
    if (loops.length)
      found.push({
        level: "warning",
        kind: "keeps-moving",
        where: loops[0],
        text: `Still animates endlessly although the visitor asked for reduced motion.${loops.length > 1 ? ` ${loops.length - 1} more.` : ""}`,
      });
    return { found, steps };
  } finally {
    await page.close();
  }
}

/** Presses every button once, each time on a fresh page. */
async function checkClicks(browser, url) {
  const size = { width: 1366, height: 768 },
    BUTTONS = 'button,[role="button"],[onclick],summary,input[type="submit"],input[type="button"]';
  // While buttons are pressed, only documents of the checked address are loaded, port included. Redirects, links, forms,
  // new windows and frames to anywhere else are not even requested, so a click cannot hit anything foreign.
  const { origin } = new URL(url),
    pages = new Map();
  await browser.guard(({ id, url: to, main }) => {
    if (!/^https?:/i.test(to) || new URL(to).origin === origin) return true;
    if (main) pages.get(id)?.(new URL(to).origin);
    return false;
  });
  const open = async () => {
    const page = await browser.newPage(size),
      errors = listen(page, url),
      gone = new Promise((done) => pages.set(page.id, (to) => done((page.left = to))));
    await Promise.race([page.go(url), gone]);
    if (!page.left) await page.run(settle);
    if (page.left)
      throw new Error(
        `--click stopped: the page leads to ${page.left}, and buttons are only pressed at the address you name.`,
      );
    return { page, errors };
  };
  const first = await open(),
    total = await first.page.run((q) => document.querySelectorAll(q).length, BUTTONS);
  await first.page.close();
  const found = [],
    queue = Array.from({ length: Math.min(total, 60) }, (_, i) => i);
  let pressed = 0,
    skipped = 0;
  const work = async () => {
    while (queue.length) {
      const index = queue.shift(),
        { page, errors } = await open();
      try {
        const state = () =>
          page.run(() => {
            const s =
              document.documentElement.outerHTML +
              [...document.querySelectorAll("input,select,textarea")].map((e) => e.value + e.checked) +
              location.href +
              scrollX +
              "," +
              scrollY;
            let h = 0;
            for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
            return h;
          });
        const spot = await page.run(
          (q, i) => {
            const el = document.querySelectorAll(q)[i];
            if (
              !el ||
              el.disabled ||
              !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
            )
              return null;
            el.scrollIntoView({ block: "center", behavior: "instant" });
            const r = el.getBoundingClientRect(),
              x = r.left + r.width / 2,
              y = r.top + r.height / 2,
              hit = document.elementFromPoint(x, y);
            if (!r.width || !hit || !(el.contains(hit) || hit.contains(el))) return null;
            window.__pressed = el;
            return {
              x,
              y,
              name: `${
                el.id
                  ? `#${el.id}`
                  : el.localName +
                    [...el.classList]
                      .slice(0, 2)
                      .map((c) => `.${c}`)
                      .join("")
              } "${(el.innerText || el.getAttribute("aria-label") || el.value || "").trim().replace(/\s+/g, " ").slice(0, 32)}"`,
            };
          },
          BUTTONS,
          index,
        );
        if (!spot) {
          skipped++;
          continue;
        }
        await page.call("Input.dispatchMouseEvent", { type: "mouseMoved", x: spot.x, y: spot.y });
        await page.wait(350); // hover effects first
        const a = await state();
        await page.wait(250);
        const b = await state(),
          restless = a !== b,
          known = new Set(errors.keys());
        let elsewhere = false;
        const offs = [
          page.on("Page.windowOpen", () => {
            elsewhere = true;
          }),
          page.on("Page.frameNavigated", () => {
            elsewhere = true;
          }),
          page.on("Page.downloadWillBegin", () => {
            elsewhere = true;
          }),
          page.on("Network.requestWillBeSent", () => {
            elsewhere = true;
          }),
        ];
        // The last look before the click: is it still the same page, and the same button under the mouse?
        const now = await page.run(
          (x, y) => {
            const hit = document.elementFromPoint(x, y),
              el = window.__pressed;
            return {
              at: location.href,
              frame: /^(iframe|frame|object|embed)$/.test(hit?.localName ?? ""),
              free: !!hit && !!el?.isConnected && (el.contains(hit) || hit.contains(el)),
            };
          },
          spot.x,
          spot.y,
        );
        const why =
          page.left || new URL(now.at).origin !== origin
            ? `the page was leaving for ${page.left ?? "another address"}`
            : now.frame
              ? "a frame with another document lies there"
              : !now.free && "it moved away or was covered when the mouse came";
        if (why) {
          skipped++;
          found.push({
            level: "hint",
            kind: "not-tested",
            where: spot.name,
            text: `Not pressed, because ${why}.`,
          });
          continue;
        }
        for (const type of ["mousePressed", "mouseReleased"])
          await page.call("Input.dispatchMouseEvent", {
            type,
            x: spot.x,
            y: spot.y,
            button: "left",
            clickCount: 1,
          });
        await page.wait(700);
        pressed++;
        offs.forEach((off) => off());
        const fresh = [...errors]
          .filter(([key]) => !known.has(key))
          .map(([, e]) => ({ ...e, where: spot.name, text: `After a click: ${e.text}` }));
        found.push(...fresh);
        if (restless || elsewhere || page.dialog || fresh.length) continue;
        const moved = await page.run(() => {
          const e = document.activeElement;
          return !!e && e !== document.body && e !== window.__pressed && !e.contains(window.__pressed);
        });
        if (!moved && (await state()) === b)
          found.push({
            level: "warning",
            kind: "dead-button",
            where: spot.name,
            text: "Nothing on the page changed after a click. Fine if it only plays sound or draws on a canvas.",
          });
      } catch (error) {
        found.push({
          level: "hint",
          kind: "not-tested",
          where: `button ${index + 1}`,
          text: error.message.split("\n")[0],
        });
      } finally {
        await page.close();
      }
    }
  };
  await Promise.all([work(), work(), work(), work()]);
  if (total > 60)
    found.push({
      level: "hint",
      kind: "not-tested",
      where: "",
      text: `${total - 60} more buttons were not pressed.`,
    });
  return { found, pressed, skipped };
}

/** Asks every linked address whether it exists. */
async function checkLinks(browser, url) {
  const page = await browser.newPage({ width: 1366, height: 768 });
  let links, from;
  try {
    await page.go(url);
    await page.run(settle);
    // The links and the address they come from belong together: a page of one's own may lead to a foreign one
    ({ links, from } = await page.run(() => {
      const all = new Map();
      for (const a of document.querySelectorAll("a[href]"))
        if (/^https?:$/.test(a.protocol)) {
          const to = a.href.split("#")[0];
          if (to !== location.href.split("#")[0])
            all.set(
              to,
              (a.innerText || a.getAttribute("aria-label") || "").trim().replace(/\s+/g, " ").slice(0, 32),
            );
        }
      return { links: [...all], from: location.href };
    }));
  } finally {
    await page.close();
  }
  const found = [],
    queue = links.slice(0, 80);
  let unsure = 0,
    refused = 0;
  const work = async () => {
    while (queue.length) {
      const [to, label] = queue.shift();
      try {
        const status = await ask(to, isLocal(url) && isLocal(from));
        if (status === 404 || status === 410)
          found.push({ level: "error", kind: "dead-link", where: `a "${label}"`, text: `${status} ${to}` });
        else if (status >= 400) unsure++;
      } catch (error) {
        if (error instanceof PrivateAddress) refused++;
        else if (error.code === "ENOTFOUND")
          found.push({
            level: "error",
            kind: "dead-link",
            where: `a "${label}"`,
            text: `This address does not exist: ${to}`,
          });
        else unsure++;
      }
    }
  };
  await Promise.all(Array.from({ length: 6 }, work));
  return { found, asked: Math.min(links.length, 80) - refused, unsure, refused };
}

/** The same problem in several sizes becomes one line. */
export function merge(results) {
  const all = new Map(),
    order = { error: 0, warning: 1, hint: 2 };
  for (const { label, found } of results)
    for (const f of found) {
      const key = [f.kind, f.where, /px|:/.test(f.text) && f.where ? "" : f.text].join("|"),
        old = all.get(key);
      old ? old.sizes.includes(label) || old.sizes.push(label) : all.set(key, { ...f, sizes: [label] });
    }
  return [...all.values()].sort((a, b) => order[a.level] - order[b.level]);
}

export async function check(o) {
  let server,
    url = o.page;
  if (!/^https?:\/\//i.test(url)) {
    const path = resolve(url);
    let info;
    try {
      info = statSync(path);
    } catch {
      throw new Error(`"${url}" is neither a web address nor an existing file or folder.`);
    }
    const folder = info.isDirectory() ? path : dirname(path),
      root = o.root ? resolve(o.root) : folder,
      inside = relative(root, path);
    if (inside.startsWith("..")) throw new Error(`${path} is not inside ${root}.`);
    server = await serve(root);
    url =
      server.url +
      inside.split(/[\\/]/).map(encodeURIComponent).join("/") +
      (info.isDirectory() && inside ? "/" : "");
  }
  if (o.click && !isLocal(url)) {
    throw new Error(
      "--click only works on local pages, because pressing every button on a live site could order, send or delete something.",
    );
  }
  const out = resolve(o.out ?? join(tmpdir(), `check-page-${Date.now()}`));
  mkdirSync(out, { recursive: true });
  const browser = await openBrowser();
  try {
    const [links, sizes, keyboard] = await Promise.all([
      o.links ? checkLinks(browser, url) : null,
      Promise.all(o.sizes.map((s) => checkSize(browser, url, s, out))),
      checkKeyboard(browser, url),
    ]);
    const clicks = o.click ? await checkClicks(browser, url) : null;
    const found = merge([
      ...sizes.map((s) => ({ label: s.size.label, found: s.found })),
      { label: "keyboard and motion", found: keyboard.found },
      ...(links ? [{ label: "links", found: links.found }] : []),
      ...(clicks ? [{ label: "clicks", found: clicks.found }] : []),
    ]);
    return {
      page: o.page,
      found,
      sizes: sizes.map((s) => ({ ...s.size, ...s.measured })),
      tabStops: keyboard.steps,
      links: links && { asked: links.asked, unsure: links.unsure, refused: links.refused },
      clicks: clicks && { pressed: clicks.pressed, skipped: clicks.skipped },
      pictures: sizes.flatMap((s) => s.pictures),
    };
  } finally {
    await browser.close();
    server?.close();
  }
}

function print(r, asked) {
  const count = (level) => r.found.filter((f) => f.level === level).length,
    lines = [`${r.page}: ${count("error")} errors, ${count("warning")} warnings, ${count("hint")} hints`, ""];
  for (const f of r.found)
    lines.push(
      `${f.level.toUpperCase().padEnd(7)} ${f.kind}${f.where ? `  ${f.where}` : ""}`,
      `        ${f.text}  [${f.sizes.length === asked && r.sizes.every((s) => f.sizes.includes(s.label)) ? "all sizes" : f.sizes.join(", ")}]`,
    );
  lines.push(
    "",
    "Checked",
    ...r.sizes.map(
      (s) =>
        `  ${s.label} ${s.width}x${s.height}: ${s.texts} texts, ${s.targets} things to click${s.unmeasuredContrast ? `, contrast not measured for ${s.unmeasuredContrast} texts on pictures or gradients` : ""}`,
    ),
    `  keyboard: ${r.tabStops} stops with the Tab key`,
    r.clicks
      ? `  clicks: ${r.clicks.pressed} buttons pressed, ${r.clicks.skipped} skipped (hidden, covered or leaving the page)`
      : "  clicks: not tested (use --click on a local page)",
    r.links
      ? `  links: ${r.links.asked} addresses asked${r.links.unsure ? `, ${r.links.unsure} gave no clear answer (often a login or a block for programs)` : ""}${r.links.refused ? `, ${r.links.refused} not asked because they lead into a private network` : ""}`
      : "  links: not tested (use --links)",
    "",
    "Pictures, please look at them",
    ...r.pictures.map((p) => `  ${p}`),
  );
  return lines.join("\n");
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try {
    const o = options(process.argv.slice(2));
    if (o.help || !o.page) {
      console.log(HELP);
      process.exit(o.help ? 0 : 2);
    }
    const result = await check(o);
    console.log(o.json ? JSON.stringify(result, null, 2) : print(result, o.sizes.length));
    process.exitCode = result.found.some((f) => f.level === "error") ? 1 : 0;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
