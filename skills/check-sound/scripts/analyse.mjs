// These functions run inside a page. They must not use anything from outside themselves.

/** Turns the sound in window.__sound into numbers. */
export function analyse({ loop = false, target = null } = {}) {
  const { channels, rate } = window.__sound,
    length = channels[0].length,
    seconds = length / rate,
    found = [];
  const add = (level, kind, text, times = []) =>
    found.push({
      level,
      kind,
      text,
      times: times.slice(0, 12).map((t) => +t.toFixed(3)),
      count: times.length,
    });
  const db = (x) => 20 * Math.log10(Math.max(x, 1e-9)),
    round = (x, n = 1) => +x.toFixed(n);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);

  // ---- level
  let peak = 0,
    broken = 0;
  const offsets = [];
  for (const d of channels) {
    let sum = 0;
    for (let i = 0; i < length; i++) {
      const v = d[i];
      if (!Number.isFinite(v)) {
        broken++;
        d[i] = 0;
        continue;
      }
      if (Math.abs(v) > peak) peak = Math.abs(v);
      sum += v;
    }
    offsets.push(sum / length);
  }
  if (broken)
    add("error", "broken-samples", `${broken} samples are not numbers. A filter or a division went wrong.`);
  if (peak < 0.0003) {
    add("error", "silent", "There is nothing to hear.");
    return { found, seconds: round(seconds, 2), rate, channels: channels.length, silent: true };
  }

  /** Between the samples the curve can rise higher. Looks at four times the resolution around the loudest places. */
  const truePeak = Math.max(
    ...channels.map((d) => {
      let best = 0;
      for (let i = 16; i < length - 16; i++)
        if (
          Math.abs(d[i]) > peak * 0.7 &&
          Math.abs(d[i]) >= Math.abs(d[i - 1]) &&
          Math.abs(d[i]) >= Math.abs(d[i + 1])
        )
          for (const f of [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]) {
            let v = 0;
            for (let k = -15; k <= 15; k++) {
              const x = f - k;
              v +=
                d[i + k] *
                (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) *
                (0.5 + 0.5 * Math.cos((Math.PI * x) / 16));
            }
            best = Math.max(best, Math.abs(v));
          }
      return Math.max(best, peak);
    }),
  );

  // ---- loudness after ITU-R BS.1770, the scale that streaming services use
  function weigh(d) {
    const K1 = Math.tan((Math.PI * 1681.974450955533) / rate),
      Q1 = 0.7071752369554196,
      V = 10 ** (3.999843853973347 / 20),
      Vb = V ** 0.4996667741545416,
      n1 = 1 + K1 / Q1 + K1 * K1;
    const K2 = Math.tan((Math.PI * 38.13547087602444) / rate),
      Q2 = 0.5003270373238773,
      n2 = 1 + K2 / Q2 + K2 * K2;
    const s = [
      [
        (V + (Vb * K1) / Q1 + K1 * K1) / n1,
        (2 * (K1 * K1 - V)) / n1,
        (V - (Vb * K1) / Q1 + K1 * K1) / n1,
        (2 * (K1 * K1 - 1)) / n1,
        (1 - K1 / Q1 + K1 * K1) / n1,
      ],
      [1, -2, 1, (2 * (K2 * K2 - 1)) / n2, (1 - K2 / Q2 + K2 * K2) / n2],
    ];
    let out = d;
    for (const [b0, b1, b2, a1, a2] of s) {
      const next = new Float32Array(length);
      let x1 = 0,
        x2 = 0,
        y1 = 0,
        y2 = 0;
      for (let i = 0; i < length; i++) {
        const x = out[i],
          y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
        x2 = x1;
        x1 = x;
        y2 = y1;
        y1 = y;
        next[i] = y;
      }
      out = next;
    }
    return out;
  }
  const step = Math.round(rate * 0.1),
    parts = Math.floor(length / step),
    power = new Float64Array(parts);
  for (const d of channels.map(weigh))
    for (let p = 0; p < parts; p++) {
      let sum = 0;
      for (let i = p * step; i < (p + 1) * step; i++) sum += d[i] * d[i];
      power[p] += sum / step;
    }
  const lufs = (m) => -0.691 + 10 * Math.log10(Math.max(m, 1e-12)),
    over = (n) => {
      const list = [];
      for (let p = 0; p + n <= parts; p++) list.push(mean([...power.subarray(p, p + n)]));
      return list.length ? list : [mean([...power])];
    };
  const short = over(4),
    aloud = short.filter((m) => lufs(m) > -70),
    gate = lufs(mean(aloud)) - 10,
    loudness = lufs(mean(aloud.filter((m) => lufs(m) > gate)));
  if (truePeak > 1.012)
    add(
      "error",
      "too-hot",
      `Peaks reach ${round(db(truePeak))} dB. Everything above 0 is distorted when it is played or converted.`,
    );
  else if (truePeak > 0.895)
    add(
      "warning",
      "little-headroom",
      `Peaks reach ${round(db(truePeak))} dB. MP3, AAC and streaming need about 1 dB of room.`,
    );
  if (target !== null && Math.abs(loudness - target) > 1)
    add(
      "warning",
      "off-target",
      `${round(loudness)} LUFS, wanted ${target}. Change the volume by ${round(target - loudness)} dB.`,
    );

  // ---- damage
  const flat = [],
    clicks = [],
    wave = [],
    jumps = [];
  for (const d of channels) {
    for (let i = 1; i < length - 1; i++) {
      if (Math.abs(d[i]) < peak * 0.97 || Math.abs(d[i]) < 0.3) continue;
      let end = i;
      while (end + 1 < length && Math.abs(d[end + 1] - d[i]) < 2e-5) end++;
      if (
        end - i >= 2 &&
        Math.max(Math.abs(d[i] - d[i - 1]), Math.abs(d[Math.min(end + 1, length - 1)] - d[end])) > 3e-4
      )
        flat.push(i / rate);
      i = end;
    }
    // A click is a step that is far larger than anything right before and right after it
    const size = Math.round(rate * 0.002),
      calm = (from, to, limit) => {
        let more = 0;
        for (let i = Math.max(1, from); i < Math.min(length, to); i++)
          if (Math.abs(d[i] - d[i - 1]) > limit && ++more > size * 0.05) return false;
        return true;
      };
    const steps = [];
    for (let i = 1; i < length; i++) {
      const jump = Math.abs(d[i] - d[i - 1]);
      if (jump < 0.004 || jump < peak * 0.06) continue;
      if (calm(i - size, i - 1, jump / 7) && calm(i + 3, i + size, jump / 7)) {
        steps.push({ i, jump });
        i += Math.ceil(size * 0.2);
      }
    }
    // Square and sawtooth waves are made of such steps. They come evenly, or close together, and are about equally high.
    const near = rate * 0.028,
      even = (a, b, c) =>
        a && b && c && c.i - a.i < 2 * near && Math.abs(c.i - b.i - (b.i - a.i)) < 0.12 * (b.i - a.i) + 2,
      alike = (s, ...others) => others.every((o) => o && o.jump > s.jump * 0.4);
    steps.forEach((s, k) => {
      const at = (n) => steps[k + n];
      let close = 0;
      for (const way of [-1, 1])
        for (let n = way; at(n) && Math.abs(at(n).i - s.i) < near; n += way) if (alike(s, at(n))) close++;
      const tone =
        close >= 4 ||
        [1, 2].some((n) =>
          [
            [-2 * n, -n, 0],
            [-n, 0, n],
            [0, n, 2 * n],
          ].some((t) => even(...t.map(at)) && alike(s, ...t.map(at))),
        );
      (tone ? wave : clicks).push(s.i / rate);
    });
    if (Math.abs(d[0]) > 0.03) jumps.push(d[0]);
  }
  const unique = (list, gap = 0.01) => {
    let last = -1;
    return list.sort((a, b) => a - b).filter((t) => t - last > gap && ((last = t), true));
  };
  const flats = unique(flat),
    snaps = unique(clicks);
  const waves = unique(wave, 0.0001);
  if (flats.length >= 3 && waves.length < flats.length * 0.3)
    add(
      peak > 0.97 ? "error" : "warning",
      "clipping",
      `The tops are cut off flat at ${flats.length} places. That is distortion, unless square waves are intended.`,
      flats,
    );
  if (waves.length >= 5)
    add(
      "hint",
      "square-wave",
      "The curve jumps many times a second, as square and sawtooth waves do. Real clicks are hard to find between them. If no such waves are used, something switches the sound on and off.",
    );
  if (snaps.length)
    add(
      "error",
      "clicks",
      `${snaps.length === 1 ? "A click" : `${snaps.length} clicks`}: the curve jumps from one sample to the next. Usually a sound that starts or stops without a fade of a few milliseconds.`,
      snaps,
    );
  const rms = (from, to) => {
      let sum = 0,
        n = 0;
      for (const d of channels)
        for (let i = Math.max(0, from); i < Math.min(length, to); i++, n++) sum += d[i] * d[i];
      return Math.sqrt(sum / Math.max(1, n));
    },
    ms = (n) => Math.round((rate * n) / 1000);
  const gaps = [];
  for (let i = 0; i < length;) {
    if (channels.some((d) => Math.abs(d[i]) > 1e-6)) {
      i++;
      continue;
    }
    let end = i;
    while (end < length && channels.every((d) => Math.abs(d[end]) <= 1e-6)) end++;
    const long = (end - i) / rate;
    if (
      i > 0 &&
      end < length &&
      long >= 0.0015 &&
      long < 0.25 &&
      rms(i - ms(10), i) > 0.006 &&
      rms(end, end + ms(10)) > 0.006 &&
      channels.some((d) => Math.abs(d[i - 1]) > 0.01 || Math.abs(d[end]) > 0.01)
    )
      gaps.push(i / rate);
    i = end + 1;
  }
  if (gaps.length) add("error", "dropouts", `The sound is missing for a moment, ${gaps.length} times.`, gaps);
  const most = (from, to) =>
    Math.max(
      ...channels.map((d) => {
        let m = 0;
        for (let i = Math.max(0, from); i < Math.min(length, to); i++) m = Math.max(m, Math.abs(d[i]));
        return m;
      }),
    );
  if (!loop && most(length - ms(1), length) > Math.max(0.006, 0.3 * most(length - ms(30), length - ms(5))))
    add(
      "warning",
      "abrupt-end",
      "Ends in the middle of the sound. Add a fade, or use --loop if it is meant to repeat.",
    );
  if (!loop && jumps.length)
    add("warning", "abrupt-start", "Starts with a jump instead of silence. That is heard as a click.");
  if (loop) {
    const usual = (d) => {
        let sum = 0;
        for (let i = 1; i < length; i++) sum += Math.abs(d[i] - d[i - 1]);
        return sum / length;
      },
      seam = Math.max(...channels.map((d) => Math.abs(d[0] - d[length - 1]) / Math.max(1e-5, usual(d)))),
      level = db(rms(0, ms(60))) - db(rms(length - ms(60), length));
    if (seam > 10 && Math.max(...channels.map((d) => Math.abs(d[0] - d[length - 1]))) > 0.01)
      add("error", "loop-seam", "Clicks when it repeats: the end does not meet the beginning.");
    if (Math.abs(level) > 6)
      add(
        "warning",
        "loop-level",
        `The beginning is ${Math.abs(round(level))} dB ${level > 0 ? "louder" : "quieter"} than the end, so the repeat is heard.`,
      );
  }
  const offset = Math.max(...offsets.map(Math.abs));
  if (offset > 0.01)
    add(
      "warning",
      "offset",
      `The curve sits ${round(offset * 100)}% off the middle (DC offset). It costs volume and clicks at start and stop. A highpass at 20 Hz removes it.`,
    );

  // ---- left and right
  let stereo = "mono";
  if (channels.length > 1) {
    let lr = 0,
      ll = 0,
      rr = 0;
    for (let i = 0; i < length; i++) {
      lr += channels[0][i] * channels[1][i];
      ll += channels[0][i] ** 2;
      rr += channels[1][i] ** 2;
    }
    const same = lr / Math.sqrt(ll * rr || 1);
    stereo =
      same > 0.9999 && Math.abs(ll / rr - 1) < 0.001
        ? "both sides identical"
        : `similarity of left and right ${round(same, 2)}`;
    if (same < -0.3)
      add(
        "warning",
        "out-of-phase",
        "Left and right work against each other. On a phone speaker most of the sound disappears.",
      );
    if (ll < rr / 1000 || rr < ll / 1000)
      add("warning", "one-side", `Only the ${ll > rr ? "left" : "right"} side can be heard.`);
  }

  // ---- silence around it
  const quiet = Math.max(0.001, peak * 0.003),
    first = Math.min(...channels.map((d) => d.findIndex((v) => Math.abs(v) > quiet)).filter((i) => i >= 0)),
    last = Math.max(...channels.map((d) => d.findLastIndex((v) => Math.abs(v) > quiet)));
  const before = first / rate,
    after = (length - 1 - last) / rate;
  if (loop && before + after > 0.05)
    add("warning", "loop-gap", `${round(before + after, 2)} s of silence in every repeat.`);

  // ---- spectrum over time
  const n = 2048,
    hop = Math.max(ms(10), Math.ceil(length / 12000)),
    frames = Math.max(1, Math.floor((length - n) / hop) + 1),
    half = n / 2,
    bins = new Float64Array(half),
    window1 = Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)),
    edges = [0, 60, 250, 1000, 4000, 10000, rate / 2],
    names = ["below 60 Hz", "60 to 250 Hz", "250 Hz to 1 kHz", "1 to 4 kHz", "4 to 10 kHz", "above 10 kHz"];
  const fft = (re, im) => {
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size <<= 1) {
      const angle = (-2 * Math.PI) / size;
      for (let k = 0; k < size / 2; k++) {
        const c = Math.cos(angle * k),
          s = Math.sin(angle * k);
        for (let i = k; i < n; i += size) {
          const j = i + size / 2,
            x = re[j] * c - im[j] * s,
            y = re[j] * s + im[j] * c;
          re[j] = re[i] - x;
          im[j] = im[i] - y;
          re[i] += x;
          im[i] += y;
        }
      }
    }
  };
  const rows = [],
    change = new Float64Array(frames),
    bands = Array.from({ length: frames }, () => new Float64Array(6));
  let previous = new Float64Array(half);
  for (let f = 0; f < frames; f++) {
    const re = new Float64Array(n),
      im = new Float64Array(n),
      at = f * hop;
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (const d of channels) v += d[at + i] || 0;
      re[i] = (v / channels.length) * window1[i];
    }
    fft(re, im);
    const row = new Float32Array(half),
      root = new Float64Array(half);
    let flux = 0;
    for (let i = 0; i < half; i++) {
      const p = re[i] ** 2 + im[i] ** 2;
      bins[i] += p;
      root[i] = Math.log1p((200 * Math.sqrt(p)) / n);
      flux += Math.max(0, root[i] - previous[i]);
      row[i] = 10 * Math.log10(p / ((n * n) / 16) + 1e-12);
      const hz = (i * rate) / n;
      bands[f][edges.findIndex((e, k) => hz >= e && hz < (edges[k + 1] ?? Infinity))] += p;
    }
    change[f] = flux;
    previous = root;
    rows.push(row);
  }
  const total = bins.reduce((a, b) => a + b, 0) || 1,
    share = names.map((name, k) => {
      let sum = 0;
      for (let i = 0; i < half; i++) {
        const hz = (i * rate) / n;
        if (hz >= edges[k] && hz < edges[k + 1]) sum += bins[i];
      }
      return { name, percent: round((100 * sum) / total) };
    });
  let weight = 0,
    logs = 0;
  for (let i = 1; i < half; i++) {
    weight += (bins[i] * i * rate) / n;
    logs += Math.log(bins[i] / frames + 1e-12);
  }
  const flatness = Math.exp(logs / half) / (total / frames / half);
  const note = (hz) => {
    const m = Math.round(69 + 12 * Math.log2(hz / 440));
    return (
      ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"][((m % 12) + 12) % 12] +
      (Math.floor(m / 12) - 1)
    );
  };
  const tops = [];
  for (let i = 2; i < half - 1; i++) if (bins[i] > bins[i - 1] && bins[i] >= bins[i + 1]) tops.push(i);
  tops.sort((a, b) => bins[b] - bins[a]);
  const strongest = tops
    .slice(0, 3)
    .filter((i) => bins[i] > bins[tops[0]] * 0.02)
    .map((i) => {
      const [a, b, c] = [bins[i - 1], bins[i], bins[i + 1]].map((v) => Math.log(v + 1e-20)),
        hz = ((i + (a - c) / (2 * (a - 2 * b + c) || 1)) * rate) / n;
      return `${Math.round(hz)} Hz (${note(hz)})`;
    });
  if (share[0].percent > 45)
    add(
      "warning",
      "rumble",
      `${share[0].percent}% of the energy lies below 60 Hz. Small speakers cannot play it, it only takes room. Try a highpass at 30 to 40 Hz.`,
    );

  // ---- when something starts
  const starts = [],
    reach = Math.max(3, Math.round((rate * 0.05) / hop)),
    loudAt = (f) => rms(f * hop, f * hop + n),
    floor = peak * 0.02;
  for (let f = 1; f < frames; f++) {
    const around = [...change.subarray(Math.max(0, f - reach * 4), Math.min(frames, f + reach * 4))].sort(
        (a, b) => a - b,
      ),
      middle = around[around.length >> 1];
    if (
      change[f] > middle * 2 + 1.5 &&
      change[f] === Math.max(...change.subarray(Math.max(0, f - reach), Math.min(frames, f + reach + 1))) &&
      loudAt(f) > floor
    )
      starts.push((f * hop + n * 0.6) / rate);
  }
  if (first / rate < 0.03) starts.unshift(first / rate);
  // A click in the middle of a sound looks like something new. It is not, if it was just as loud before.
  const going = (t) => {
    const i = Math.round(t * rate);
    return rms(Math.max(0, i - ms(30)), i - ms(2)) > 0.3 * rms(i + ms(2), Math.min(length, i + ms(30)));
  };
  for (let k = starts.length - 1; k >= 0; k--)
    if (snaps.some((t) => Math.abs(t - starts[k]) < 0.03 && t > 0.03 && going(t))) starts.splice(k, 1);

  // ---- does it repeat itself
  let repeats = null;
  if (seconds > 6) {
    const wide = Math.max(1, Math.round((0.05 * rate) / hop)),
      shape = [];
    for (let f = 0; f + wide <= frames; f += wide) {
      const v = new Float64Array(6);
      for (let g = f; g < f + wide; g++) for (let k = 0; k < 6; k++) v[k] += bands[g][k];
      shape.push(v.map((x) => Math.log10(x + (total / frames) * 1e-5)));
    }
    const average = Array.from({ length: 6 }, (_, k) => mean(shape.map((v) => v[k]))),
      rel = shape.map((v) => v.map((x, k) => x - average[k])),
      energy = mean(rel.map((v) => v.reduce((a, x) => a + x * x, 0)));
    if (energy > 0.02) {
      const seconds1 = (wide * hop) / rate;
      let best = 0,
        at = 0;
      for (let lag = Math.ceil(1 / seconds1); lag < shape.length / 2; lag++) {
        let sum = 0;
        for (let i = 0; i + lag < shape.length; i++)
          for (let k = 0; k < 6; k++) sum += rel[i][k] * rel[i + lag][k];
        const r = sum / (shape.length - lag) / energy;
        if (r > best + 0.01) {
          best = r;
          at = lag;
        }
      }
      if (best > 0.93) repeats = round(at * seconds1, 2);
    }
  }

  window.__soundRows = {
    rows,
    hop,
    n,
    short: short.map(lufs),
    marks: { clipping: flats, clicks: snaps, dropouts: gaps },
    starts,
  };
  return {
    found,
    seconds: round(seconds, 2),
    rate,
    channels: channels.length,
    loudness: round(loudness),
    loudest: round(lufs(Math.max(...short))),
    peak: round(db(truePeak)),
    stereo,
    silenceBefore: round(before, 2),
    silenceAfter: round(after, 2),
    share,
    centre: Math.round(weight / total),
    strongest,
    character: flatness > 0.15 ? "noise" : flatness < 0.01 ? "tones" : "a mix of noise and tones",
    starts: starts.map((t) => round(t, 2)),
    repeats,
  };
}

/** Draws curve, loudness and spectrogram, so that the sound can be looked at. */
export function draw(title) {
  const { channels, rate } = window.__sound,
    { rows, hop, n, short, marks, starts } = window.__soundRows,
    seconds = channels[0].length / rate,
    W = 1400,
    left = 64,
    right = 16,
    wide = W - left - right,
    canvas = document.createElement("canvas"),
    g = canvas.getContext("2d");
  canvas.width = W;
  canvas.height = 780;
  g.fillStyle = "#10151c";
  g.fillRect(0, 0, W, 780);
  g.font = "14px sans-serif";
  g.textBaseline = "middle";
  const x = (t) => left + (t / seconds) * wide,
    label = (text, a, b, align = "right", colour = "#a9b6c4") => {
      g.fillStyle = colour;
      g.textAlign = align;
      g.fillText(text, a, b);
    };
  label(title, left, 16, "left", "#fff");
  const wave = { top: 36, high: 170 },
    peak = Math.max(
      ...channels.map((d) => {
        let m = 0;
        for (const v of d) m = Math.max(m, Math.abs(v));
        return m;
      }),
    ),
    scale = Math.max(peak, 0.05);
  channels.forEach((d, c) => {
    const high = wave.high / channels.length,
      middle = wave.top + high * (c + 0.5);
    g.fillStyle = "#5cc8ff";
    for (let px = 0; px < wide; px++) {
      let lo = 0,
        hi = 0;
      const from = Math.floor((px / wide) * d.length),
        to = Math.max(from + 1, Math.floor(((px + 1) / wide) * d.length));
      for (let i = from; i < to; i++) {
        if (d[i] < lo) lo = d[i];
        if (d[i] > hi) hi = d[i];
      }
      g.fillRect(
        left + px,
        middle - (((hi / scale) * high) / 2) * 0.94,
        1,
        Math.max(1, ((((hi - lo) / scale) * high) / 2) * 0.94),
      );
    }
    label(channels.length > 1 ? (["left", "right"][c] ?? `ch ${c + 1}`) : "wave", left - 8, middle);
  });
  label(`full height = ${(20 * Math.log10(scale)).toFixed(1)} dB`, W - right, 16);
  const loud = { top: 224, high: 110 },
    y = (v) => loud.top + loud.high * (1 - (Math.max(-60, Math.min(0, v)) + 60) / 60);
  g.strokeStyle = "#2c3745";
  for (const v of [0, -20, -40, -60]) {
    g.beginPath();
    g.moveTo(left, y(v));
    g.lineTo(W - right, y(v));
    g.stroke();
    label(v, left - 8, y(v));
  }
  g.strokeStyle = "#ffd166";
  g.lineWidth = 2;
  g.beginPath();
  short.forEach((v, i) => {
    const a = x(Math.min(seconds, i * 0.1 + 0.2));
    i ? g.lineTo(a, y(v)) : g.moveTo(a, y(v));
  });
  g.stroke();
  g.lineWidth = 1;
  label("loudness (LUFS)", W - right - 4, loud.top + 12, "right", "#ffd166");
  const map = { top: 356, high: 380 },
    low = 40,
    high = Math.min(18000, rate / 2),
    image = g.createImageData(wide, map.high);
  let top = -200;
  for (const row of rows) for (const v of row) if (v > top) top = v;
  for (let px = 0; px < wide; px++) {
    const row =
      rows[Math.min(rows.length - 1, Math.max(0, Math.round(((px / wide) * seconds * rate - n / 2) / hop)))];
    for (let py = 0; py < map.high; py++) {
      const a = low * (high / low) ** (1 - py / map.high),
        b = low * (high / low) ** (1 - (py - 1) / map.high),
        i = (a * n) / rate,
        j = Math.max(i, (b * n) / rate);
      let v;
      if (j - i < 1) {
        const k = Math.floor(i),
          f = i - k;
        v = row[k] * (1 - f) + (row[k + 1] ?? row[k]) * f;
      } else {
        v = -200;
        for (let k = Math.floor(i); k <= j; k++) v = Math.max(v, row[k] ?? -200);
      }
      const s = Math.max(0, Math.min(1, (v - top + 80) / 80)),
        at = (py * wide + px) * 4;
      image.data[at] = 255 * Math.min(1, Math.max(0, s * 2.2 - 0.6));
      image.data[at + 1] = 255 * Math.max(0, s * 1.7 - 0.7);
      image.data[at + 2] = 255 * (s < 0.5 ? s * 1.3 : Math.max(0.15, 1.3 - s * 1.3));
      image.data[at + 3] = 255;
    }
  }
  g.putImageData(image, left, map.top);
  for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const at = map.top + map.high * (1 - Math.log(hz / low) / Math.log(high / low));
    if (at < map.top) continue;
    label(hz >= 1000 ? `${hz / 1000} kHz` : `${hz} Hz`, left - 8, at);
    g.fillStyle = "#ffffff22";
    g.fillRect(left, at, wide, 1);
  }
  const every = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30, 60, 120].find((s) => seconds / s <= 14) ?? 300;
  for (let t = 0; t <= seconds; t += every) label(`${+t.toFixed(2)} s`, x(t), 754, t ? "center" : "left");
  for (const t of starts) {
    g.fillStyle = "#9be564";
    g.fillRect(x(t), 208, 2, 8);
  }
  if (starts.length) label("starts", left - 8, 212, "right", "#9be564");
  for (const [kind, list] of Object.entries(marks))
    for (const t of list.slice(0, 200)) {
      g.fillStyle = "#ff4d5e";
      g.fillRect(x(t) - 1, wave.top, 2, wave.high);
    }
  const bad = Object.entries(marks)
    .filter(([k, l]) => l.length >= (k === "clipping" ? 3 : 1))
    .map(([k]) => k);
  if (bad.length) label(`red: ${bad.join(", ")}`, W / 2, 16, "center", "#ff4d5e");
  return canvas.toDataURL("image/png").split(",")[1];
}
