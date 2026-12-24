// Asks whether an address exists. A page from the internet must not use this to knock on doors at home.
import { lookup } from "node:dns";
import { request as http } from "node:http";
import { request as https } from "node:https";
import { BlockList, isIP } from "node:net";

const closed = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 3],
])
  closed.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["::", 127],
  ["64:ff9b::", 96],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
])
  closed.addSubnet(address, bits, "ipv6");

/** Is this address part of a private network, or this computer itself? */
export const isPrivate = (address) => closed.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

export class PrivateAddress extends Error {}

/** One request, without following redirects. The address is checked in the moment it is used. */
function once(url, method, open) {
  const host = url.hostname.replace(/^\[|\]$/g, ""),
    refuse = () => new PrivateAddress(`${host} is a private address`);
  return new Promise((done, fail) => {
    if (isIP(host) && isPrivate(host) && !open) return fail(refuse());
    const request = (url.protocol === "https:" ? https : http)(
      url,
      {
        method,
        agent: false,
        headers: { "user-agent": "Mozilla/5.0 (compatible; check-page)" },
        signal: AbortSignal.timeout(10000),
        lookup: (name, options, answer) =>
          lookup(name, { ...options, all: true }, (error, list) => {
            if (error) return answer(error);
            if (!open && list.some((a) => isPrivate(a.address))) return answer(refuse());
            options.all ? answer(null, list) : answer(null, list[0].address, list[0].family);
          }),
      },
      (response) => {
        response.destroy();
        done({ status: response.statusCode, to: response.headers.location });
      },
    );
    request.on("error", fail);
    request.end();
  });
}

/** Follows redirects step by step. Private addresses are only allowed on the host the user's own page links to. */
async function follow(address, method, trusted) {
  const first = new URL(address);
  let url = first;
  for (let step = 0; step < 10; step++) {
    const { status, to } = await once(url, method, trusted && url.hostname === first.hostname);
    if (status < 300 || status > 399 || !to) return status;
    url = new URL(to, url);
    if (!/^https?:$/.test(url.protocol)) return status;
  }
  return 310;
}

/** The answer of a server to a link, for example 200 or 404. `trusted` means that the page is the user's own. */
export async function ask(address, trusted) {
  const status = await follow(address, "HEAD", trusted);
  if (status !== 404 && status !== 410) return status;
  // Some servers do not know HEAD. Asking again with GET could trigger something, so never do it in a private network.
  try {
    return await follow(address, "GET", false);
  } catch (error) {
    if (error instanceof PrivateAddress) return status;
    throw error;
  }
}
