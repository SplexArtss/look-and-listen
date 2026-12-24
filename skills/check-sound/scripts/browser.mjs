// Starts an installed Chrome, Edge or Chromium and talks to it directly. No packages needed.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const wait = (ms) => new Promise((done) => setTimeout(done, ms));

function findBrowser() {
  // These variables only say where programs are installed. Nothing else is read from the environment, except CI below.
  const { platform } = process;
  if (process.env.BROWSER_PATH) return process.env.BROWSER_PATH;
  const windows = [process.env.PROGRAMFILES, process.env["PROGRAMFILES(X86)"], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .flatMap((base) =>
      [
        "Google/Chrome/Application/chrome.exe",
        "Microsoft/Edge/Application/msedge.exe",
        "Chromium/Application/chrome.exe",
      ].map((path) => join(base, path)),
    );
  const mac = ["Google Chrome", "Microsoft Edge", "Chromium"].map(
    (name) => `/Applications/${name}.app/Contents/MacOS/${name}`,
  );
  const linux = [
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
    "microsoft-edge",
  ].flatMap((name) => ["/usr/bin/", "/usr/local/bin/", "/snap/bin/"].map((dir) => dir + name));
  const found = (platform === "win32" ? windows : platform === "darwin" ? mac : linux).find(existsSync);
  if (!found) throw new Error("No Chrome, Edge or Chromium found. Set BROWSER_PATH to the program.");
  return found;
}

export async function openBrowser() {
  if (typeof WebSocket === "undefined")
    throw new Error(`This needs Node 22 or newer, you have ${process.version}.`);
  const profile = mkdtempSync(join(tmpdir(), "check-page-"));
  const flags = [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--mute-audio",
    "--hide-scrollbars",
    "--disable-extensions",
    "--autoplay-policy=no-user-gesture-required",
  ];
  if (process.platform === "linux" && (process.getuid?.() === 0 || process.env.CI))
    flags.push("--no-sandbox");
  const program = spawn(findBrowser(), [...flags, "about:blank"], { stdio: "ignore" });
  let failed;
  program.on("error", (error) => {
    failed = error;
  });

  const portFile = join(profile, "DevToolsActivePort");
  let address;
  for (let i = 0; i < 150 && !address; i++) {
    if (failed) throw failed;
    await wait(100);
    try {
      const [port, path] = readFileSync(portFile, "utf8").trim().split("\n");
      if (path) address = `ws://127.0.0.1:${port}${path}`;
    } catch {
      /* not ready yet */
    }
  }
  if (!address) {
    program.kill();
    throw new Error("The browser did not start within 15 seconds.");
  }

  const socket = new WebSocket(address);
  await new Promise((done, fail) => {
    socket.onopen = done;
    socket.onerror = () => fail(new Error("Could not connect to the browser."));
  });
  let lastId = 0;
  const open = new Map(),
    listeners = new Set();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data),
      call = open.get(message.id);
    if (!call) {
      for (const listen of listeners) listen(message);
      return;
    }
    open.delete(message.id);
    clearTimeout(call.timer);
    message.error
      ? call.fail(new Error(`${call.method}: ${message.error.message}`))
      : call.done(message.result);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((done, fail) => {
      const id = ++lastId,
        timer = setTimeout(() => {
          open.delete(id);
          fail(new Error(`${method} took longer than 45 seconds`));
        }, 45000);
      timer.unref(); // after a failure nobody waits for the rest
      open.set(id, { done, fail, method, timer });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });

  /** A fresh tab with its own cookies and storage. */
  async function newPage({ width, height, phone = false }) {
    const { browserContextId } = await send("Target.createBrowserContext");
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) =>
      send(method, params, sessionId).catch((error) => {
        throw /navigated or closed|context was destroyed|cannot find .*context|not attached to an active page/i.test(
          error.message,
        )
          ? new Error("The page moved on to another address while it was being looked at.")
          : error;
      });
    const on = (method, run) => {
      const listen = (m) => {
        if (m.sessionId === sessionId && m.method === method) run(m.params);
      };
      listeners.add(listen);
      return () => listeners.delete(listen);
    };
    await Promise.all([
      call("Page.enable"),
      call("Runtime.enable"),
      call("Network.enable"),
      call("Log.enable"),
      call("Emulation.setFocusEmulationEnabled", { enabled: true }),
      call("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: phone }),
      phone && call("Emulation.setTouchEmulationEnabled", { enabled: true }),
    ]);
    return {
      id: targetId,
      call,
      on,
      wait,
      async go(url) {
        const loaded = new Promise((done) => {
          const end = (ok) => {
              off();
              clearTimeout(timer);
              done(ok);
            },
            off = on("Page.loadEventFired", () => end(true)),
            timer = setTimeout(() => end(false), 20000);
          timer.unref();
        });
        const { errorText } = await call("Page.navigate", { url });
        if (errorText) throw new Error(`Could not open ${url}: ${errorText}`);
        return loaded;
      },
      /** Runs a function inside the page. */
      async run(fn, ...args) {
        const { result, exceptionDetails } = await call("Runtime.evaluate", {
          expression: `(${fn})(...${JSON.stringify(args)})`,
          awaitPromise: true,
          returnByValue: true,
          userGesture: true,
        });
        if (exceptionDetails)
          throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
        return result.value;
      },
      close: () => send("Target.disposeBrowserContext", { browserContextId }).catch(() => {}),
    };
  }

  /** From now on every document needs a yes from `allowed({ id, url, method, main })`, also in new windows and frames. */
  async function guard(allowed) {
    listeners.add(async (m) => {
      if (m.sessionId || m.method !== "Fetch.requestPaused") return;
      const { requestId, frameId: id, request } = m.params;
      let yes = false;
      try {
        const { targetInfos } = await send("Target.getTargets"),
          main = targetInfos.some((t) => t.targetId === id && t.type === "page"); // a window, not a frame in it
        yes = allowed({ id, url: request.url, method: request.method, main });
      } catch {
        /* in doubt, no */
      }
      send(yes ? "Fetch.continueRequest" : "Fetch.failRequest", {
        requestId,
        ...(!yes && { errorReason: "Aborted" }),
      }).catch(() => {});
    });
    await send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" }] });
  }

  async function close() {
    const ended = new Promise((done) => program.once("exit", done));
    send("Browser.close").catch(() => {});
    await Promise.race([ended, wait(4000).then(() => program.kill())]);
    socket.close();
    for (const { timer } of open.values()) clearTimeout(timer);
    try {
      rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    } catch {
      /* the system cleans its temp folder */
    }
  }
  return { newPage, guard, close };
}
