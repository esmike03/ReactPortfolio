import { useEffect, useRef } from "react";

/* Halftone cursor trail, with a splash on click and a dot ripple when the
   light/dark theme switches.

   Same idea as the contributions field: a fixed grid of dots in one ink, where
   size carries the value. Here the value is "how recently did something happen
   near this dot" — the pointer passing by, or a click sending a ring outward.
   The grid is anchored to absolute viewport coordinates, not to the pointer:
   dots must sit still and only change size, or the field shimmers like static
   instead of reading as printed halftone. */

const SPACING = 13; // grid pitch, px
const REACH = 64; // how far from a sample a dot still lifts
const LIFE = 620; // ms a sample keeps any weight
const MAX_SAMPLES = 22;
// Absolute, not a fraction of SPACING: the pitch sets how tight the gaps are
// and the radius sets how fine the dots are — tuning one shouldn't drag the
// other along.
const MAX_R = 2.5;
// Over [data-trail-off] elements the trail is suppressed; dots fade out over
// this many px approaching one rather than stopping at a hard line.
const QUIET_FEATHER = 28;

const SPLASH_LIFE = 1300; // ms for a click ring to travel and die
const SPLASH_R = 190; // px the ring reaches by the end
const BAND = 36; // thickness of the ring's leading edge
const SPLASH_DOT = 2.9; // wave dots run a shade heavier than trail dots
const MAX_SPLASH = 4; // impatient clicking shouldn't stack up work
// A single ring. The echo that used to chase it read as a bigger event than a
// click deserves. `lag` is how far into the splash's life a ring sets off.
const RINGS = [{ lag: 0, amp: 0.85 }];

// Theme-switch ripple: dot rings that sweep the whole screen in step with the
// reveal circle in Gui.jsx. The lead ring rides the circle's edge, the others
// are fading echoes. Dots take aurora colours by angle so they read on both
// the outgoing and the incoming theme.
const WAVE_BAND = 40;
const WAVE_DOT = 2.3; // kept light — a shimmer on the edge, not a stripe
// Halftone edge: dots in the incoming theme's background colour, solid at
// the reveal circle and shrinking to nothing EDGE_BAND px outside it, so the
// new theme fades into the old one as a printed gradient, not a hard line.
const EDGE_BAND = 120;
const EDGE_FULL = SPACING * 0.72; // just over half the cell diagonal: no gaps
const WAVE_RINGS = [
  { delay: 0, amp: 1 },
  { delay: 140, amp: 0.55 },
  { delay: 280, amp: 0.3 },
];
const WAVE_TAIL = WAVE_RINGS[WAVE_RINGS.length - 1].delay;
const AURORA = [
  [47, 158, 143],
  [79, 111, 216],
  [138, 92, 214],
  [208, 86, 154],
];
// Pre-built fills around the colour wheel, so a dot only picks a string.
const AURORA_STEPS = 32;
const AURORA_FILLS = Array.from({ length: AURORA_STEPS }, (_, i) => {
  const u = (i / AURORA_STEPS) * AURORA.length;
  const a = AURORA[Math.floor(u) % AURORA.length];
  const b = AURORA[(Math.floor(u) + 1) % AURORA.length];
  const k = u - Math.floor(u);
  return `rgb(${a.map((c, j) => Math.round(c + (b[j] - c) * k)).join(", ")})`;
});

/* CSS cubic-bezier() as a function of time, so the lead ring can follow the
   reveal's clip-path curve exactly. Newton steps on x, then read y. */
const cubicBezier = (x1, y1, x2, y2) => {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  return (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const d = ((ax * s + bx) * s + cx) * s - t;
      if (Math.abs(d) < 1e-4) break;
      const dv = (3 * ax * s + 2 * bx) * s + cx;
      if (Math.abs(dv) < 1e-6) break;
      s = Math.min(1, Math.max(0, s - d / dv));
    }
    return ((ay * s + by) * s + cy) * s;
  };
};
const revealEase = cubicBezier(0.65, 0, 0.25, 1); // keep in sync with Gui.jsx

const TAU = Math.PI * 2;

const rgb = (s) => (s.match(/[\d.]+/g) || [0, 0, 0]).slice(0, 3).map(Number);

// `pointerFx={false}` keeps the theme ripple but drops the dots that follow
// the pointer and the click splash (another pointer effect has taken over).
export default function HalftoneTrail({ pointerFx = true }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Unwelcome when motion has been turned down — nothing runs at all.
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    // The trail and click splash follow the hand — pointless without one, so
    // on touch only the theme ripple runs.
    const coarse = window.matchMedia("(pointer: coarse)").matches;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Only now, with the field confirmed running, is it safe to take the system
    // cursor away — the dots at the pointer are what stand in for it. On touch
    // or reduced motion the real cursor stays.
    if (!coarse) document.documentElement.dataset.cursorHidden = "1";

    const trail = []; // { x, y, t, w } in viewport px
    const splash = []; // { x, y, t, r, f }
    const waves = []; // { x, y, t, R, dur } — theme-switch ripples
    let width = 0;
    let height = 0;
    let frame = 0;
    // The page's ink, read from the canvas's CSS `color` so it follows the
    // theme. One colour everywhere — the trail doesn't tint over elements.
    let ink = "rgb(52, 51, 59)";

    const readColors = () => {
      const c = rgb(getComputedStyle(canvas).color || "");
      ink = `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
    };

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    /* Visit every grid cell inside the ring between radii rIn and rOut around
       (cx, cy), clipped to the viewport. Each row is solved for the one or
       two x-spans the ring crosses, so the empty middle is never scanned —
       the difference between a few thousand cells and the whole screen. */
    const forAnnulus = (cx, cy, rIn, rOut, fn) => {
      if (rOut <= 0) return;
      const ri2 = rIn > 0 ? rIn * rIn : 0;
      const ro2 = rOut * rOut;
      const span = (a, b, y, dy) => {
        const xa = Math.max(0, Math.ceil(a / SPACING) * SPACING);
        const xb = Math.min(width, b);
        for (let x = xa; x <= xb; x += SPACING) {
          const dx = x - cx;
          fn(x, y, dx * dx + dy * dy, dx, dy);
        }
      };
      const ya = Math.max(0, Math.ceil((cy - rOut) / SPACING) * SPACING);
      const yb = Math.min(height, cy + rOut);
      for (let y = ya; y <= yb; y += SPACING) {
        const dy = y - cy;
        const dy2 = dy * dy;
        if (dy2 > ro2) continue;
        const xo = Math.sqrt(ro2 - dy2);
        if (dy2 >= ri2) {
          span(cx - xo, cx + xo, y, dy); // row passes outside the hole
        } else {
          const xi = Math.sqrt(ri2 - dy2);
          span(cx - xo, cx - xi, y, dy);
          span(cx + xi, cx + xo, y, dy);
        }
      }
    };
    const ringPaths = new Array(AURORA_STEPS).fill(null);

    const draw = () => {
      frame = 0;
      const now = performance.now();

      // Lock each ripple to its reveal animation's own clock while that runs,
      // so the halftone edge can't drift a frame off the clip. Once the view
      // transition ends the animation is gone and the last sync carries on
      // (the echo rings outlive it).
      for (const w of waves) {
        const ct = w.anim && w.anim.playState === "running" ? w.anim.currentTime : null;
        if (typeof ct === "number") w.t = now - ct;
      }

      while (trail.length && now - trail[0].t > LIFE) trail.shift();
      while (splash.length && now - splash[0].t > SPLASH_LIFE) splash.shift();
      while (waves.length && now - waves[0].t > waves[0].dur + WAVE_TAIL) waves.shift();

      ctx.clearRect(0, 0, width, height);
      // Loop stops until next input.
      if (!trail.length && !splash.length && !waves.length) return;

      // Age everything once per frame instead of once per dot, and grow the
      // box as we go so we only visit cells something can actually reach.
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const stretch = (x, y, r) => {
        if (x - r < minX) minX = x - r;
        if (x + r > maxX) maxX = x + r;
        if (y - r < minY) minY = y - r;
        if (y + r > maxY) maxY = y + r;
      };

      // The trail keeps its own box: a click's ring can cover most of the
      // screen, and running the trail's samples over all of those cells would
      // be almost entirely wasted work.
      let tMinX = Infinity;
      let tMinY = Infinity;
      let tMaxX = -Infinity;
      let tMaxY = -Infinity;

      for (const s of trail) {
        const life = 1 - (now - s.t) / LIFE;
        s.w = life * life; // ease-out, so the tail thins rather than blinks off
        stretch(s.x, s.y, REACH);
        if (s.x - REACH < tMinX) tMinX = s.x - REACH;
        if (s.x + REACH > tMaxX) tMaxX = s.x + REACH;
        if (s.y - REACH < tMinY) tMinY = s.y - REACH;
        if (s.y + REACH > tMaxY) tMaxY = s.y + REACH;
      }

      for (const b of splash) {
        const age = (now - b.t) / SPLASH_LIFE;
        b.rings = [];
        for (const ring of RINGS) {
          const a = (age - ring.lag) / (1 - ring.lag);
          if (a < 0 || a > 1) continue; // not set off yet, or already spent
          const back = 1 - a;
          // Quadratic ease-out. Cubic shot away too fast to watch; this leaves
          // at a readable speed and still slows into its final radius.
          const r = SPLASH_R * (1 - back * back);
          // A short hold, then fall away — enough that the ring is legible in
          // flight without the whole thing sitting at full weight.
          const f = Math.min(1, back * 1.4) * ring.amp;
          const inner = Math.max(0, r - BAND);
          b.rings.push({ r, f, i2: inner * inner, o2: (r + BAND) * (r + BAND) });
          stretch(b.x, b.y, r + BAND);
        }
      }

      for (const w of waves) {
        // Where the reveal circle's edge is right now (same curve as the clip).
        const a0 = (now - w.t) / w.dur;
        w.lead = a0 >= 0 && a0 <= 1 ? w.R * revealEase(a0) : -1;
        w.rings = [];
        for (const ring of WAVE_RINGS) {
          const a = (now - w.t - ring.delay) / w.dur;
          if (a < 0 || a > 1) continue;
          // Full weight for most of the sweep, fading over the last 30% as
          // the ring runs off the screen edges.
          const f = Math.min(1, (1 - a) / 0.3) * ring.amp;
          if (f > 0.01) w.rings.push({ r: w.R * revealEase(a), f });
        }
      }

      // Clamp to the viewport, then snap to the fixed grid.
      const x0 = Math.floor(Math.max(minX, 0) / SPACING) * SPACING;
      const y0 = Math.floor(Math.max(minY, 0) / SPACING) * SPACING;
      const x1 = Math.min(maxX, width);
      const y1 = Math.min(maxY, height);
      const reach2 = REACH * REACH;

      // Halftone edge pass, under everything else. Only cells inside the
      // band are visited, and the whole band is one path filled once.
      for (const w of waves) {
        if (!w.edge || w.lead < 0) continue;
        const lead = w.lead;
        ctx.beginPath();
        forAnnulus(w.x, w.y, lead - SPACING, lead + EDGE_BAND, (x, y, d2) => {
          // 1 at the circle's edge → 0 at the far side of the band, eased
          // so the dots thin out gradually rather than in a straight ramp.
          const k = 1 - Math.max(0, Math.sqrt(d2) - lead) / EDGE_BAND;
          const rad = EDGE_FULL * k * k;
          if (rad < 0.35) return;
          ctx.moveTo(x + rad, y);
          ctx.arc(x, y, rad, 0, TAU);
        });
        ctx.globalAlpha = 1;
        ctx.fillStyle = w.edge;
        ctx.fill();
      }

      ctx.fillStyle = ink;

      // Quiet zones ([data-trail-off]) are kept dot-free outright, not just
      // starved of new samples: a sample taken just outside still reaches
      // REACH px in, which read as the trail carrying on over them. Measured
      // per frame so they track scrolling.
      const zones = [];
      if (trail.length || splash.length) {
        for (const el of document.querySelectorAll("[data-trail-off]")) {
          const r = el.getBoundingClientRect();
          if (r.bottom > -QUIET_FEATHER && r.top < height + QUIET_FEATHER) zones.push(r);
        }
      }

      for (let y = y0; y <= y1; y += SPACING) {
        const inTrailY = y >= tMinY && y <= tMaxY;

        for (let x = x0; x <= x1; x += SPACING) {
          let ft = 0; // from the pointer trail
          let fs = 0; // from click waves

          if (inTrailY && x >= tMinX && x <= tMaxX) {
            for (const s of trail) {
              const dx = x - s.x;
              const dy = y - s.y;
              const d2 = dx * dx + dy * dy;
              if (d2 >= reach2) continue;
              // Squared falloff: a soft bell, so dots grow in rather than
              // stepping up at the edge of the reach.
              const g = 1 - d2 / reach2;
              const v = g * g * s.w;
              if (v > ft) ft = v;
            }
          }

          for (const b of splash) {
            const dx = x - b.x;
            const dy = y - b.y;
            const d2 = dx * dx + dy * dy;
            for (const ring of b.rings) {
              // Reject against the band's squared radii first — that keeps the
              // square root for the handful of cells actually inside the wave.
              if (d2 > ring.o2 || d2 < ring.i2) continue;
              // Distance from the ring itself, not from its centre, is what
              // leaves calm paper behind the wave instead of a filled disc.
              const e = 1 - Math.abs(Math.sqrt(d2) - ring.r) / BAND;
              if (e <= 0) continue;
              const v = e * e * ring.f;
              if (v > fs) fs = v;
            }
          }

          // Shrink dots to nothing over QUIET_FEATHER px as they near a quiet
          // zone, so the trail fades out at its border instead of being cut.
          for (const z of zones) {
            const out = Math.max(z.left - x, x - z.right, z.top - y, y - z.bottom);
            if (out >= QUIET_FEATHER) continue;
            const k = out <= 0 ? 0 : out / QUIET_FEATHER;
            ft *= k;
            fs *= k;
          }

          const f = ft > fs ? ft : fs;
          if (f <= 0.02) continue;

          ctx.globalAlpha = 0.05 + f * 0.62;
          ctx.beginPath();
          // Radius is taken per source, not from the blended value: the wave
          // carries fatter dots than the trail so a click is unmistakable.
          ctx.arc(x, y, Math.max(MAX_R * ft, SPLASH_DOT * fs), 0, TAU);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;

      // Ripple rings, on top. Intensity is carried by dot size alone (true
      // halftone), so each ring needs one alpha and its dots can be batched
      // into one path per aurora colour — a few dozen fills a frame instead
      // of one per dot.
      for (const w of waves) {
        for (const ring of w.rings) {
          const { r } = ring;
          for (let i = 0; i < AURORA_STEPS; i++) ringPaths[i] = null;
          forAnnulus(w.x, w.y, r - WAVE_BAND, r + WAVE_BAND, (x, y, d2, dx, dy) => {
            const e = 1 - Math.abs(Math.sqrt(d2) - r) / WAVE_BAND;
            const rad = WAVE_DOT * e * e;
            if (rad < 0.3) return;
            // Colour by angle around the button: the ring is a full aurora wheel.
            const u = (Math.atan2(dy, dx) + Math.PI) / TAU;
            const i = Math.floor(u * AURORA_STEPS) % AURORA_STEPS;
            const p = ringPaths[i] || (ringPaths[i] = new Path2D());
            p.moveTo(x + rad, y);
            p.arc(x, y, rad, 0, TAU);
          });
          ctx.globalAlpha = Math.min(1, 0.6 * ring.f);
          for (let i = 0; i < AURORA_STEPS; i++) {
            if (!ringPaths[i]) continue;
            ctx.fillStyle = AURORA_FILLS[i];
            ctx.fill(ringPaths[i]);
          }
        }
      }
      ctx.globalAlpha = 1;

      frame = requestAnimationFrame(draw);
    };

    const start = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };

    // Elements marked data-trail-off (the awards list) are quiet zones: no new
    // trail or splash there, and what is already drawn just fades out.
    const quiet = (e) =>
      e.target instanceof Element && e.target.closest("[data-trail-off]") !== null;

    const onMove = (e) => {
      if (!pointerFx || e.pointerType === "touch" || quiet(e)) return;
      const last = trail[trail.length - 1];
      // Big jumps (a tab return, a warp) shouldn't be drawn as a stroke.
      if (last && Math.hypot(e.clientX - last.x, e.clientY - last.y) > 240) {
        trail.length = 0;
      }
      trail.push({ x: e.clientX, y: e.clientY, t: performance.now(), w: 1 });
      if (trail.length > MAX_SAMPLES) trail.shift();
      start();
    };

    const onDown = (e) => {
      if (!pointerFx || e.pointerType === "touch" || quiet(e)) return;
      splash.push({ x: e.clientX, y: e.clientY, t: performance.now(), r: 0, f: 1 });
      if (splash.length > MAX_SPLASH) splash.shift();
      start();
    };

    // Fired by the theme toggle in Gui.jsx as its reveal starts.
    const onThemeRipple = (e) => {
      const { x, y, r, duration, edge, anim } = e.detail || {};
      if (typeof x !== "number" || typeof y !== "number") return;
      waves.push({
        x,
        y,
        R: r || Math.hypot(width, height),
        dur: duration || 850,
        edge: edge || null, // incoming background colour, or no halftone edge
        anim: anim || null, // the reveal's Animation, to share its clock
        t: performance.now(),
      });
      if (waves.length > 2) waves.shift();
      start();
    };

    resize();
    readColors();
    // Re-read the ink when the light/dark theme flips.
    const themeObs = new MutationObserver(() => {
      readColors();
      start();
    });
    themeObs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    window.addEventListener("resize", resize);
    window.addEventListener("ui:theme-ripple", onThemeRipple);
    if (!coarse) {
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerdown", onDown, { passive: true });
    }

    return () => {
      cancelAnimationFrame(frame);
      themeObs.disconnect();
      delete document.documentElement.dataset.cursorHidden;
      window.removeEventListener("resize", resize);
      window.removeEventListener("ui:theme-ripple", onThemeRipple);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [pointerFx]);

  return (
    <canvas ref={canvasRef} className="ui-halftone-trail" aria-hidden="true" />
  );
}
