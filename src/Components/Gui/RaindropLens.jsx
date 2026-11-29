import { useEffect, useRef } from "react";

/* Raindrop cursor (experimental; HOVER_EFFECT in Gui.jsx switches back to
   the halftone trail).

   One drop of water rides the pointer and refracts whatever is under it:
   the middle magnifies, the edge bends hard, with a slight rainbow fringe,
   the way a drop on a window looks. It stretches along fast moves,
   squashes on a click, and sheds small droplets that evaporate behind it.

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
  const filterRef = useRef(null);

  useEffect(() => {
    const drop = dropRef.current;
    const pool = trailRef.current ? [...trailRef.current.children] : [];
    if (!drop) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (window.matchMedia("(pointer: coarse)").matches) return;

    const refract = canRefract();
    if (refract) {
      filterRef.current?.querySelectorAll("feImage").forEach((n) => n.setAttribute("href", lensMap()));
    }
    const mode = refract ? "is-refract" : "is-plain";
    drop.classList.add(mode);
    pool.forEach((p) => p.classList.add(mode));

    // Pointer target, drawn position, smoothed velocity, click squash.
    let tx = -999;
    let ty = -999;
    let x = tx;
    let y = ty;
    let vx = 0;
    let vy = 0;
    let stretch = 0;
    let press = 0;
    let shown = false;
    let last = 0;
    let frame = 0;
    let travel = 0;
    let next = 0; // pool slot for the next shed droplet
    const live = pool.map(() => ({ t: -1e9, x: 0, y: 0, s: 0 }));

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
      press *= Math.exp(-9 * dt);

      // Stretch along the direction of travel without turning the shine:
      // rotate to the axis, scale, rotate back. A click squashes it wider
      // and shorter.
      const a = Math.atan2(vy, vx);
      const q = 1 - 0.16 * press;
      drop.style.transform =
        `translate3d(${(x - D / 2).toFixed(1)}px, ${(y - D / 2).toFixed(1)}px, 0) ` +
        `rotate(${a}rad) scale(${((1 + stretch) * (2 - q)).toFixed(3)}, ${((1 - stretch * 0.55) * q).toFixed(3)}) rotate(${-a}rad)`;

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
      let busy = false;
      live.forEach((d, i) => {
        const age = (now - d.t) / DROPLET_LIFE;
        const el = pool[i];
        if (age >= 1) {
          if (el.style.opacity !== "0") el.style.opacity = "0";
          return;
        }
        busy = true;
        // Evaporates: shrinks and fades, fastest at the end.
        el.style.opacity = String(1 - age * age * age);
        el.style.transform = `translate3d(${(d.x - D / 2).toFixed(1)}px, ${(d.y - D / 2).toFixed(1)}px, 0) scale(${(d.s * (1 - age * age)).toFixed(3)})`;
      });

      const settled = Math.abs(tx - x) < 0.3 && Math.abs(ty - y) < 0.3 && stretch < 0.002 && press < 0.01;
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
      if (e.pointerType === "touch" || quiet(e)) return;
      press = 1;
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
      </svg>
      <div className="ui-drop-trail" ref={trailRef} aria-hidden="true">
        {Array.from({ length: DROPLETS }, (_, i) => (
          <span key={i} className="ui-drop is-small" style={{ opacity: 0 }} />
        ))}
      </div>
      <span className="ui-drop" ref={dropRef} aria-hidden="true" />
    </>
  );
}
