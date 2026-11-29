/* Site-wide visit counter, shown beside the name in the sidebar. */

async function getJson(url, ms = 6000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, cache: "no-store" });
    const data = await r.json().catch(() => null);
    return { status: r.status, data };
  } finally {
    clearTimeout(timer);
  }
}

/* Visit counter on Abacus (abacus.jasoncameron.dev), a free, keyless
   counter API. Each browser session counts once ("hit"); reloads in the
   same session only read the total ("get"). Local dev never counts, so
   working on the site doesn't inflate the number. A counter that doesn't
   exist yet (before the first real visit) reads as 0. */
const COUNTER_URL = "https://abacus.jasoncameron.dev";
const COUNTER_NS = "earlmike-sarabia-portfolio";
const COUNTER_KEY = "visits";
const SESSION_FLAG = "ui-visit-counted";

let visitPromise = null;
export function lookupVisits() {
  if (visitPromise) return visitPromise;
  const host = window.location.hostname;
  // Local dev, including the dev server opened from a phone on the same
  // network (private 10.x, 172.16–31.x and 192.168.x addresses).
  const isLocal =
    /^(localhost|127\.0\.0\.1|\[::1\])$|\.(localhost|local|test)$/.test(host) ||
    /^(10\.\d+|172\.(1[6-9]|2\d|3[01])|192\.168)\.\d+\.\d+$/.test(host);
  let counted = false;
  try {
    counted = sessionStorage.getItem(SESSION_FLAG) === "1";
  } catch {
    // storage blocked: count the visit anyway
  }
  const mode = isLocal || counted ? "get" : "hit";
  visitPromise = getJson(`${COUNTER_URL}/${mode}/${COUNTER_NS}/${COUNTER_KEY}`)
    .then(({ status, data }) => {
      if (status === 404) return 0;
      if (status !== 200 || typeof data?.value !== "number") return null;
      if (mode === "hit") {
        try {
          sessionStorage.setItem(SESSION_FLAG, "1");
        } catch {
          // fine — worst case a reload counts again
        }
      }
      return data.value;
    })
    .catch(() => null);
  return visitPromise;
}
