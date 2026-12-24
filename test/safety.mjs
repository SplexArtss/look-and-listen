// check-page must never press buttons on somebody else's page, and never knock on doors in the private network.
import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = process.env.CHECK_PAGE ?? join(import.meta.dirname, "../skills/check-page/scripts/check.mjs");
const run = (...args) =>
  new Promise((done) =>
    execFile(
      process.execPath,
      [script, ...args, "--sizes", "laptop"],
      { encoding: "utf8" },
      (error, out, err) => done({ code: error?.code ?? 0, out, err }),
    ),
  );
const { isPrivate } = await import("../skills/check-page/scripts/links.mjs");
let bad = 0;
const test = (name, ok, note = "") => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` ${note}`}`);
};
const home =
    "127.0.0.1 10.1.2.3 172.31.0.1 192.168.178.1 169.254.169.254 100.100.0.1 0.0.0.0 ::1 fe80::1 fd00::1 ::ffff:127.0.0.1 ::ffff:7f00:1",
  world = "93.184.215.14 172.32.0.1 8.8.8.8 100.128.0.1 2606:4700::1111";
test(
  "knows private addresses",
  home.split(" ").every(isPrivate),
  home
    .split(" ")
    .filter((a) => !isPrivate(a))
    .join(),
);
test("knows public addresses", !world.split(" ").some(isPrivate), world.split(" ").filter(isPrivate).join());
const listen = (host, answer) =>
  new Promise((done, fail) => {
    const hits = [],
      server = createServer((request, response) => {
        hits.push(`${request.method} ${request.url}`);
        answer(request, response);
      });
    server.on("error", fail);
    server.listen(0, host, () =>
      done({ hits, url: `http://${host}:${server.address().port}`, end: () => server.close() }),
    );
  });
const html = (body) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>x</title><meta name="viewport" content="width=device-width"><link rel="icon" href="data:,"></head><body>${body}</body></html>`;

// The router: a device at home. The stranger: a page that is not local (127.0.0.2 plays the internet).
const router = await listen("127.0.0.1", (request, response) => {
  if (request.url === "/away") return response.writeHead(302, { location: `${stranger.url}/` }).end();
  if (request.url === "/panel") {
    response.setHeader("content-type", "text/html");
    return response.end(
      html(
        `<button style="position:fixed;inset:0;width:100%" onclick="fetch('/switched')">Switch off</button>`,
      ),
    );
  }
  response.statusCode = request.url === "/missing" ? 404 : 200;
  response.end("router");
});
let stranger;
try {
  stranger = await listen("127.0.0.2", (request, response) => {
    if (request.url === "/jump") return response.writeHead(302, { location: `${router.url}/jumped` }).end();
    response.setHeader("content-type", "text/html");
    if (request.url === "/frame")
      return response.end(
        html(
          `<button style="position:fixed;inset:0;width:100%" onclick="fetch('/bought-in-frame')">Buy</button>`,
        ),
      );
    response.end(
      html(
        `<button onclick="fetch('/bought')">Buy now</button><p><a href="${router.url}/admin">Admin</a> <a href="/jump">Jump</a></p>`,
      ),
    );
  });
} catch {
  console.log("skip safety, this system has no address 127.0.0.2");
  router.end();
  process.exit(0);
}

const folder = mkdtempSync(join(tmpdir(), "safety-")),
  page = (name, body) => {
    mkdirSync(join(folder, name));
    writeFileSync(join(folder, name, "index.html"), html(body));
    return join(folder, name);
  };
const button = `<button onclick="document.title += 1; this.textContent += '!'">Fine</button>`;
const form = (path, more = "") =>
  `<form action="${stranger.url}/${path}" method="post" ${more}><button>${path}</button></form>`;
const began = Date.now();
// A closed shadow root hides the frame from every script on the page
const secret = `<div role="button" tabindex="0" class="secret" style="width:300px;height:150px"></div><script>
  for (const e of document.querySelectorAll(".secret:not([done])")) {
    e.setAttribute("done", "");
    e.attachShadow({ mode: "closed" }).innerHTML = '<iframe src="${stranger.url}/frame" style="width:300px;height:150px;border:0"></iframe>';
  }</script>`;
const frame = (more) => `<iframe src="${stranger.url}/frame" title="shop" ${more}></iframe>`;
const [atOnce, later, away, awayLinks, covered, hidden, , , neighbour, hover, leaving, links, own] =
  await Promise.all([
    run(page("at-once", `${button}<script>location.href = "${stranger.url}/"</script>`), "--click"),
    run(
      page(
        "later",
        `${button}<script>setTimeout(() => { location.href = "${stranger.url}/" }, 900)</script>`,
      ),
      "--click",
    ),
    run(`${router.url}/away`, "--click"),
    run(`${router.url}/away`, "--links"),
    run(
      page(
        "covered",
        `${button}<div role="button" tabindex="0" style="width:300px">${frame('style="width:300px;height:150px"')}</div>
      ${frame('id="over" style="position:fixed;inset:0;width:100%;height:100%;display:none"')}
      <script>addEventListener("mousemove", () => { document.querySelector("#over").style.display = "block" })</script>`,
      ),
      "--click",
      "--json",
    ),
    run(
      page(
        "hidden",
        `${secret}${button}<div style="height:3000px"></div>${button}${secret}<div style="height:900px"></div>`,
      ),
      "--click",
      "--json",
    ),
    run(page("measured", `${button}<iframe src="${stranger.url}/plain" title="plain"></iframe>`)),
    run(
      page("clicked", `${button}<iframe src="${stranger.url}/with-click" title="with click"></iframe>`),
      "--click",
    ),
    // Another program on the same computer, only the port differs
    run(
      page(
        "neighbour",
        `${secret.replaceAll(`${stranger.url}/frame`, `${router.url}/panel`)}
      <form action="${router.url}/switched-by-form" method="post"><button>Form</button></form>
      <button onclick="window.open('${router.url}/switched-by-window')">Window</button>`,
      ),
      "--click",
      "--json",
    ),
    run(
      page(
        "hover",
        `${button}<script>addEventListener("mousemove", () => { location.href = "${stranger.url}/hover" })</script>`,
      ),
      "--click",
      "--json",
    ),
    run(
      page(
        "leaving",
        `${form("order")}${form("order-window", 'target="_blank"')}${form("order-frame", 'target="inside"')}
      <iframe name="inside" title="inside"></iframe>
      <button onclick="window.open('${stranger.url}/order-popup')">order-popup</button>
      <button onclick="document.querySelector('iframe').src = '${stranger.url}/order-source'">order-source</button>
      <form action="${stranger.url}/order-get" target="inside"><button>order-get</button></form>
      <iframe src="${stranger.url}/embedded" title="embedded"></iframe>`,
      ),
      "--click",
      "--json",
    ),
    run(`${stranger.url}/`, "--links"),
    run(
      page("own", `<a href="${router.url}/there">There</a> <a href="${router.url}/missing">Missing</a>`),
      "--links",
      "--json",
    ),
  ]);
const seconds = (Date.now() - began) / 1000,
  asked = (what) => stranger.hits.filter((h) => h.includes(what)),
  json = (r) => (r.out.startsWith("{") ? JSON.parse(r.out) : { found: [], clicks: {} });

// A page may move on in the middle of the measuring. The results of two pages must not be mixed, and nobody should
// have to read a raw error message because of that.
const moves = (event) => {
  const at = page(
    `moves-on-${event}`,
    `${button}<a href="#x">x</a><p style="margin-top:2000px">End</p><script>addEventListener("${event}", () => { location.href = "second.html" })</script>`,
  );
  writeFileSync(join(at, "second.html"), html(`${button}<a href="#y">y</a><p>The second page</p>`));
  return at;
};
const moving = await Promise.all(["focusin", "scroll"].map((event) => run(moves(event))));
test(
  "a page that moves on is explained and not mixed with the next one",
  moving.every((r) => r.code === 2 && /moved on to .*second\.html/.test(r.err)),
  moving.map((r) => `${r.code} ${r.err}${r.out.slice(0, 200)}`).join(" | "),
);
test("presses nothing after a redirect", !asked("bought").length, stranger.hits.join());
test(
  "stops when the page leads elsewhere",
  [atOnce, away].every((r) => r.code === 2 && r.err.includes("leads to")),
  atOnce.err + atOnce.out + away.err + away.out,
);
// Depending on the speed of the computer it leaves while it is measured or just before the click
test(
  "says so when the page moves on during the check",
  /moved on|leads to|the page was leaving/.test(later.err + later.out),
  later.err + later.out,
);
test(
  "does not press when the page leaves under the mouse",
  json(hover).clicks.pressed === 0 && !asked("hover").length,
  hover.out + hover.err,
);
test(
  "says that it did not press",
  json(hover).found.some((f) => f.kind === "not-tested"),
  hover.out + hover.err,
);
test("sends no form and opens no window elsewhere", !asked("order").length, asked("order").join());
test(
  "such buttons are pressed and not called dead",
  json(leaving).clicks.pressed === 6 && !json(leaving).found.some((f) => f.kind === "dead-button"),
  leaving.out + leaving.err,
);
test("embedded frames still load for the measuring", asked("plain").length > 0, stranger.hits.join());
test(
  "loads nothing from other sites while pressing",
  asked("plain").length === asked("with-click").length,
  `${asked("plain").length} and ${asked("with-click").length}`,
);
test(
  "does not press into frames of other sites",
  json(covered).clicks.pressed === 0,
  covered.out + covered.err,
);
test(
  "leaves other programs on this computer alone",
  json(neighbour).clicks.pressed >= 2 && !router.hits.some((h) => h.includes("switched")),
  router.hits.join() + neighbour.err,
);
test("presses the harmless buttons beside them", json(hidden).clicks.pressed >= 2, hidden.out + hidden.err);
test(
  "a foreign page cannot make it ask private addresses",
  !router.hits.some((h) => /admin|jumped/.test(h)),
  router.hits.join(),
);
test(
  "says that it did not ask",
  [links, awayLinks].every((r) => r.out.includes("private")),
  links.out + links.err + awayLinks.out,
);
test(
  "links on your own page may be local",
  own.out.includes("/missing") && router.hits.includes("HEAD /there"),
  own.out + own.err,
);
test(
  "asks private addresses only with HEAD",
  !router.hits.some((h) => h.startsWith("GET") && !/away|panel|switched/.test(h)),
  router.hits.join(),
);
test("does not hang when it stops", seconds < 40, `${seconds} s`);

router.end();
stranger.end();
rmSync(folder, { recursive: true, force: true });
console.log(bad ? `\n${bad} failed` : "\nall passed");
process.exit(bad ? 1 : 0);
