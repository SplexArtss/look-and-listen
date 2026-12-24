// Runs inside the page before its own scripts. Takes over every clock, so that time only passes when the camera says so.
export function stopTheClock(date, seed) {
  const real = { raf: window.requestAnimationFrame.bind(window), timeout: window.setTimeout.bind(window) },
    RealDate = Date;
  let now = 0,
    lastId = 1,
    random = seed,
    waiting = 0,
    loading = true;
  const frames = new Map(),
    timers = new Map(),
    animations = new WeakMap(),
    films = new WeakMap();

  performance.now = () => now;
  window.Date = class extends RealDate {
    constructor(...args) {
      args.length ? super(...args) : super(date + now);
    }
    static now() {
      return date + now;
    }
  };
  Math.random = () => {
    random = (random + 0x6d2b79f5) | 0;
    let t = Math.imul(random ^ (random >>> 15), 1 | random);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  try {
    Object.defineProperty(document.timeline, "currentTime", { get: () => now });
  } catch {
    /* not important */
  }

  window.requestAnimationFrame = (run) => {
    frames.set(++lastId, run);
    return lastId;
  };
  window.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
  const later = (run, delay, args, every) => {
    timers.set(++lastId, {
      run: typeof run === "function" ? run : () => real.timeout(run),
      at: now + Math.max(1, +delay || 0),
      every: every && Math.max(1, +delay || 0),
      args,
    });
    return lastId;
  };
  // Pages use setTimeout(0) to catch their breath while they build something. That is work, not time, so it goes on while the clock stands still.
  const breath = (run, args) => {
    const id = ++lastId;
    waiting++;
    timers.set(id, { at: Infinity });
    real.timeout(() => {
      waiting--;
      if (timers.delete(id)) safely(typeof run === "function" ? run : () => real.timeout(run), ...args);
    });
    return id;
  };
  window.setTimeout = (run, delay, ...args) =>
    +delay > 1 ? later(run, delay, args, false) : breath(run, args);
  window.setInterval = (run, delay, ...args) => later(run, delay, args, true);
  window.clearTimeout = window.clearInterval = (id) => {
    timers.delete(id);
  };
  window.requestIdleCallback = (run) =>
    later(() => run({ didTimeout: false, timeRemaining: () => 10 }), 1, [], false);
  window.cancelIdleCallback = window.clearTimeout;
  const safely = (run, ...args) => {
    try {
      run(...args);
    } catch (error) {
      reportError(error);
    }
  };

  // Pictures that are being decoded are work too.
  const count = (owner, name) => {
    const old = owner?.[name];
    if (old)
      owner[name] = function (...args) {
        waiting++;
        const result = old.apply(this, args),
          done = () => {
            waiting--;
          };
        result.then(done, done);
        return result;
      };
  };
  count(HTMLImageElement.prototype, "decode");
  count(window, "createImageBitmap");

  /** CSS animations, transitions and element.animate() */
  function moveAnimations() {
    for (const a of document.getAnimations()) {
      if (a.timeline !== document.timeline) continue; // driven by scrolling
      if (!animations.has(a)) {
        if (a.playState !== "running") continue;
        animations.set(a, now);
        a.pause();
      }
      if (a.playState !== "paused") continue;
      const at = (now - animations.get(a)) * a.playbackRate,
        end = a.effect?.getComputedTiming().endTime ?? 0;
      if (Number.isFinite(end) && at >= end) {
        a.finish();
        animations.delete(a);
      } else a.currentTime = at;
    }
  }
  async function moveVideos() {
    await Promise.all(
      [...document.querySelectorAll("video")].map(async (v) => {
        if (!films.has(v)) {
          if (v.paused && !v.autoplay) return;
          films.set(v, now);
        }
        v.pause();
        if (!v.duration) return;
        const t = ((now - films.get(v)) / 1000) * v.playbackRate,
          at = v.loop ? t % v.duration : Math.min(t, v.duration - 0.001);
        if (Math.abs(v.currentTime - at) < 0.001) return;
        await new Promise((done) => {
          v.addEventListener("seeked", done, { once: true });
          real.timeout(done, 1500);
          v.currentTime = at;
        });
      }),
    );
  }

  // Until the film starts, hold every animation at its beginning. Otherwise short intros would be over before the first picture.
  (function hold() {
    if (!loading) return;
    if (document.documentElement) moveAnimations();
    real.raf(hold);
  })();
  const busy = () => waiting > 0 || [...document.images].some((i) => !i.complete && i.loading !== "lazy");

  window.__camera = {
    busy,
    start() {
      loading = false;
    },
    /** Visible pictures that have nothing to show. */
    missing: () =>
      [...document.images]
        .filter(
          (i) =>
            !i.naturalWidth &&
            i.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
            i.getBoundingClientRect().width > 8 &&
            i.getBoundingClientRect().bottom > 0 &&
            i.getBoundingClientRect().top < innerHeight,
        )
        .map((i) => i.getAttribute("src") || `<img${i.id ? ` id="${i.id}"` : ""}> without an address`),
    /** Lets time pass up to the given moment and waits until the picture is there. */
    async to(target) {
      await new Promise((done) => real.raf(done));
      while (true) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= target && (!next || t.at < next.t.at)) next = { id, t };
        if (!next) break;
        now = Math.max(now, next.t.at);
        if (next.t.every) next.t.at = now + next.t.every;
        else timers.delete(next.id);
        safely(next.t.run, ...next.t.args);
      }
      now = target;
      moveAnimations();
      const due = [...frames.values()];
      frames.clear();
      for (const run of due) safely(run, now);
      moveAnimations();
      await moveVideos();
      await new Promise((done) => real.raf(() => real.raf(done)));
      return busy();
    },
    wait: (ms) => new Promise((done) => real.timeout(done, ms)),
    pointer(x, y, down) {
      let p = document.getElementById("__pointer");
      if (!p) {
        p = document.createElement("div");
        p.id = "__pointer";
        p.style.cssText =
          "position:fixed;left:0;top:0;width:28px;height:28px;z-index:2147483647;pointer-events:none;will-change:transform";
        p.innerHTML =
          '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M5 2l17 12.500-7.600 1.200 4.400 8.200-3.600 1.900-4.300-8.200L5 23z" fill="#111" stroke="#fff" stroke-width="1.800" stroke-linejoin="round"/></svg>';
        document.documentElement.append(p);
      }
      p.style.transform = `translate(${x - 5}px,${y - 2}px) scale(${down ? 0.84 : 1})`;
    },
  };
}
