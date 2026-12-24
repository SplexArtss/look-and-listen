// These functions run inside the page. They must not use anything from outside themselves.

/** Waits until an intro is over and nothing moves any more. Returns what still covers the page, if anything. */
export async function settle() {
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    began = performance.now();
  const curtain = () => {
    const tops = [
      [0.5, 0.5],
      [0.15, 0.2],
      [0.85, 0.2],
      [0.15, 0.8],
      [0.85, 0.8],
    ].map(([x, y]) => {
      for (
        let e = document.elementFromPoint(innerWidth * x, innerHeight * y);
        e && e !== document.body;
        e = e.parentElement
      ) {
        const r = e.getBoundingClientRect();
        if (
          /fixed|absolute/.test(getComputedStyle(e).position) &&
          r.width >= innerWidth * 0.95 &&
          r.height >= innerHeight * 0.95 &&
          (getComputedStyle(e).position === "fixed" || getComputedStyle(document.body).overflowY === "hidden")
        )
          return e;
      }
      return null;
    });
    return tops[0] && tops.every((e) => e === tops[0]) ? tops[0] : null;
  };
  const picture = () =>
    [...document.querySelectorAll("h1,h2,h3,p,a,button,span,img")]
      .slice(0, 400)
      .map((e) => {
        const r = e.getBoundingClientRect();
        return `${Math.round(r.left)},${Math.round(r.top)},${getComputedStyle(e).opacity}`;
      })
      .join();
  let last = "",
    calm = 0,
    cover = curtain();
  while (performance.now() - began < (cover ? 9000 : 4000)) {
    const now = picture();
    calm = now === last ? calm + 1 : 0;
    last = now;
    cover = curtain();
    if (calm >= 3 && !cover) break;
    await sleep(200);
  }
  document
    .querySelectorAll("[data-check-page-cover]")
    .forEach((e) => e.removeAttribute("data-check-page-cover"));
  if (cover) cover.setAttribute("data-check-page-cover", "");
}

/** Scrolls through the page once and remembers which texts could be seen on the way. */
export async function scrollThrough() {
  const sleep = (ms) => new Promise((done) => setTimeout(done, ms)),
    drawn = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  const seen = (window.__checkPageSeen = new WeakSet()),
    texts = [...document.body.querySelectorAll("*")].filter((el) =>
      [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim()),
    );
  const look = () => {
    const known = new Map(),
      opacity = (e) => {
        if (!e) return 1;
        if (!known.has(e)) known.set(e, +getComputedStyle(e).opacity * opacity(e.parentElement));
        return known.get(e);
      };
    for (const el of texts) if (!seen.has(el) && opacity(el) >= 0.05) seen.add(el);
  };
  const height = document.documentElement.scrollHeight,
    step = Math.max(innerHeight * 0.4, height / 60);
  for (let y = 0; y < height; y += step) {
    scrollTo({ top: y, behavior: "instant" });
    // A busy computer draws late, and what has not been drawn cannot appear
    await Promise.all([sleep(90), Promise.race([drawn(), sleep(1000)])]);
    look();
  }
  await sleep(700);
  look();
  // Whatever is still missing gets a second, longer look. Some texts appear only after a moment in view.
  const end = performance.now() + 6000;
  for (const el of texts) {
    if (seen.has(el) || !el.checkVisibility() || el.closest("[aria-hidden=true],[inert],dialog")) continue;
    if (performance.now() > end) break;
    el.scrollIntoView({ block: "center", behavior: "instant" });
    for (let i = 0; i < 12 && !seen.has(el); i++) {
      await sleep(100);
      look();
    }
  }
}

export async function audit({ width, phone }) {
  const found = [],
    add = (level, kind, el, text) => found.push({ level, kind, where: el ? name(el) : "", text });
  const root = document.documentElement,
    all = [...document.body.querySelectorAll("*")].filter(
      (el) => !el.closest("script,style,noscript,template,svg *"),
    );
  const short = (s, n = 48) => {
    s = (s ?? "").replace(/\s+/g, " ").trim();
    return s.length > n ? `${s.slice(0, n - 1)}…` : s;
  };
  function name(el) {
    const own = (e) =>
      e.id
        ? `#${CSS.escape(e.id)}`
        : e.localName +
          [...e.classList]
            .slice(0, 2)
            .map((c) => `.${CSS.escape(c)}`)
            .join("");
    let path = own(el),
      up = el.parentElement;
    for (
      let i = 0;
      i < 4 && up && up !== document.body && document.querySelectorAll(path).length > 1;
      i++, up = up.parentElement
    )
      path = `${own(up)} > ${path}`;
    const label = short(el.innerText || el.getAttribute("aria-label") || el.getAttribute("alt") || "", 32);
    return label ? `${path} "${label}"` : path;
  }
  const up = function* (el) {
    for (let e = el; e; e = e.parentElement) yield e;
  };
  const styles = new Map(),
    css = (el) => styles.get(el) ?? (styles.set(el, getComputedStyle(el)), styles.get(el));
  const opacity = (el) => {
    let o = 1;
    for (const e of up(el)) o *= +css(e).opacity;
    return o;
  };
  const moving = new Set(
      document
        .getAnimations()
        .filter((a) => a.playState === "running")
        .map((a) => a.effect?.target),
    ),
    moves = (el) => {
      for (const e of up(el)) if (moving.has(e)) return true;
      return false;
    };
  const box = (el) => el.getBoundingClientRect(),
    shown = (el) => {
      const r = box(el),
        s = css(el);
      return (
        r.width > 1 &&
        r.height > 1 &&
        s.visibility === "visible" &&
        s.display !== "none" &&
        el.checkVisibility()
      );
    };
  const forReadersOnly = (el) => {
    for (const e of up(el)) {
      const s = css(e),
        r = box(e);
      if (
        (s.position === "absolute" || s.position === "fixed") &&
        ((r.width <= 2 && r.height <= 2) ||
          s.clipPath === "inset(50%)" ||
          r.right < 0 ||
          r.bottom + scrollY < 0)
      )
        return true;
    }
    return false;
  };
  const textBoxes = (el) =>
    [...el.childNodes]
      .filter((n) => n.nodeType === 3 && n.data.trim())
      .flatMap((n) => {
        const range = document.createRange();
        range.selectNodeContents(n);
        return [...range.getClientRects()].filter((r) => r.width > 1 && r.height > 1);
      });
  const inView = (el) => {
    el.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  };
  const top = () => scrollTo({ top: 0, behavior: "instant" });
  top();

  // ---- the page as a whole
  if (phone && !document.querySelector('meta[name="viewport" i]'))
    add("error", "no-viewport", null, 'No <meta name="viewport">. Phones show the desktop page, very small.');
  if (!document.title.trim()) add("warning", "no-title", null, "The page has no <title>.");
  if (!root.lang)
    add("warning", "no-lang", null, "<html> has no lang attribute. Screen readers guess the language.");

  // ---- wider than the window
  const visible = all.filter(shown),
    text = visible.filter((el) => textBoxes(el).length && !forReadersOnly(el));
  const pageClips = [root, document.body].some((e) => /hidden|clip/.test(css(e).overflowX));
  const clipper = (el) => {
    for (const e of up(el.parentElement)) {
      if (e === document.body || e === root) break;
      if (css(e).overflowX !== "visible") return e;
      if (css(el).position === "fixed") break;
    }
    return null;
  };
  const page = Math.max(root.scrollWidth, document.body.scrollWidth);
  if (page > width + 1 && !pageClips) {
    const wide = visible.filter((el) => box(el).right > width + 1 && !clipper(el)),
      inner = wide.filter((el) => !wide.some((other) => other !== el && el.contains(other)));
    add(
      "error",
      "sideways-scroll",
      inner[0] ?? null,
      `The page is ${page - width}px wider than the window${inner.length > 1 ? `. Also: ${inner.slice(1, 4).map(name).join(", ")}` : ""}.`,
    );
  }

  // ---- text that is cut off
  const cuts = new Map();
  for (const el of text) {
    if (
      moves(el) ||
      opacity(el) < 0.05 ||
      css(el).textOverflow === "ellipsis" ||
      css(el).webkitLineClamp !== "none"
    )
      continue;
    let cut = null;
    for (const e of up(el)) {
      const s = css(e),
        whole = e === document.body || e === root;
      const x = whole ? pageClips : /hidden|clip/.test(s.overflowX),
        y = !whole && /hidden|clip/.test(s.overflowY);
      if (!whole && /auto|scroll/.test(s.overflowX + s.overflowY)) break;
      if (!x && !y) continue;
      const r = whole ? { left: 0, right: width, top: -Infinity, bottom: Infinity } : box(e);
      for (const t of textBoxes(el)) {
        const right = Math.max(t.right - r.right, r.left - t.left),
          down = Math.max(t.bottom - r.bottom, r.top - t.top);
        if (
          (x && right > 4 && right < t.width - 2) ||
          (y && el.textContent.trim().length > 2 && down > t.height * 0.35 && down < t.height - 2)
        ) {
          cut = whole ? "the edge of the window" : e;
          break;
        }
      }
      if (cut || whole) break;
    }
    if (cut) cuts.set(cut, [...(cuts.get(cut) ?? []), el]);
  }
  for (const [by, list] of cuts)
    add(
      "error",
      "cut-text",
      list[0],
      `The text is cut off by ${by === list[0] ? "its own box" : by.nodeType ? name(by) : by}.${list.length > 1 ? ` ${list.length - 1} more texts there.` : ""}`,
    );

  // ---- text on top of other text
  const seesThrough = (el) => {
    const c = rgb(css(el).backgroundColor);
    return c[3] < 0.5 && css(el).backgroundImage === "none" && !/^(img|video|canvas)$/.test(el.localName);
  };
  const paper = document.createElement("canvas").getContext("2d", { willReadFrequently: true }),
    colours = new Map();
  function rgb(value) {
    if (!colours.has(value)) {
      paper.canvas.width = 1;
      paper.fillStyle = value;
      paper.fillRect(0, 0, 1, 1);
      const d = paper.getImageData(0, 0, 1, 1).data;
      colours.set(value, [d[0], d[1], d[2], d[3] / 255]);
    }
    return colours.get(value);
  }
  const blocks = text
    .slice(0, 900)
    .filter((el) => !moves(el) && opacity(el) > 0.1)
    .map((el) => ({
      el,
      boxes: textBoxes(el).map((r) => ({
        l: r.left,
        r: r.right,
        t: r.top + scrollY + r.height * 0.18,
        b: r.bottom + scrollY - r.height * 0.18,
      })),
    }));
  const collisions = [];
  for (let i = 0; i < blocks.length; i++)
    for (let j = i + 1; j < blocks.length; j++) {
      const a = blocks[i],
        b = blocks[j];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      let hit = null;
      for (const p of a.boxes)
        for (const q of b.boxes) {
          const w = Math.min(p.r, q.r) - Math.max(p.l, q.l),
            h = Math.min(p.b, q.b) - Math.max(p.t, q.t);
          if (w > 6 && h > 3 && w * h > 0.15 * Math.min((p.r - p.l) * (p.b - p.t), (q.r - q.l) * (q.b - q.t)))
            hit = [Math.max(p.l, q.l) + w / 2, Math.max(p.t, q.t) + h / 2];
        }
      if (hit) collisions.push([a.el, b.el, hit]);
    }
  for (const [a, b, [x, y]] of collisions.slice(0, 40)) {
    scrollTo({ top: y - innerHeight / 2, behavior: "instant" });
    const stack = document.elementsFromPoint(x, y - scrollY),
      i = stack.findIndex((e) => e === a),
      j = stack.findIndex((e) => e === b);
    if (i < 0 || j < 0) continue;
    const upper = Math.min(i, j),
      lower = Math.max(i, j);
    if (stack.slice(upper, lower).every((e) => seesThrough(e) || e.contains(stack[lower])))
      add("error", "text-on-text", a, `Overlaps ${name(b)}.`);
  }
  top();

  // ---- things to click
  const CLICK =
    'a[href],button,input:not([type="hidden"]),select,textarea,summary,[role="button"],[role="link"],[role="tab"],[role="switch"],[role="checkbox"],[onclick]';
  const clickable = visible.filter(
    (el) =>
      el.matches(CLICK) &&
      !el.disabled &&
      !el.closest("[inert],[aria-hidden=true],[aria-disabled=true]") &&
      !forReadersOnly(el) &&
      opacity(el) > 0.05,
  );
  const targets = clickable.filter((el) => css(el).pointerEvents !== "none"),
    deaf = clickable.filter(
      (el) => css(el).pointerEvents === "none" && opacity(el) > 0.6 && !el.labels?.length,
    );
  if (deaf.length)
    add(
      "error",
      "ignores-clicks",
      deaf[0],
      `Has pointer-events: none${deaf[0].style.pointerEvents || !deaf[0].parentElement || css(deaf[0].parentElement).pointerEvents !== "none" ? "" : ", inherited from its parent"}, so clicks go through it.${deaf.length > 1 ? ` The same goes for ${deaf.length - 1} more.` : ""}`,
    );
  const covered = new Map(),
    curtain = document.querySelector("[data-check-page-cover]");
  if (curtain)
    add(
      "warning",
      "curtain",
      curtain,
      "Still covers the whole page after 9 seconds. What lies behind it was not checked for clicks. Close it and check again.",
    );
  const shield = (e) =>
    ["::before", "::after"].some((p) => {
      const s = getComputedStyle(e, p);
      return (
        s.content !== "none" &&
        s.content !== "normal" &&
        /absolute|fixed/.test(s.position) &&
        s.pointerEvents !== "none"
      );
    });
  for (const el of targets) {
    inView(el);
    const r = box(el),
      points = [
        [0.5, 0.5],
        [0.2, 0.5],
        [0.8, 0.5],
        [0.5, 0.25],
        [0.5, 0.75],
      ]
        .map(([x, y]) => [r.left + r.width * x, r.top + r.height * y])
        .filter(([x, y]) => x >= 0 && y >= 0 && x < innerWidth && y < innerHeight);
    const blockers = points
      .map(([x, y]) => document.elementFromPoint(x, y))
      .filter(
        (e) =>
          e &&
          !el.contains(e) &&
          (!e.contains(el) || (css(el).display !== "inline" && shield(e))) &&
          ![...(el.labels ?? [])].some((l) => l.contains(e)) &&
          !curtain?.contains(e),
      );
    if (points.length && blockers.length >= Math.ceil(points.length * 0.6)) {
      const key = name(blockers[0]);
      covered.set(key, [...(covered.get(key) ?? []), el]);
    }
  }
  for (const [by, list] of covered)
    add(
      "error",
      "covered",
      list[0],
      `Cannot be clicked, ${by} lies on top.${list.length > 1 ? ` The same goes for ${list.length - 1} more.` : ""}`,
    );
  top();

  // ---- links to places on this page that do not exist
  const lost = [...document.querySelectorAll('a[href^="#"]')].filter((a) => {
    const id = a.getAttribute("href").slice(1);
    if (!id || id === "top" || /^[!/]/.test(id)) return false;
    let plain = id;
    try {
      plain = decodeURIComponent(id);
    } catch {
      /* keep it */
    }
    return (
      !document.getElementById(id) &&
      !document.getElementById(plain) &&
      !document.getElementsByName(plain).length
    );
  });
  if (lost.length)
    add(
      "warning",
      "dead-anchor",
      lost[0],
      `Links to ${lost[0].getAttribute("href")}, but nothing on the page has that id.${
        lost.length > 1
          ? ` Same for ${lost
              .slice(1, 6)
              .map((a) => a.getAttribute("href"))
              .join(", ")}${lost.length > 6 ? ` and ${lost.length - 6} more` : ""}.`
          : ""
      }`,
    );

  const called = (el) => {
    const ids = el.getAttribute("aria-labelledby");
    return (
      (ids
        ? ids
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent)
            .join(" ")
        : "") ||
      el.getAttribute("aria-label") ||
      el.getAttribute("title") ||
      [...(el.labels ?? [])].map((l) => l.textContent).join(" ") ||
      (/^(input|select|textarea)$/.test(el.localName)
        ? /^(submit|reset|button)$/.test(el.type)
          ? el.value || (el.type === "button" ? "" : el.type)
          : el.type === "image"
            ? el.alt
            : ""
        : el.textContent +
          [...el.querySelectorAll("img[alt],[aria-label]")]
            .map((e) => e.alt || e.getAttribute("aria-label"))
            .join(" "))
    );
  };
  for (const el of targets)
    if (!called(el)?.trim())
      add(
        "error",
        "no-name",
        el,
        el.placeholder
          ? `Only a placeholder ("${short(el.placeholder)}"), no label.`
          : "Has no name. A screen reader only says what kind of element it is.",
      );
  if (phone) {
    const spots = targets
      .filter(
        (el) =>
          !(
            css(el).display === "inline" &&
            [...el.parentElement.childNodes].some((n) => n.nodeType === 3 && n.data.trim().length > 2)
          ),
      )
      .map((el) => {
        const own = box(el),
          label = [...(el.labels ?? [])].map(box).find((l) => l.width * l.height > own.width * own.height),
          r = label ?? own;
        return {
          el,
          l: r.left,
          t: r.top,
          r: r.right,
          b: r.bottom,
          w: r.width,
          h: r.height,
          x: r.left + r.width / 2,
          y: r.top + r.height / 2,
        };
      });
    for (const s of spots)
      if (
        (s.w < 23.5 || s.h < 23.5) &&
        spots.some(
          (o) =>
            o !== s &&
            !o.el.contains(s.el) &&
            !s.el.contains(o.el) &&
            Math.hypot(Math.max(o.l - s.x, 0, s.x - o.r), Math.max(o.t - s.y, 0, s.y - o.b)) < 12,
        )
      )
        add(
          "warning",
          "small-target",
          s.el,
          `${Math.round(s.w)} × ${Math.round(s.h)}px with a neighbour right next to it. 24 × 24px is the minimum in WCAG 2.2.`,
        );
  }

  // ---- pictures
  for (const img of document.images) {
    if (img.complete && !img.naturalWidth && (img.currentSrc || img.getAttribute("src")))
      add("error", "broken-image", img, `Does not load: ${short(img.currentSrc || img.src, 90)}`);
    else if (img.naturalWidth && shown(img) && css(img).objectFit === "fill") {
      const real = img.naturalWidth / img.naturalHeight,
        now = img.clientWidth / img.clientHeight;
      if (Math.abs(Math.log(real / now)) > 0.05)
        add(
          "warning",
          "stretched-image",
          img,
          `Shown at ${img.clientWidth} × ${img.clientHeight}, the file is ${img.naturalWidth} × ${img.naturalHeight}. Use object-fit.`,
        );
    }
    if (!img.hasAttribute("alt") && shown(img))
      add(
        "warning",
        "no-alt",
        img,
        'No alt attribute. Describe the picture, or use alt="" if it only decorates.',
      );
  }

  // ---- contrast, only where the background is one plain colour
  const light = ([r, g, b]) => {
    const f = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const over = (a, b, o = a[3]) => [0, 1, 2].map((i) => a[i] * o + b[i] * (1 - o));
  let unmeasured = 0;
  const weak = new Map();
  for (const el of text) {
    const o = opacity(el);
    if (o < 0.05 || moves(el) || el.closest("[disabled],[aria-disabled=true]")) continue;
    inView(el);
    const r = textBoxes(el)[0];
    if (!r) continue;
    const stack = document.elementsFromPoint(
        Math.min(innerWidth - 1, r.left + r.width / 2),
        r.top + r.height / 2,
      ),
      at = stack.indexOf(el);
    if (at < 0) continue;
    const layers = [];
    let solid = false,
      unknown =
        css(el).webkitTextFillColor !== css(el).color ||
        css(el).mixBlendMode !== "normal" ||
        css(el).backgroundClip === "text";
    for (const e of [...stack.slice(at), root]) {
      if (
        /^(img|video|canvas|svg|iframe|picture)$/.test(e.localName) ||
        css(e).backgroundImage !== "none" ||
        css(e).backdropFilter !== "none"
      ) {
        unknown = true;
        break;
      }
      if (
        [getComputedStyle(e, "::before"), getComputedStyle(e, "::after")].some(
          (p) =>
            p.content !== "none" &&
            p.position === "absolute" &&
            (p.backgroundImage !== "none" || rgb(p.backgroundColor)[3] > 0),
        )
      ) {
        unknown = true;
        break;
      }
      const c = rgb(css(e).backgroundColor);
      if (c[3] > 0) layers.push(c);
      if (c[3] > 0.99) {
        solid = true;
        break;
      }
    }
    if (unknown) {
      unmeasured++;
      continue;
    }
    let back = [255, 255, 255];
    for (const c of layers.reverse()) back = over(c, back);
    const ink = rgb(css(el).color),
      front = over(ink, back, ink[3] * o),
      a = light(front),
      b = light(back),
      ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    const size = parseFloat(css(el).fontSize),
      need = size >= 24 || (size >= 18.66 && +css(el).fontWeight >= 700) ? 3 : 4.5;
    if (ratio < need - 0.05) {
      const hex = (c) =>
          `#${c
            .slice(0, 3)
            .map((v) => Math.round(v).toString(16).padStart(2, "0"))
            .join("")}`,
        key = `${hex(front)} on ${hex(back)}`;
      const seen = weak.get(key);
      seen ? seen.more++ : weak.set(key, { el, ratio, need, more: 0 });
    }
  }
  for (const [pair, { el, ratio, need, more }] of weak)
    add(
      "warning",
      "contrast",
      el,
      `${ratio.toFixed(1)} : 1 (${pair}), needs ${need} : 1.${more ? ` ${more} more with these colours.` : ""}`,
    );
  top();

  // ---- things that never showed up while scrolling
  const never = text.filter(
    (el) =>
      opacity(el) < 0.05 &&
      !window.__checkPageSeen?.has(el) &&
      !moves(el) &&
      !el.closest("[aria-hidden=true],[inert],dialog,[role=dialog],[role=menu],[role=tooltip]") &&
      box(el).height > 12,
  );
  if (never.length)
    add(
      "hint",
      "invisible-text",
      never[0],
      `Never became visible while scrolling through the page.${never.length > 1 ? ` ${never.length - 1} more, such as ${never.slice(1, 4).map(name).join(", ")}.` : ""} Does its reveal ever run?`,
    );

  const kept = {};
  const list = found.filter((f) => (kept[f.kind] = (kept[f.kind] ?? 0) + 1) <= 8);
  for (const [kind, n] of Object.entries(kept))
    if (n > 8) list.push({ level: "hint", kind, where: "", text: `${n - 8} more of this kind, not listed.` });
  return {
    found: list,
    measured: {
      texts: text.length,
      targets: targets.length,
      unmeasuredContrast: unmeasured,
      height: root.scrollHeight,
    },
  };
}
