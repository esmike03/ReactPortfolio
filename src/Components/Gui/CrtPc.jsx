import { cloneElement, useEffect, useRef, useState } from "react";

/* A retro CRT computer for the hero's right side. Its screen "scans" the
   visitor and types out what their own browser can tell: public IP and
   rough location (from a free IP lookup), local time, OS, browser, CPU
   threads, memory, GPU, display, network and battery. The case's red LED
   display is a clock.

   The knobs work: one cycles the phosphor colour (white, amber, green),
   the other the brightness. The power button turns the tube off and on
   (and re-runs the scan).

   The only request that leaves the browser is the IP lookup. Nothing
   about the visitor is stored. Browsers that hide a
   value (Firefox and Safari hide memory, network and battery) just show
   fewer lines. */

const TYPE_RATE = 0.11; // characters per ms (~110/s)
const TYPE_DELAY = 900; // ms before the first character (after power-on)
const BUILD_MS = 2100; // wireframe build + first power-on, as timed in Gui.css
const FIRST_TYPE_DELAY = 2000; // first scan starts as the screen warms up
const LABEL_W = 9; // label column, in characters

const MAX_TILT = 12; // extra turn (degrees) with the pointer at the PC's edge

const PHOSPHORS = ["white", "amber", "green"];
const BRIGHTNESS = [0.72, 1, 1.28];

/* ── Network helpers ─────────────────────────────────────────── */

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

// One lookup per page load, shared by every mount. Two free, keyless,
// CORS-enabled services; the second is a fallback if the first is down
// or blocked. Resolves to null if both fail (e.g. an ad blocker).
let ipPromise = null;
function lookupIp() {
  if (ipPromise) return ipPromise;
  const services = [
    [
      "https://get.geojs.io/v1/ip/geo.json",
      (d) => ({ ip: d.ip, city: d.city, region: d.region, cc: d.country_code, isp: d.organization_name }),
    ],
    [
      "https://ipapi.co/json/",
      (d) => ({ ip: d.ip, city: d.city, region: d.region, cc: d.country_code, isp: d.org }),
    ],
  ];
  ipPromise = (async () => {
    for (const [url, pick] of services) {
      try {
        const { status, data } = await getJson(url);
        if (status === 200 && data?.ip && !data.error) return pick(data);
      } catch {
        // try the next service
      }
    }
    return null;
  })();
  return ipPromise;
}

/* ── Device details ──────────────────────────────────────────── */

// "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Laptop GPU (0x00002520) Direct3D11
// vs_5_0 ps_5_0, D3D11)" → "NVIDIA GeForce RTX 3060 Laptop GPU"
function cleanGpu(raw) {
  if (!raw) return null;
  let s = String(raw);
  if (/^ANGLE \(/.test(s)) {
    const parts = s.replace(/^ANGLE \(/, "").replace(/\)$/, "").split(", ");
    s = parts.length > 1 ? parts[1] : parts[0];
  }
  return (
    s
      .replace(/ANGLE Metal Renderer:\s*/i, "")
      .replace(/\s*\(0x[0-9a-f]+\)/gi, "")
      .replace(/\s+(Direct3D|OpenGL|Vulkan|vs_\d|ps_\d).*$/i, "")
      .replace(/\((R|TM)\)/gi, "")
      .replace(/\/PCIe\/SSE2/i, "")
      .replace(/\s+/g, " ")
      .trim() || null
  );
}

function readGpu() {
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (!gl) return null;
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    const raw = gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return cleanGpu(raw);
  } catch {
    return null;
  }
}

const trimNum = (n) => String(Math.round(n * 100) / 100);

// What can be read straight away, without waiting on anything.
function readSync() {
  const nav = navigator;
  const conn = nav.connection;
  const mem = nav.deviceMemory;
  return {
    cpu: nav.hardwareConcurrency ? `${nav.hardwareConcurrency} threads` : null,
    // Browsers cap this (usually at 8), so the top value means "at least".
    mem: mem ? `${mem} GB${mem >= 8 ? "+" : ""}` : null,
    gpu: readGpu(),
    display: `${screen.width}×${screen.height} @${trimNum(window.devicePixelRatio || 1)}x`,
    net: conn?.effectiveType
      ? `${conn.effectiveType.toUpperCase()}${conn.downlink ? ` · ~${trimNum(conn.downlink)} Mbps` : ""}`
      : null,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
  };
}

function uaFallback(ua) {
  let os = "Unknown";
  let m;
  if (/Windows NT 10/.test(ua)) os = "Windows 10/11";
  else if (/Windows/.test(ua)) os = "Windows";
  else if ((m = /(?:iPhone|iPad).*? OS (\d+)[_.](\d+)/.exec(ua))) os = `iOS ${m[1]}.${m[2]}`;
  else if ((m = /Android ([\d.]+)/.exec(ua))) os = `Android ${m[1]}`;
  else if (/Mac OS X/.test(ua)) os = "macOS";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Linux/.test(ua)) os = "Linux";

  const names = { Edg: "Edge", OPR: "Opera", Firefox: "Firefox", FxiOS: "Firefox", CriOS: "Chrome", Chrome: "Chrome", Version: "Safari" };
  m = /(Edg|OPR|FxiOS|CriOS|Firefox|Chrome|Version)\/(\d+)/.exec(ua);
  const browser = m ? `${names[m[1]]} ${m[2]}` : null;
  return { os, browser };
}

// OS, architecture and browser. Chromium browsers expose exact values
// (and the only way to tell Windows 11 from 10); others fall back to the
// user-agent string.
async function readPlatform() {
  const fb = uaFallback(navigator.userAgent);
  const uad = navigator.userAgentData;
  if (!uad?.getHighEntropyValues) return fb;
  try {
    const h = await uad.getHighEntropyValues(["platformVersion", "architecture", "bitness", "fullVersionList"]);
    const major = parseInt(h.platformVersion, 10);
    let os = fb.os;
    if (uad.platform === "Windows") os = major >= 13 ? "Windows 11" : "Windows 10";
    else if (uad.platform === "macOS" && h.platformVersion) os = `macOS ${h.platformVersion.split(".").slice(0, 2).join(".")}`;
    else if (uad.platform === "Android" && h.platformVersion) os = `Android ${h.platformVersion.split(".")[0]}`;
    else if (uad.platform) os = uad.platform;
    if (h.architecture) os += ` · ${h.architecture === "arm" ? "ARM" : "x86"}${h.bitness ? `-${h.bitness}` : ""}`;

    const list = h.fullVersionList?.length ? h.fullVersionList : uad.brands || [];
    const real = list.filter((b) => !/Not.?A.?Brand/i.test(b.brand));
    const b = real.find((x) => !/^Chromium$/i.test(x.brand)) || real[0];
    const browser = b ? `${b.brand.replace(/^Google /, "").replace(/^Microsoft /, "")} ${b.version.split(".")[0]}` : fb.browser;
    return { os, browser };
  } catch {
    return fb;
  }
}

async function readBattery() {
  try {
    if (!navigator.getBattery) return null;
    const b = await navigator.getBattery();
    // Desktops without a battery report a permanent 100% on charge; skip it.
    if (b.level === 1 && b.charging && b.chargingTime === 0) return null;
    return `${Math.round(b.level * 100)}%${b.charging ? " · charging" : ""}`;
  } catch {
    return null;
  }
}

/* ── Wireframe ───────────────────────────────────────────────── */

/* The outline that draws itself before the PC fills in (and un-draws
   when it's hidden). Traced from the real layout: units are % of the PC's
   width, the same cqw the CSS uses, so it lines up at any size. --i sets
   each stroke's turn in the build. It sits in the same 3D pose as the PC
   and follows the pointer with it, so it outlines boxes, not a flat
   front: the front face, the back of the shell, tube and case, and the
   edges running back between them. */
const H = 104.67; // PC height in those units

// How far back each part reaches, in the same units. Keep these in step
// with the depth slices in Gui.css (count × --step, plus --z0).
const DEPTH = { shell: 14, tube: 52.4, case: 49.4 };
const WIRE = [
  // Shells
  { i: 0, el: <rect x="5" y="3.8" width="90" height="81.27" rx="4.4" /> },
  { i: 1, el: <rect x="0" y="87.67" width="100" height="17" rx="2.2" /> },
  { i: 3, el: <rect x="32" y="85.07" width="36" height="2.6" rx="0.6" /> },
  // Bezel and tube
  { i: 4, el: <rect x="9.4" y="8.2" width="81.2" height="66.88" rx="4" /> },
  { i: 5, el: <rect x="11.8" y="10.6" width="76.41" height="62.08" rx="5.35" ry="5.6" /> },
  // Case front
  { i: 6, el: <rect x="4" y="90.77" width="33.12" height="4.8" rx="0.8" /> },
  { i: 7, el: <rect x="4" y="96.77" width="33.12" height="4.8" rx="0.8" /> },
  { i: 8, el: <rect x="40.52" y="91.67" width="37.33" height="9" rx="0.6" /> },
  { i: 9, el: <rect x="81.24" y="91.31" width="14.76" height="5.8" rx="0.8" /> },
  // Chin
  { i: 10, el: <rect x="29.56" y="78.27" width="41.05" height="3.6" rx="0.6" /> },
  { i: 11, el: <circle cx="74.8" cy="80.07" r="1.8" /> },
  { i: 12, el: <circle cx="80.21" cy="80.07" r="1.8" /> },
  { i: 13, el: <rect x="84.4" y="77.47" width="5.2" height="5.2" rx="1.1" /> },
  { i: 13, el: <circle cx="7.35" cy="6.15" r="0.75" /> },
  { i: 13, el: <circle cx="92.65" cy="6.15" r="0.75" /> },
  // Small parts: slots, latch, eject, badge stripes
  { i: 14, el: <path d="M5.8 93.17H29.13M5.8 99.17H28.13" /> },
  { i: 15, el: <rect x="30.72" y="92.17" width="4.6" height="2" rx="0.5" /> },
  { i: 15, el: <rect x="32.52" y="98.42" width="2.8" height="1.5" rx="0.4" /> },
  { i: 15, el: <path d="M10.4 78.9H14M10.4 79.7H14M10.4 80.5H14M10.4 81.3H14" /> },
  // Placeholder "text" lines on the tube
  { i: 16, el: <path d="M17 19H58M17 25H72M17 29.5H64M17 34H69M17 38.5H55M17 43H74M17 47.5H61M17 52H67M17 56.5H52M17 64H46" /> },
];
// Construction guides: long dashed lines along the main edges that sweep
// in first and fade once the shapes are drawn.
const GUIDES = [
  "M-8 3.8H108",
  "M-8 85.07H108",
  "M-8 87.67H108",
  "M-8 104.67H108",
  "M5 -6V112",
  "M95 -6V112",
  "M50 -6V112",
];

// Back outlines: the shell's back plate, the end of the tapered tube
// (its slices shrink toward 50% 15% of the tube's box), and the case.
const BACKS = [
  { z: DEPTH.shell, i: 2, el: <rect x="5" y="3.8" width="90" height="81.27" rx="4.4" /> },
  { z: DEPTH.tube, i: 4, el: <rect x="8.01" y="7.05" width="83.97" height="64" rx="7.7" /> },
  { z: DEPTH.case, i: 3, el: <rect x="0" y="87.67" width="100" height="17" rx="2.2" /> },
];
// Edges running straight back from the front: [x, y, depth].
const EDGES = [
  [9.4, 3.8, DEPTH.shell],
  [90.6, 3.8, DEPTH.shell],
  [95, 8.2, DEPTH.shell],
  [95, 80.7, DEPTH.shell],
  [5, 8.2, DEPTH.shell],
  [2.2, 87.67, DEPTH.case],
  [97.8, 87.67, DEPTH.case],
  [100, 89.9, DEPTH.case],
  [100, 102.5, DEPTH.case],
  [0, 89.9, DEPTH.case],
];

const outline = (el, key, i) => (
  <g key={key} style={{ "--i": i }}>
    {cloneElement(el, { pathLength: 1 })}
  </g>
);

function Wireframe() {
  const svg = (className, children, z = 0, key) => (
    <svg
      key={key}
      className={`ui-crt-wire-svg ${className}`}
      viewBox={`0 0 100 ${H}`}
      preserveAspectRatio="none"
      style={z ? { transform: `translateZ(-${z}cqw)` } : undefined}
    >
      {children}
    </svg>
  );
  return (
    <div className="ui-crt-wire" aria-hidden="true">
      <div className="ui-crt-wire-rig">
        {BACKS.map((b, n) => svg("is-back", <g className="ui-crt-strokes">{outline(b.el, n, b.i)}</g>, b.z, n))}
        {EDGES.map(([x, y, d], n) => (
          <i
            key={n}
            className="ui-crt-edge"
            style={{ left: `${x}%`, top: `${(y / H) * 100}%`, "--d": `${d}cqw`, "--i": n }}
          />
        ))}
        {svg(
          "is-front",
          <>
            <g className="ui-crt-guides">
              {GUIDES.map((d, n) => (
                <path key={d} d={d} style={{ "--i": n }} />
              ))}
            </g>
            <g className="ui-crt-strokes">{WIRE.map((w, n) => outline(w.el, n, w.i))}</g>
          </>,
        )}
      </div>
    </div>
  );
}

/* ── 3D depth ────────────────────────────────────────────────── */

/* Depth for a part of the PC: copies of its outline stacked behind it in
   3D, like slices of a loaf. Seen at an angle their edges join into solid
   sides, and each slice's border colours the face that shows (light top,
   darker sides), so rounded corners stay rounded all the way back. The
   spacing and taper come from CSS (--step, --z0, --taper-x/-y). */
function Depth({ n, className = "" }) {
  return (
    <span className={`ui-crt-depth ${className}`} aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} style={{ "--i": i + 1 }} />
      ))}
    </span>
  );
}

/* ── Component ───────────────────────────────────────────────── */

const PENDING = Symbol("pending");
const MISSING = Symbol("missing");

const clock = (tz) => {
  try {
    return new Date().toLocaleTimeString("en-GB", { timeZone: tz || undefined, hour12: false });
  } catch {
    return new Date().toLocaleTimeString("en-GB", { hour12: false });
  }
};

const readPref = (key, list, fallback) => {
  try {
    const v = localStorage.getItem(key);
    return list.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
};
const savePref = (key, v) => {
  try {
    localStorage.setItem(key, v);
  } catch {
    // not saved — only a convenience
  }
};

export default function CrtPc({ leaving = false }) {
  const [specs, setSpecs] = useState(null);
  const [platform, setPlatform] = useState(null);
  const [battery, setBattery] = useState(PENDING);
  const [ip, setIp] = useState(PENDING);
  const [time, setTime] = useState(() => clock());
  const [power, setPower] = useState(true);
  const [run, setRun] = useState(0); // bumps on every power-on → retype
  const [typed, setTyped] = useState(0);
  const [phosphor, setPhosphor] = useState(() => readPref("ui-crt-phosphor", PHOSPHORS, "white"));
  const [bright, setBright] = useState(1); // index into BRIGHTNESS
  const [reduced] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const totalRef = useRef(0);
  const figRef = useRef(null);

  // Turn with the pointer, the way the résumé sheet tilts: written
  // straight to CSS variables (no render per mousemove), once a frame at
  // most. Mouse and pen only, so a finger scrolling past doesn't wobble it.
  useEffect(() => {
    const el = figRef.current;
    if (!el || reduced) return;
    let frame = 0;
    let px = 0;
    let py = 0;
    const apply = () => {
      frame = 0;
      el.style.setProperty("--rx", `${(-py * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--ry", `${(px * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--gx", `${((1 - px) * 50).toFixed(1)}%`);
      el.style.setProperty("--gy", `${((1 - py) * 50).toFixed(1)}%`);
    };
    const onMove = (e) => {
      if (e.pointerType === "touch") return;
      const r = el.getBoundingClientRect();
      // −1 … 1 across the PC, from its centre.
      px = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
      py = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height) * 2 - 1));
      el.classList.add("is-tilting");
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      el.classList.remove("is-tilting");
      el.style.setProperty("--rx", "0deg");
      el.style.setProperty("--ry", "0deg");
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [reduced]);

  // Done building: from here on a power-on starts at once, not after the
  // wireframe (see .is-built in Gui.css).
  const [built, setBuilt] = useState(reduced);
  useEffect(() => {
    if (built) return;
    const t = setTimeout(() => setBuilt(true), BUILD_MS);
    return () => clearTimeout(t);
  }, [built]);

  // Gather everything once. The WebGL probe waits a tick so it never
  // delays the first paint.
  useEffect(() => {
    let dead = false;
    const t = setTimeout(() => !dead && setSpecs(readSync()), 0);
    readPlatform().then((p) => !dead && setPlatform(p));
    readBattery().then((b) => !dead && setBattery(b ?? MISSING));
    lookupIp().then((d) => !dead && setIp(d ?? MISSING));
    return () => {
      dead = true;
      clearTimeout(t);
    };
  }, []);

  // Live clock in the visitor's own time zone.
  useEffect(() => {
    if (!power) return;
    const tz = specs?.tz;
    const id = setInterval(() => setTime(clock(tz)), 1000);
    return () => clearInterval(id);
  }, [power, specs?.tz]);

  // Typewriter: time-based, so a slow frame never slows the text down.
  useEffect(() => {
    if (!power || reduced) return;
    let raf = 0;
    // The first scan waits for the wireframe build and the power-on.
    const t0 = performance.now() + (run === 0 ? FIRST_TYPE_DELAY : TYPE_DELAY);
    const tick = (now) => {
      const n = Math.max(0, Math.floor((now - t0) * TYPE_RATE));
      setTyped(n);
      if (n <= totalRef.current) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [power, run, reduced]);

  const togglePower = () => {
    if (power) {
      setPower(false);
    } else {
      setTyped(0);
      setRun((r) => r + 1);
      setPower(true);
    }
  };
  const cyclePhosphor = () => {
    const next = PHOSPHORS[(PHOSPHORS.indexOf(phosphor) + 1) % PHOSPHORS.length];
    setPhosphor(next);
    savePref("ui-crt-phosphor", next);
  };
  const cycleBright = () => setBright((b) => (b + 1) % BRIGHTNESS.length);

  // ── Screen lines ─────────────────────────────────────────
  const val = (v) => (v === undefined ? PENDING : v === null ? MISSING : v);
  const hasIp = ip !== PENDING && ip !== MISSING;
  const fromIp = (pick) => (hasIp ? pick(ip) || MISSING : ip);
  const place = fromIp((d) =>
    [d.city, d.region !== d.city ? d.region : null, d.cc].filter(Boolean).join(", "),
  );

  const rows = [
    { kind: "head", text: "EMS-BIOS v2.6 · MEM 640K OK" },
    { kind: "rule" },
    { label: "IP", value: fromIp((d) => d.ip) },
    { label: "LOCATION", value: place },
    { label: "ISP", value: fromIp((d) => d.isp) },
    { label: "LOCAL", value: specs ? `${time}${specs.tz ? ` · ${specs.tz}` : ""}` : PENDING },
    { label: "OS", value: platform ? platform.os : PENDING },
    { label: "BROWSER", value: platform ? val(platform.browser) : PENDING },
    { label: "CPU", value: specs ? val(specs.cpu) : PENDING, optional: true },
    { label: "MEMORY", value: specs ? val(specs.mem) : PENDING, optional: true },
    { label: "GPU", value: specs ? val(specs.gpu) : PENDING, optional: true },
    { label: "DISPLAY", value: specs ? specs.display : PENDING },
    { label: "NETWORK", value: specs ? val(specs.net) : PENDING, optional: true },
    { label: "BATTERY", value: battery, optional: true },
  ].filter((r) => !(r.optional && r.value === MISSING));

  const city = hasIp ? ip.city : null;
  rows.push({ kind: "rule" }, { kind: "prompt", text: `> hello, ${city ? city.toLowerCase() : "visitor"}` });

  // Character budget per row (pending values type as a fixed placeholder).
  const shownValue = (v) => (v === PENDING ? "scanning…" : v === MISSING ? "hidden" : String(v));
  const lengths = rows.map((r) =>
    r.kind === "rule" ? 4 : r.text ? r.text.length : LABEL_W + shownValue(r.value).length,
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  useEffect(() => {
    totalRef.current = total;
  });

  const budget = reduced ? Infinity : typed;
  const done = budget >= total;
  let offset = 0;
  let cursorRow = -1;

  const lines = rows.map((r, i) => {
    const len = lengths[i];
    const visible = Math.max(0, Math.min(len, budget - offset));
    if (cursorRow < 0 && visible < len) cursorRow = i;
    offset += len;
    if (visible === 0) {
      return <div key={i} className={r.kind === "rule" ? "ui-crt-rule is-empty" : "ui-crt-line is-empty"} />;
    }
    if (r.kind === "rule") return <div key={i} className="ui-crt-rule" />;
    if (r.text) {
      return (
        <div key={i} className={`ui-crt-line ui-crt-${r.kind}`}>
          {r.text.slice(0, visible)}
          {r.kind === "prompt" && done && <span className="ui-crt-cursor" />}
        </div>
      );
    }
    const label = r.label.padEnd(LABEL_W, " ").slice(0, Math.min(LABEL_W, visible));
    const text = shownValue(r.value);
    const valueVisible = text.slice(0, Math.max(0, visible - LABEL_W));
    const state = r.value === PENDING ? " is-pending" : r.value === MISSING ? " is-missing" : "";
    return (
      <div key={i} className="ui-crt-line">
        <span className="ui-crt-label">{label}</span>
        <span className={`ui-crt-value${state}`} title={visible >= len ? text : undefined}>
          {valueVisible}
        </span>
        {i === cursorRow && <span className="ui-crt-cursor" />}
      </div>
    );
  });

  // Case LED display: the visitor's local time, HH:MM.
  const digits = time.slice(0, 5);

  return (
    <figure
      ref={figRef}
      className={`ui-crt${built ? " is-built" : ""}${leaving ? " is-leaving" : ""}`}
      style={{ "--crt-bright": BRIGHTNESS[bright] }}
      data-phosphor={phosphor}
      // The real cursor shows over the PC (Gui.css), so the dot trail
      // stands down here rather than doubling it.
      data-trail-off
      aria-label="Retro computer showing details about your visit"
    >
      {!reduced && <Wireframe />}
      <div className="ui-crt-body">
        {/* The rig holds the PC in real 3D; the body around it only clips
            for the build animation (a clip would flatten the 3D). */}
        <div className="ui-crt-rig">
          <span className="ui-crt-floor" aria-hidden="true" />
          {/* Holds the old flat housing's space; the 3D tube replaced it. */}
          <div className="ui-crt-hood" aria-hidden="true" />
          <div className="ui-crt-monitor">
            <Depth n={10} className="is-shell" />
            <Depth n={24} className="is-tube" />
            <i className="ui-crt-screw is-tl" aria-hidden="true" />
            <i className="ui-crt-screw is-tr" aria-hidden="true" />
            <div className="ui-crt-bezel">
              <div className={`ui-crt-screen ${power ? "is-on" : "is-off"}`}>
                <div className="ui-crt-glass">{power && lines}</div>
                <span className="ui-crt-scan" aria-hidden="true" />
                <span className="ui-crt-glare" aria-hidden="true" />
                <span className="ui-crt-sheen" aria-hidden="true" />
              </div>
            </div>
            <div className="ui-crt-chin">
              <span className="ui-crt-badge" aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </span>
              <span className="ui-crt-brand">EMS·86</span>
              <span className="ui-crt-speaker" aria-hidden="true" />
              <span className="ui-crt-knobs">
                <button
                  type="button"
                  className="ui-crt-knob"
                  style={{ "--turn": `${(PHOSPHORS.indexOf(phosphor) - 1) * 70}deg` }}
                  onClick={cyclePhosphor}
                  aria-label={`Screen colour: ${phosphor}. Change colour`}
                  title="Colour"
                />
                <button
                  type="button"
                  className="ui-crt-knob"
                  style={{ "--turn": `${(bright - 1) * 70}deg` }}
                  onClick={cycleBright}
                  aria-label="Change screen brightness"
                  title="Brightness"
                />
              </span>
              <button
                type="button"
                className={`ui-crt-power${power ? " is-on" : ""}`}
                onClick={togglePower}
                aria-pressed={power}
                aria-label={power ? "Turn the screen off" : "Turn the screen on and rescan"}
                title={power ? "Power off" : "Power on"}
              >
                <span className="ui-crt-led" />
              </button>
            </div>
          </div>
          <div className="ui-crt-neck" aria-hidden="true">
            <Depth n={8} />
          </div>
          <div className="ui-crt-case">
            <Depth n={26} className="is-case" />
            <span className="ui-crt-bays" aria-hidden="true">
              <span className="ui-crt-bay is-525">
                <span className="ui-crt-slot" />
                <span className="ui-crt-latch" />
              </span>
              <span className="ui-crt-bay is-35">
                <span className="ui-crt-slot" />
                <span className={`ui-crt-hdd${ip === PENDING && power ? " is-busy" : ""}`} />
                <span className="ui-crt-eject" />
              </span>
            </span>
            <span className="ui-crt-grille" aria-hidden="true" />
            <span className="ui-crt-panel">
              <span className="ui-crt-seg" title="Your local time">
                <span className="ui-crt-seg-ghost" aria-hidden="true">
                  88:88
                </span>
                <span className="ui-crt-seg-num">{digits}</span>
              </span>
              <span className="ui-crt-turbo" aria-hidden="true">
                <i />
                TURBO
              </span>
            </span>
          </div>
        </div>
      </div>
    </figure>
  );
}
