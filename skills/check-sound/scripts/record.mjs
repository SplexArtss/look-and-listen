// Runs inside the page before its own scripts. Listens to everything that goes to the speakers.
export function plantEar() {
  const tracks = (window.__ears = []),
    connect = AudioNode.prototype.connect,
    disconnect = AudioNode.prototype.disconnect,
    ears = new WeakMap();
  const code = `registerProcessor("ear", class extends AudioWorkletProcessor {
    constructor() { super(); this.fill = 0; this.data = [new Float32Array(4096), new Float32Array(4096)]; }
    process([input]) {
      if (!this.fill) this.time = currentTime;
      for (const c of [0, 1]) if (input.length) this.data[c].set(input[c] ?? input[0], this.fill); else this.data[c].fill(0, this.fill, this.fill + 128);
      this.fill += 128;
      if (this.fill === 4096) { this.port.postMessage({ time: this.time, data: this.data.map((d) => d.slice()) }); this.fill = 0; }
      return true;
    }
  });`;

  function earOf(context) {
    if (ears.has(context)) return ears.get(context);
    // The delay holds the first second back until the recorder behind it is ready, so nothing is lost.
    // It only runs while it leads to the speakers, so it is connected at once, without a sound.
    const ear = context.createGain(),
      hold = context.createDelay(1),
      mute = context.createGain(),
      begun = context.currentTime,
      track = { context, rate: context.sampleRate, born: performance.now(), hold: 1, chunks: [] };
    hold.delayTime.value = 1;
    mute.gain.value = 0;
    connect.call(ear, hold);
    connect.call(hold, mute);
    connect.call(mute, context.destination);
    ears.set(context, ear);
    tracks.push(track);
    context.audioWorklet
      ?.addModule(URL.createObjectURL(new Blob([code], { type: "text/javascript" })))
      .then(() => {
        const recorder = new AudioWorkletNode(context, "ear", { numberOfInputs: 1, outputChannelCount: [2] });
        if (context.currentTime - begun > 0.95)
          (window.__earProblems ??= []).push(
            "This computer was too busy, the beginning of the recording may be missing. Run it again.",
          );
        recorder.port.onmessage = ({ data }) => track.chunks.push(data);
        connect.call(hold, recorder);
        connect.call(recorder, mute);
      })
      .catch((error) => {
        track.error = error.message;
      });
    return ear;
  }
  const live = (node) => node.context instanceof AudioContext;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && live(this))
      connect.call(this, earOf(this.context), rest[0] ?? 0);
    return connect.call(this, to, ...rest);
  };
  AudioNode.prototype.disconnect = function (to, ...rest) {
    if (to instanceof AudioDestinationNode && live(this))
      try {
        disconnect.call(this, earOf(this.context));
      } catch {
        /* was not connected */
      }
    return to === undefined ? disconnect.call(this) : disconnect.call(this, to, ...rest);
  };

  // <audio> and <video>
  const known = new WeakSet();
  let own;
  const media = (el) => {
    if (known.has(el) || !el.captureStream) return;
    known.add(el);
    try {
      own ??= new AudioContext();
      const stream = el.captureStream(),
        gain = own.createGain(),
        volume = () => {
          gain.gain.value = el.muted ? 0 : el.volume;
        };
      connect.call(gain, earOf(own));
      volume();
      el.addEventListener("volumechange", volume);
      const attach = () => {
        if (stream.getAudioTracks().length) connect.call(own.createMediaStreamSource(stream), gain);
      };
      stream.getAudioTracks().length ? attach() : stream.addEventListener("addtrack", attach, { once: true });
    } catch (error) {
      (window.__earProblems ??= []).push(`${el.currentSrc || el.localName}: ${error.message}`);
    }
  };
  const route = AudioContext.prototype.createMediaElementSource;
  AudioContext.prototype.createMediaElementSource = function (el) {
    known.add(el);
    return route.call(this, el);
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    media(this);
    return play.call(this);
  };
  document.addEventListener("playing", (event) => media(event.target), true);
}

/** Notes the moment from which the recording counts. */
export function startRecording() {
  window.__earStart = performance.now();
  for (const t of window.__ears) t.from = t.context.currentTime;
}

/** Seconds since that moment. */
export function sinceStart() {
  return (performance.now() - window.__earStart) / 1000;
}

/** Has everything up to this second arrived? A busy computer delivers late. */
export function heardAll(seconds) {
  return window.__ears.every((t) => {
    if (t.error || t.context.state !== "running") return true;
    const last = t.chunks.at(-1),
      late = t.from === undefined ? (t.born - window.__earStart) / 1000 : 0;
    return !!last && last.time + 4096 / t.rate - t.hold - (t.from ?? 0) + late >= seconds;
  });
}

/** Puts everything heard since then into one recording. */
export function collect(seconds) {
  const tracks = window.__ears.filter((t) => t.chunks.length),
    rate = tracks[0]?.rate ?? 48000,
    length = Math.round(seconds * rate),
    channels = [new Float32Array(length), new Float32Array(length)],
    skipped = [];
  for (const t of tracks) {
    if (t.rate !== rate) {
      skipped.push(`${t.rate} Hz`);
      continue;
    }
    const late = t.from === undefined ? (t.born - window.__earStart) / 1000 : 0;
    for (const { time, data } of t.chunks) {
      const at = Math.round((time - t.hold - (t.from ?? 0) + late) * rate);
      for (const c of [0, 1])
        for (let i = Math.max(0, -at); i < data[c].length && at + i < length; i++)
          channels[c][at + i] += data[c][i];
    }
  }
  window.__sound = { channels, rate };
  return {
    contexts: window.__ears.length,
    heard: tracks.length,
    problems: [
      ...(window.__earProblems ?? []),
      ...window.__ears.filter((t) => t.error).map((t) => t.error),
      ...skipped.map((s) => `A second audio context with ${s} was left out.`),
    ],
  };
}
