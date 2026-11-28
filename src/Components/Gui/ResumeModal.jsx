import { useEffect, useRef, useState } from "react";
import { FiDownload, FiX } from "react-icons/fi";

/* Résumé viewer — opens over the page on a frosted-glass backdrop instead of
   downloading the PDF. Each page is drawn to a canvas with PDF.js (loaded only
   when the viewer first opens) and sized so the whole page fits the screen.
   The sheet tilts toward wherever the pointer is over it.

   Canvas rather than an <iframe>: an embedded PDF viewer swallows pointer
   events (so the tilt couldn't work) and brings its own toolbar and scroll
   chrome, which never fits the whole page on screen. */

const MAX_TILT = 7; // degrees at the sheet's edge

// Shared across opens: the library and the parsed document are loaded once.
let pdfjsPromise = null;
const docCache = new Map();

function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
    // Never cache a failure (e.g. a chunk that 404'd mid-deploy, or the dev
    // server still optimising the package) — the next open retries.
    pdfjsPromise.catch(() => {
      pdfjsPromise = null;
    });
  }
  return pdfjsPromise;
}

/* The PDF's bytes, bundled into a lazily loaded JS chunk (Vite `?inline`)
   rather than fetched as a .pdf. Download managers and browser "download
   PDFs" settings intercept any response typed as a file download — the
   page gets an empty 204 and the file is saved to disk instead. A script
   response is never treated that way, so the preview always gets the data
   and nothing is downloaded unless the Download button is used.
   Same file as CONTACT.resume (public/) — keep the two paths in step. */
const loadBytes = () =>
  import("../../../public/Sarabia_EarlMike-Resume.pdf?inline").then((m) => {
    const b64 = m.default.slice(m.default.indexOf(",") + 1);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  });

function loadDoc(url) {
  if (!docCache.has(url)) {
    // Hand PDF.js the data directly: given a URL it would make its own
    // ranged requests, which hit the same interception.
    const p = Promise.all([loadPdfjs(), loadBytes()]).then(
      ([pdfjs, data]) => pdfjs.getDocument({ data }).promise,
    );
    p.catch(() => docCache.delete(url)); // let a later open retry
    docCache.set(url, p);
  }
  return docCache.get(url);
}

function Sheet({ doc, number, fit }) {
  const canvasRef = useRef(null);
  const sheetRef = useRef(null);
  const [size, setSize] = useState(null);

  // Render at the fitted size × device pixel ratio, so text stays crisp.
  useEffect(() => {
    let task = null;
    let dead = false;
    doc.getPage(number).then((page) => {
      if (dead) return;
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(fit.w / base.width, fit.h / base.height);
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      const vp = page.getViewport({ scale: scale * dpr });
      const canvas = canvasRef.current;
      if (!canvas) return;
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      setSize({ w: Math.floor(vp.width / dpr), h: Math.floor(vp.height / dpr) });
      task = page.render({ canvasContext: canvas.getContext("2d"), viewport: vp });
      task.promise.catch(() => {}); // cancelled on close/resize — fine
    });
    return () => {
      dead = true;
      task?.cancel();
    };
  }, [doc, number, fit.w, fit.h]);

  // Tilt toward the pointer. Written straight to CSS variables (no React
  // render per mousemove), at most once a frame.
  useEffect(() => {
    const el = sheetRef.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let px = 0;
    let py = 0;
    const apply = () => {
      frame = 0;
      el.style.setProperty("--rx", `${(-py * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--ry", `${(px * MAX_TILT).toFixed(2)}deg`);
      el.style.setProperty("--gx", `${((px + 1) * 50).toFixed(1)}%`);
      el.style.setProperty("--gy", `${((py + 1) * 50).toFixed(1)}%`);
    };
    const onMove = (e) => {
      const r = el.getBoundingClientRect();
      // −1 … 1 across the sheet, from its centre.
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
  }, []);

  return (
    <div
      ref={sheetRef}
      className="ui-resume-sheet"
      style={size ? { width: size.w, height: size.h } : undefined}
    >
      <canvas ref={canvasRef} aria-hidden="true" />
      <span className="ui-resume-glare" aria-hidden="true" />
    </div>
  );
}

export default function ResumeModal({ open, url, onClose }) {
  const [doc, setDoc] = useState(null);
  const [failed, setFailed] = useState(false);
  const [fit, setFit] = useState({ w: 0, h: 0 });
  const closeRef = useRef(null);

  // Load (once) when first opened. A failure shows a message for this open;
  // the next open tries again.
  useEffect(() => {
    if (!open || doc) return;
    let dead = false;
    loadDoc(url).then(
      (d) => {
        if (dead) return;
        setFailed(false);
        setDoc(d);
      },
      (err) => {
        console.error("[résumé] PDF.js preview failed:", err);
        if (!dead) setFailed(true);
      },
    );
    return () => {
      dead = true;
    };
  }, [open, url, doc]);

  // The box a page must fit inside: most of the screen, leaving room for
  // the toolbar. Re-measured on resize.
  useEffect(() => {
    if (!open) return;
    const measure = () =>
      setFit({
        w: Math.min(window.innerWidth * 0.92, 980),
        h: window.innerHeight - (window.innerWidth < 640 ? 112 : 128),
      });
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [open]);

  // Escape closes; the page behind stays put; focus starts on Close.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && onClose();
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      html.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const pages = doc ? Array.from({ length: doc.numPages }, (_, i) => i + 1) : [];

  return (
    <div
      className="ui-resume"
      role="dialog"
      aria-modal="true"
      aria-label="Résumé"
      // A click on the glass itself (not the sheet or toolbar) closes.
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="ui-resume-bar">
        <a className="ui-resume-btn" href={url} download>
          <FiDownload aria-hidden="true" />
          <span>Download</span>
        </a>
        <button
          ref={closeRef}
          type="button"
          className="ui-resume-btn ui-resume-close"
          onClick={onClose}
          aria-label="Close résumé"
        >
          <FiX aria-hidden="true" />
        </button>
      </div>

      <div
        className="ui-resume-pages"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
        {failed ? (
          // No embedded-PDF fallback on purpose: where PDFs get intercepted as
          // downloads it would save the file and show a blank frame. Nothing
          // is saved unless the Download button is pressed.
          <p className="ui-resume-msg">
            The preview couldn&apos;t load. Use Download above to get the PDF.
          </p>
        ) : !doc || !fit.h ? (
          <p className="ui-resume-msg">Loading résumé…</p>
        ) : (
          pages.map((n) => <Sheet key={n} doc={doc} number={n} fit={fit} />)
        )}
      </div>
    </div>
  );
}
