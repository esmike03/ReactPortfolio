import { useEffect, useRef } from "react";

/* Raindrop cursor (experimental; HOVER_EFFECT in Gui.jsx switches back to
   the halftone trail).

   One drop of water rides the pointer and refracts whatever is under it:
   the middle magnifies, the edge bends hard, with a slight rainbow fringe,
   the way a drop on a window looks. It stretches along fast moves and
   sheds small droplets that evaporate behind it. A click bursts it: it
   pops, splashes a ring of droplets outward that arc down and evaporate,
   and re-forms under the pointer. Trail droplets still around pop too,
   and a water ripple spreads out across the page from the spot.

   The refraction is an SVG displacement filter used as a backdrop-filter,
   which only Chromium browsers run. Elsewhere the drop keeps its shine and
   a light tint but doesn't bend the page. Nothing runs on touch or with
   reduced motion. */

const D = 40; // drop diameter, px (matches .ui-drop in Gui.css)
const MAP = D * 2; // displacement map resolution (2× for a smooth edge)
const SCALE = 22; // displacement strength, px at full deflection
const FOLLOW = 22; // how fast the drop catches the pointer (per second)
const MAX_STRETCH = 0.32;
const SPAWN_EVERY = 40; // px of travel between shed droplets
const DROPLETS = 8;
const DROPLET_LIFE = 1100; // ms
// Burst on click (ms from the click): the drop pops, stays gone a moment,
// then grows back.
const POP_MS = 130;
const REFORM_AT = 380;
const BURST_MS = 680;
const SPLASH = 10; // splash droplets in the pool
const SPLASH_LIFE = 650; // ms
const TRAIL_POP_MS = 150;
// Click ripple: wave rings spreading out over the page, bending it as they
// pass. RIPPLE is the ring's full size (matches .ui-drop-ripple in Gui.css).
const RIPPLE = 300;
const RIPPLE_SCALE = 10; // displacement strength, px
const RIPPLE_MS = 1100;
const RIPPLE_POOL = 4; // two rings per click, so two clicks can overlap
// Each click sends a ring and a smaller, weaker one just behind it.
const RIPPLE_RINGS = [
  { lag: 0, size: 1, amp: 1 },
  { lag: 170, size: 0.7, amp: 0.6 },
];

const easeOutCubic = (t) => 1 - (1 - t) ** 3;
// Overshoots a touch before settling, like surface tension pulling it round.
const easeOutBack = (t) => 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2;

// The lens: each pixel stores where to sample from, as an offset toward the
// centre. Small near the middle (magnifies) and steep at the rim (a dome's
// slope), so the edge pulls in a wide ring of the page, like real water.
let mapUrl = null;
function lensMap() {
  if (mapUrl) return mapUrl;
  const c = document.createElement("canvas");
  c.width = c.height = MAP;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(MAP, MAP);
  const h = MAP / 2;
  for (let y = 0; y < MAP; y++) {
    for (let x = 0; x < MAP; x++) {
      const nx = (x + 0.5 - h) / h;
      const ny = (y + 0.5 - h) / h;
      const r = Math.hypot(nx, ny);
      let dx = 0;
      let dy = 0;
      if (r < 1 && r > 0) {
        const slope = Math.min(1, r / Math.sqrt(1 - r * r * 0.9) / 2.2);
        dx = (-nx / r) * slope;
        dy = (-ny / r) * slope;
      }
      const i = (y * MAP + x) * 4;
      img.data[i] = Math.round(128 + 127 * dx);
      img.data[i + 1] = Math.round(128 + 127 * dy);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  mapUrl = c.toDataURL();
  return mapUrl;
}

// The ripple's map: a wave train near the rim (a crest at the leading edge,
// then a trough and a weaker crest behind it), flat water inside. The page
// shifts along the wave's slope, so each crest reads as a moving lens.
let rippleUrl = null;
function rippleMap() {
  if (rippleUrl) return rippleUrl;
  const N = RIPPLE;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(N, N);
  const h = N / 2;
  const BAND = 0.34; // wave train width, as a fraction of the radius
  const height = (r) => {
    const u = (1 - r) / BAND; // 0 at the leading edge, 1 at the tail
    if (u <= 0 || u >= 1) return 0;
    return Math.sin(u * Math.PI * 3) * (1 - u) ** 1.6 * Math.min(1, u * 5);
  };
  const slope = (r) => (height(r + 0.002) - height(r - 0.002)) / 0.004;
  let peak = 0;
  for (let r = 0; r < 1; r += 0.001) peak = Math.max(peak, Math.abs(slope(r)));
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      const nx = (x + 0.5 - h) / h;
      const ny = (y + 0.5 - h) / h;
      const r = Math.hypot(nx, ny);
      let dx = 0;
      let dy = 0;
      if (r < 1 && r > 0) {
        const k = slope(r) / peak;
        dx = (nx / r) * k;
        dy = (ny / r) * k;
      }
      const i = (y * N + x) * 4;
      img.data[i] = Math.round(128 + 127 * dx);
      img.data[i + 1] = Math.round(128 + 127 * dy);
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  rippleUrl = c.toDataURL();
  return rippleUrl;
}

// Only Chromium applies SVG filters in backdrop-filter.
const canRefract = () =>
  typeof navigator !== "undefined" &&
  !!navigator.userAgentData?.brands?.some((b) => /Chromium/i.test(b.brand));

// One displacement per colour channel, each a touch stronger than the last,
// then recombined: that spread is the rainbow fringe at the rim.
const CHANNELS = [
  { k: 1, m: "1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" },
  { k: 1.05, m: "0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" },
  { k: 1.1, m: "0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" },
];

export default function RaindropLens() {
  const dropRef = useRef(null);
  const trailRef = useRef(null);
  const splashRef = useRef(null);
  const rippleRef = useRef(null);
  const filterRef = useRef(null);

  useEffect(() => {
    const drop = dropRef.current;
    const pool = trailRef.current ? [...trailRef.current.children] : [];
    const splashEls = splashRef.current ? [...splashRef.current.children] : [];
    const rippleEls = rippleRef.current ? [...rippleRef.current.children] : [];
    if (!drop) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;

    const refract = canRefract();
    if (refract) {
      const defs = filterRef.current;
      defs?.querySelectorAll("#ui-drop-lens feImage").forEach((n) => n.setAttribute("href", lensMap()));
      defs?.querySelector("#ui-drop-ripple feImage")?.setAttribute("href", rippleMap());
    }
    const mode = refract ? "is-refract" : "is-plain";
    drop.classList.add(mode);
    pool.forEach((p) => p.classList.add(mode));
    splashEls.forEach((p) => p.classList.add(mode));
    rippleEls.forEach((p) => p.classList.add(mode));

    // Pointer target, drawn position, smoothed velocity, click burst.
    let tx = -999;
    let ty = -999;
    let x = tx;
    let y = ty;
    let vx = 0;
    let vy = 0;
    let stretch = 0;
    let burstAt = -1e9; // time of the last click burst
    let shown = false;
    let last = 0;
    let frame = 0;
    let travel = 0;
    let next = 0; // pool slot for the next shed droplet
    const live = pool.map(() => ({ t: -1e9, x: 0, y: 0, s: 0, pop: -1e9 }));
    // Splash droplets: start point, direction, distance, size.
    const splash = splashEls.map(() => ({ t: -1e9, x: 0, y: 0, dx: 0, dy: 0, s: 0 }));
    // Ripple rings: start time, centre, final size, strength.
    const rings = rippleEls.map(() => ({ t: -1e9, x: 0, y: 0, size: 1, amp: 1 }));
    let nextRing = 0;

    // Put a pool droplet in place, sized as a fraction of a full drop.
    const place = (el, px, py, scale, opacity) => {
      el.style.opacity = String(opacity);
      el.style.transform = `translate3d(${(px - D / 2).toFixed(1)}px, ${(py - D / 2).toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
    };
    const hide = (el) => {
      if (el.style.opacity !== "0") el.style.opacity = "0";
    };

    const show = (on) => {
      if (on === shown) return;
      shown = on;
      drop.classList.toggle("is-on", on);
    };

    const tick = (now) => {
      frame = 0;
      const dt = Math.min(0.05, (now - (last || now)) / 1000 || 0.016);
      last = now;

      const k = 1 - Math.exp(-FOLLOW * dt);
      const px = x;
      const py = y;
      x += (tx - x) * k;
      y += (ty - y) * k;
      vx += ((x - px) / Math.max(dt, 1e-3) - vx) * 0.35;
      vy += ((y - py) / Math.max(dt, 1e-3) - vy) * 0.35;
      const speed = Math.hypot(vx, vy);
      stretch += (Math.min(MAX_STRETCH, speed / 3200) - stretch) * 0.25;

      // Burst: pop (swell and vanish), gone a moment, then grow back.
      const bt = now - burstAt;
      let grow = 1;
      let alpha = null; // null: the class decides (shown / hidden)
      if (bt < BURST_MS) {
        if (bt < POP_MS) {
          const p = bt / POP_MS;
          grow = 1 + 0.55 * p;
          alpha = 1 - p;
        } else if (bt < REFORM_AT) {
          grow = 0.05;
          alpha = 0;
        } else {
          const p = (bt - REFORM_AT) / (BURST_MS - REFORM_AT);
          grow = Math.max(0.05, easeOutBack(p));
          alpha = Math.min(1, p * 2);
        }
      }
      if (alpha === null) {
        if (drop.classList.contains("is-bursting")) {
          drop.classList.remove("is-bursting");
          drop.style.opacity = "";
        }
      } else {
        drop.classList.add("is-bursting");
        drop.style.opacity = shown ? alpha.toFixed(3) : "0";
      }

      // Stretch along the direction of travel without turning the shine:
      // rotate to the axis, scale, rotate back.
      const a = Math.atan2(vy, vx);
      drop.style.transform =
        `translate3d(${(x - D / 2).toFixed(1)}px, ${(y - D / 2).toFixed(1)}px, 0) ` +
        `rotate(${a}rad) scale(${((1 + stretch) * grow).toFixed(3)}, ${((1 - stretch * 0.55) * grow).toFixed(3)}) rotate(${-a}rad)`;

      // Shed a droplet every so often along a quick path.
      travel += Math.hypot(x - px, y - py);
      if (shown && travel > SPAWN_EVERY && speed > 240 && pool.length) {
        travel = 0;
        const d = live[next];
        d.t = now;
        d.x = x + (Math.random() - 0.5) * 12;
        d.y = y + (Math.random() - 0.5) * 12;
        d.s = 0.24 + Math.random() * 0.2;
        next = (next + 1) % pool.length;
      }
      let busy = bt < BURST_MS;
      live.forEach((d, i) => {
        const age = (now - d.t) / DROPLET_LIFE;
        const el = pool[i];
        // Popped only by a click that came after this droplet was shed.
        const pt = d.pop >= d.t ? now - d.pop : -1;
        if (age >= 1 || pt >= TRAIL_POP_MS) return hide(el);
        busy = true;
        const s = d.s * (1 - age * age);
        if (pt >= 0) {
          // Popped by a click: swells a little and is gone.
          const p = pt / TRAIL_POP_MS;
          return place(el, d.x, d.y, s * (1 + 0.6 * p), (1 - age * age * age) * (1 - p));
        }
        // Evaporates: shrinks and fades, fastest at the end.
        place(el, d.x, d.y, s, 1 - age * age * age);
      });
      splash.forEach((d, i) => {
        const age = (now - d.t) / SPLASH_LIFE;
        const el = splashEls[i];
        if (age >= 1) return hide(el);
        busy = true;
        // Flung out fast, slowing, and arcing down a little as it goes.
        const out = easeOutCubic(age);
        place(el, d.x + d.dx * out, d.y + d.dy * out + 22 * age * age, d.s * (1 - age * age), 1 - age * age * age);
      });

      rings.forEach((d, i) => {
        const el = rippleEls[i];
        const age = (now - d.t) / RIPPLE_MS;
        if (age < 0) {
          // The second ring, waiting for its turn.
          busy = true;
          return hide(el);
        }
        if (age >= 1) return hide(el);
        busy = true;
        // Races out, then slows as it spreads; fades over its second half,
        // the way a ripple flattens out.
        const grow = d.size * (0.06 + 0.94 * easeOutCubic(age));
        const fade = age < 0.35 ? 1 : 1 - ((age - 0.35) / 0.65) ** 1.4;
        el.style.opacity = (d.amp * fade).toFixed(3);
        el.style.transform = `translate3d(${(d.x - RIPPLE / 2).toFixed(1)}px, ${(d.y - RIPPLE / 2).toFixed(1)}px, 0) scale(${grow.toFixed(3)})`;
      });

      const settled = Math.abs(tx - x) < 0.3 && Math.abs(ty - y) < 0.3 && stretch < 0.002;
      if (!settled || busy) frame = requestAnimationFrame(tick);
    };
    const start = () => {
      if (!frame) {
        last = 0;
        frame = requestAnimationFrame(tick);
      }
    };

    // Same quiet zones as the halftone trail: over [data-trail-off] (the
    // retro PC, the awards, forms) the real cursor shows and the drop steps
    // aside.
    const quiet = (e) => e.target instanceof Element && e.target.closest("[data-trail-off]") !== null;

    const onMove = (e) => {
      if (e.pointerType === "touch") return;
      const jump = Math.hypot(e.clientX - tx, e.clientY - ty) > 300;
      tx = e.clientX;
      ty = e.clientY;
      if (jump || !shown) {
        // Appear where the pointer is, not slide in from the last spot.
        x = tx;
        y = ty;
        vx = vy = 0;
      }
      show(!quiet(e));
      start();
    };
    const onDown = (e) => {
      if (e.pointerType === "touch" || quiet(e) || !shown) return;
      const now = performance.now();
      burstAt = now;
      // Splash: droplets thrown out all round, uneven like real water.
      const n = splash.length;
      const turn = Math.random() * Math.PI * 2;
      splash.forEach((d, i) => {
        const ang = turn + (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.5;
        const dist = 20 + Math.random() * 34;
        d.t = now;
        d.x = x;
        d.y = y;
        d.dx = Math.cos(ang) * dist;
        d.dy = Math.sin(ang) * dist;
        d.s = 0.16 + Math.random() * 0.22;
      });
      // The ripple, from where the drop was.
      RIPPLE_RINGS.forEach((r) => {
        const d = rings[nextRing];
        if (!d) return;
        d.t = now + r.lag;
        d.x = x;
        d.y = y;
        d.size = r.size;
        d.amp = r.amp;
        nextRing = (nextRing + 1) % rings.length;
      });
      // Trail droplets still around pop too.
      live.forEach((d) => {
        if (now - d.t < DROPLET_LIFE) d.pop = now;
      });
      start();
    };
    const onOut = (e) => {
      if (!e.relatedTarget) show(false); // left the window
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointerout", onOut);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointerout", onOut);
    };
  }, []);

  return (
    <>
      <svg className="ui-drop-defs" width="0" height="0" aria-hidden="true" ref={filterRef}>
        <filter id="ui-drop-lens" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage x="0" y="0" width={D} height={D} preserveAspectRatio="none" result="map" />
          {CHANNELS.map((c, i) => (
            <feDisplacementMap
              key={`d${i}`}
              in="SourceGraphic"
              in2="map"
              scale={SCALE * c.k}
              xChannelSelector="R"
              yChannelSelector="G"
              result={`d${i}`}
            />
          ))}
          {CHANNELS.map((c, i) => (
            <feColorMatrix key={`c${i}`} in={`d${i}`} type="matrix" values={c.m} result={`c${i}`} />
          ))}
          <feBlend in="c0" in2="c1" mode="screen" result="c01" />
          <feBlend in="c01" in2="c2" mode="screen" />
        </filter>
        <filter id="ui-drop-ripple" x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
          <feImage x="0" y="0" width={RIPPLE} height={RIPPLE} preserveAspectRatio="none" result="map" />
          <feDisplacementMap in="SourceGraphic" in2="map" scale={RIPPLE_SCALE} xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </svg>
      <div className="ui-drop-ripples" ref={rippleRef} aria-hidden="true">
        {Array.from({ length: RIPPLE_POOL }, (_, i) => (
          <span key={i} className="ui-drop-ripple" style={{ opacity: 0 }} />
        ))}
      </div>
      <div className="ui-drop-trail" ref={trailRef} aria-hidden="true">
        {Array.from({ length: DROPLETS }, (_, i) => (
          <span key={i} className="ui-drop is-small" style={{ opacity: 0 }} />
        ))}
      </div>
      <div className="ui-drop-splash" ref={splashRef} aria-hidden="true">
        {Array.from({ length: SPLASH }, (_, i) => (
          <span key={i} className="ui-drop is-small" style={{ opacity: 0 }} />
        ))}
      </div>
      <span className="ui-drop" ref={dropRef} aria-hidden="true" />
    </>
  );
}
