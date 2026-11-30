import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import {
  FiArrowUpRight,
  FiBriefcase,
  FiEye,
  FiFileText,
  FiGithub,
  FiImage,
  FiLinkedin,
  FiMail,
  FiMenu,
  FiMonitor,
  FiMoon,
  FiPhone,
  FiSun,
  FiTerminal,
  FiTv,
  FiZap,
  FiX,
} from "react-icons/fi";
import {
  SiAdobephotoshop,
  SiAdobepremierepro,
  SiAndroid,
  SiClaude,
  SiCplusplus,
  SiFigma,
  SiFirebase,
  SiGooglegemini,
  SiGithub,
  SiJavascript,
  SiLaravel,
  SiLinux,
  SiMysql,
  SiOpenai,
  SiPhp,
  SiReact,
  SiRust,
  SiTailwindcss,
  SiThreedotjs,
  SiWordpress,
} from "react-icons/si";
import "./Gui.css";
import VisualCarousel from "./VisualCarousel";
import GithubHalftone from "./GithubHalftone";
import HalftoneTrail from "./HalftoneTrail";
import RaindropLens from "./RaindropLens";
import { FaJava } from "react-icons/fa"; // Simple Icons dropped the Java mark
import { VscVscode } from "react-icons/vsc"; // Simple Icons dropped the VS Code mark
import ResumeModal from "./ResumeModal";
import CrtPc from "./CrtPc";
import ContactForm from "./ContactForm";
import { lookupVisits } from "./visits";
import useMagnet from "./useMagnet";
import {
  TIMELINE,
  PROJECTS,
  AWARDS,
  SERVICES,
  MARQUEE,
  CONTACT,
  SKILLS_TEXT,
} from "../Terminal/data";

function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const FIRST_NAME = CONTACT.name.split(" ")[0];
// "Earl Mike H. Sarabia" → "Earl Mike Sarabia"
const FULL_NAME = CONTACT.name.replace(/\s+[A-Z]\.\s*/, " ");

/* Reveals anything marked [data-reveal] once it scrolls into view. */
function useReveal() {
  useEffect(() => {
    const els = Array.from(document.querySelectorAll("[data-reveal]"));
    if (!els.length) return;

    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") {
      els.forEach((el) => el.classList.add("is-in"));
      return;
    }

    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-in");
          obs.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.05 },
    );

    els.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, []);
}

const THEME_KEY = "ui-theme";

const DARK_QUERY = "(prefers-color-scheme: dark)";

/* The visitor's choice: "light", "dark" or "system" (follow the OS).
   Saved choice first; with nothing saved, dark. */
function initialPref() {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark" || saved === "system") return saved;
  } catch {
    /* storage blocked — fall through */
  }
  return "dark";
}

/* Live OS setting, so "system" follows a change made while the page is open. */
const systemDark = {
  subscribe(cb) {
    if (typeof window.matchMedia !== "function") return () => {};
    const mq = window.matchMedia(DARK_QUERY);
    mq.addEventListener("change", cb);
    return () => mq.removeEventListener("change", cb);
  },
  get: () =>
    typeof window.matchMedia === "function" && window.matchMedia(DARK_QUERY).matches,
};

/* `pref` is what was chosen; `theme` is what it resolves to right now.
   The resolved theme lives on <html> so the page shell (body, scrollbar)
   follows it too, and is removed on unmount so the terminal mode is left
   untouched. */
function useTheme() {
  const [pref, setPref] = useState(initialPref);
  const osDark = useSyncExternalStore(systemDark.subscribe, systemDark.get);
  const theme = pref === "system" ? (osDark ? "dark" : "light") : pref;

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    try {
      window.localStorage.setItem(THEME_KEY, pref);
    } catch {
      /* storage blocked — theme still works for this visit */
    }
  }, [pref]);

  useEffect(() => () => delete document.documentElement.dataset.theme, []);

  // Bumped on every user toggle — keys the icon spin and the aurora burst
  // so they replay each time, but never on first load.
  const [switches, setSwitches] = useState(0);
  const busy = useRef(false);

  /* Pick a preference. When that changes what is on screen, the new theme
     grows out of the clicked control as a circle while the old one dims
     underneath, and HalftoneTrail sweeps a ripple of dots along the circle's
     edge. Uses the View Transitions API where available; elsewhere it falls
     back to the plain colour fade on .ui-root (plus the ripple). Reduced
     motion: instant. */
  const choose = (nextPref, e) => {
    if (busy.current || nextPref === pref) return; // one switch at a time
    const nextTheme =
      nextPref === "system" ? (systemDark.get() ? "dark" : "light") : nextPref;
    // e.g. light → system while the OS is light: nothing visible changes.
    if (nextTheme === theme) {
      setPref(nextPref);
      return;
    }
    const html = document.documentElement;
    const still = prefersReducedMotion();

    const rect = e?.currentTarget?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : 0;
    const r = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y),
    );
    const at = `at ${x}px ${y}px`;
    const DURATION = 850;
    // HalftoneTrail draws the dot ripple; its easing mirrors the clip's.
    // `edge` (the incoming background colour) turns on its halftone border,
    // which only makes sense when there is a reveal circle to soften.
    const ripple = (edge, anim) =>
      window.dispatchEvent(
        new CustomEvent("ui:theme-ripple", {
          detail: { x, y, r, duration: DURATION, edge, anim },
        }),
      );

    // flushSync so the DOM has the new theme before the "after" snapshot.
    const apply = () =>
      flushSync(() => {
        setPref(nextPref);
        setSwitches((n) => n + 1);
      });

    if (still) {
      apply();
      return;
    }
    if (typeof document.startViewTransition !== "function") {
      apply();
      ripple();
      return;
    }

    busy.current = true;
    html.dataset.themeSwitching = "1";
    const vt = document.startViewTransition(apply);
    vt.ready
      .then(() => {
        // Transitions are paused while switching, so this is already the
        // final colour, matching the new snapshot exactly.
        const root = document.querySelector(".ui-root");
        const edge = root ? getComputedStyle(root).backgroundColor : undefined;
        // Slow start, then sweeps out — the circle "breathes" before it
        // covers the page instead of snapping open.
        const reveal = html.animate(
          { clipPath: [`circle(0px ${at})`, `circle(${r}px ${at})`] },
          {
            duration: DURATION,
            easing: "cubic-bezier(0.65, 0, 0.25, 1)",
            pseudoElement: "::view-transition-new(root)",
          },
        );
        // The outgoing theme dims and desaturates as it is covered.
        html.animate(
          {
            filter: ["none", "brightness(0.82) saturate(0.6)"],
          },
          {
            duration: DURATION,
            easing: "ease-in",
            fill: "forwards",
            pseudoElement: "::view-transition-old(root)",
          },
        );
        // Handing over the Animation lets the dots run on its exact clock.
        ripple(edge, reveal);
      })
      .catch(() => {});
    vt.finished.finally(() => {
      busy.current = false;
      delete html.dataset.themeSwitching;
    });
  };
  // The nav's sun/moon button flips between explicit light and dark.
  const toggle = (e) => choose(theme === "dark" ? "light" : "dark", e);

  return { theme, pref, choose, toggle, switches };
}

function Nav({ onOpenCli, theme, onToggleTheme, switches, sideOpen, onOpenSide }) {
  const dark = theme === "dark";
  const played = switches > 0 ? " is-switched" : "";
  return (
    <header className="ui-nav">
      <div className="ui-nav-inner">
        {/* Mobile only — opens the sidebar as a drawer. */}
        <button
          type="button"
          className="ui-menu-btn"
          onClick={onOpenSide}
          aria-label="Open menu"
          aria-controls="ui-side"
          aria-expanded={sideOpen}
        >
          <FiMenu aria-hidden="true" />
        </button>
        <Marquee />
        <button
          type="button"
          className="ui-theme-btn"
          onClick={onToggleTheme}
          aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
          title={dark ? "Light mode" : "Dark mode"}
        >
          {/* Keyed so each toggle remounts them and replays the animation. */}
          <span key={`i${switches}`} className={`ui-theme-icon${played}`}>
            {dark ? <FiSun aria-hidden="true" /> : <FiMoon aria-hidden="true" />}
          </span>
          {switches > 0 && (
            <span key={`b${switches}`} className="ui-theme-burst" aria-hidden="true" />
          )}
        </button>
        <button type="button" className="ui-cli-btn" onClick={onOpenCli}>
          <FiTerminal aria-hidden="true" />
          {/* data-text feeds the two offset copies the hover glitch draws
              through ::before/::after — see .ui-cli-btn-text in Gui.css. */}
          <span className="ui-cli-btn-text" data-text="Terminal">
            Terminal
          </span>
        </button>
      </div>
    </header>
  );
}

// simple-icons has no C# mark (Microsoft asked for it to be removed), so a
// matching text glyph stands in, drawn in currentColor like the others.
function CSharpMark(props) {
  return (
    <svg viewBox="0 0 24 24" {...props}>
      <text
        x="12"
        y="17.6"
        textAnchor="middle"
        fontSize="16"
        letterSpacing="-1"
        fontWeight="800"
        fill="currentColor"
        fontFamily="system-ui, sans-serif"
      >
        C#
      </text>
    </svg>
  );
}

const HERO_FOCUS = [
  {
    title: "Web, mobile & desktop",
    detail: "Websites, phone apps and native desktop software",
    logos: [
      { name: "Laravel", Logo: SiLaravel },
      { name: "Java", Logo: FaJava },
      { name: "Rust", Logo: SiRust },
      { name: "C++", Logo: SiCplusplus },
      { name: "C#", Logo: CSharpMark },
    ],
  },
  { title: "Business systems", detail: "WMS, inventory, RFID and barcode" },
  {
    title: "Generative AI",
    detail: "Claude, ChatGPT and Gemini integrations, chatbots built with MCP and RAG",
    logos: [
      { name: "Claude", Logo: SiClaude },
      { name: "ChatGPT", Logo: SiOpenai },
      { name: "Gemini", Logo: SiGooglegemini },
      { name: "VS Code", Logo: VscVscode },
    ],
  },
  { title: "Interactive 3D", detail: "Three.js scenes people can explore" },
  { title: "UI/UX", detail: "Interfaces that need no manual" },
  { title: "Design", detail: "Graphics and layout" },
];

const CRT_EXIT_MS = 950; // matches the un-build animation in Gui.css

function Hero({ showCrt }) {
  // `present` trails `showCrt` on the way out so the PC can animate away.
  // Switching on is immediate (state adjusted during render, React's
  // pattern for deriving state from a prop); switching off waits for the
  // exit animation.
  const [present, setPresent] = useState(showCrt);
  if (showCrt && !present) setPresent(true);
  useEffect(() => {
    if (showCrt || !present) return;
    const t = setTimeout(() => setPresent(false), CRT_EXIT_MS);
    return () => clearTimeout(t);
  }, [showCrt, present]);

  return (
    <section id="top" className="ui-hero">
      <div className="ui-hero-copy">
        <p className="ui-hero-name ui-rise" style={{ "--d": "0ms" }}>
          {FULL_NAME}
        </p>

        <h1 className="ui-hero-title">
          <span className="ui-line ui-rise" style={{ "--d": "90ms" }}>
            I build websites
          </span>
          <span className="ui-line ui-rise" style={{ "--d": "170ms" }}>
            that feel{" "}
            {/* Photoshop-style free-transform box around the word. */}
            <span className="ui-xform">
              <em>simple</em>
              <span className="ui-xform-box" aria-hidden="true">
                {["tl", "t", "tr", "r", "br", "b", "bl", "l"].map((h) => (
                  <i key={h} className={`ui-xform-h ui-xform-${h}`}>
                    {/* A demo pointer rides the corner handle and "drags" it,
                        resizing the word (see .ui-xcur in Gui.css). */}
                    {h === "br" && (
                      <span className="ui-xcur">
                        <svg className="ui-xcur-arrow" viewBox="0 0 16 22" width="16" height="22">
                          <path d="M1.5 1.5v16.2l4.1-4 2.9 6.6 2.6-1.1-2.8-6.5h5.8z" />
                        </svg>
                        <svg className="ui-xcur-resize" viewBox="0 0 20 20" width="20" height="20">
                          <path d="M2.5 2.5h7l-2.6 2.6 8 8 2.6-2.6v7h-7l2.6-2.6-8-8-2.6 2.6z" />
                        </svg>
                      </span>
                    )}
                  </i>
                ))}
              </span>
            </span>{" "}
            to use.
          </span>
        </h1>

        <p className="ui-hero-sub ui-rise" style={{ "--d": "270ms" }}>
          Hi, I&apos;m {FIRST_NAME} — a full-stack developer from the{" "}
          {CONTACT.location}. I build web, mobile and desktop apps, and customized
          systems around how a business actually flows.
        </p>

        {/* Focus areas as a scannable list rather than one long sentence. */}
        <ul className="ui-hero-focus ui-rise" style={{ "--d": "340ms" }}>
          {HERO_FOCUS.map((f) => (
            <li key={f.title}>
              <strong>
                {f.title}
                {f.logos && (
                  <span className="ui-hero-logos">
                    {f.logos.map((l) => (
                      <span key={l.name} className="ui-hero-logo" title={l.name}>
                        <l.Logo aria-label={l.name} role="img" />
                      </span>
                    ))}
                  </span>
                )}
              </strong>
              <span>{f.detail}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* Right column: a retro PC that "scans" the visitor. It can be
          hidden from the sidebar; the text then has the hero to itself. */}
      {present && <CrtPc leaving={!showCrt} />}
    </section>
  );
}

function Marquee() {
  const items = [...MARQUEE, ...MARQUEE];
  return (
    <div className="ui-marquee" aria-hidden="true">
      <div className="ui-marquee-track">
        {items.map((item, i) => (
          <span key={`${item}-${i}`} className="ui-marquee-item">
            {item}
            <span className="ui-marquee-sep">✦</span>
          </span>
        ))}
      </div>
    </div>
  );
}

function SectionHead({ label, title, note }) {
  return (
    <div className="ui-head" data-reveal>
      <span className="ui-label">{label}</span>
      <div className="ui-head-main">
        <h2 className="ui-title">{title}</h2>
        {note && <p className="ui-note">{note}</p>}
      </div>
    </div>
  );
}

function Work() {
  const railRef = useRef(null);
  // One hovered card at a time, so a single set of handlers serves the rail.
  const magnet = useMagnet();
  // Fades appear only on the side that still has cards to scroll to.
  const [edges, setEdges] = useState({ left: false, right: true });

  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      setEdges({ left: el.scrollLeft > 4, right: el.scrollLeft < max - 4 });
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      el.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);

  return (
    <section id="work" className="ui-section">
      <SectionHead
        label="Work"
        title="Things I've made"
        note="Live projects, in use today. Scroll sideways for more."
      />

      {/* data-reveal lives on its own wrapper: useReveal adds `is-in` via
          classList, and React would wipe it whenever the edge classes below
          change — taking the whole rail's opacity with it. */}
      <div data-reveal>
        <div
          className={`ui-rail-wrap ${edges.left ? "has-left" : ""} ${
            edges.right ? "has-right" : ""
          }`}
        >
          <div className="ui-rail" ref={railRef}>
          {PROJECTS.map((p) => {
            // Client and internal work has no public link: same card, no
            // arrow, not clickable.
            const Card = p.href ? "a" : "article";
            const link = p.href ? { href: p.href, target: "_blank", rel: "noopener noreferrer" } : {};
            return (
            <Card
              key={p.id}
              {...link}
              className="ui-card"
              onMouseMove={magnet.onMouseMove}
              onMouseLeave={magnet.onMouseLeave}
            >
              {p.href && (
                <span className="ui-card-go">
                  <FiArrowUpRight aria-hidden="true" />
                </span>
              )}

              {/* Drop an `image` onto the project in data.js and it replaces
                  this placeholder automatically. */}
              <div className="ui-thumb">
                {p.image ? (
                  <img src={p.image} alt="" loading="lazy" />
                ) : (
                  <span className="ui-thumb-ph">
                    <FiImage aria-hidden="true" />
                    <span>Preview soon</span>
                  </span>
                )}
              </div>

              <div className="ui-card-overlay">
                <h3 className="ui-card-title">{p.name}</h3>
                <p className="ui-card-plain">{p.plain}</p>
              </div>
            </Card>
            );
          })}
          </div>
        </div>
      </div>
    </section>
  );
}

function About() {
  return (
    <section id="about" className="ui-section">
      <SectionHead label="About" title="A little about me" />

      <div className="ui-about">
        <div className="ui-about-text" data-reveal>
          <p>
            I started making things on a phone back in Grade 9 — no laptop, just
            curiosity. That habit never really left.
          </p>
          <p>
            Today I build websites and apps for schools, shops, and small
            companies. The goal is always the same: clear, quick, and pleasant
            to use.
          </p>
          <p>
            When I&apos;m not building, I&apos;m designing layouts and editing
            photos — the visual side keeps the work honest.
          </p>
        </div>

        <div className="ui-services" data-reveal style={{ "--d": "120ms" }}>
          {SERVICES.map((s) => (
            <div key={s.title} className="ui-service">
              <h3>{s.title}</h3>
              <p>{s.body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Journey() {
  const listRef = useRef(null);
  // 0 → 1 as the list passes the read line, driving the rail's fill.
  // Starts filled when motion is reduced, so the rail is simply drawn.
  const [fill, setFill] = useState(() => prefersReducedMotion() ? 1 : 0);

  useEffect(() => {
    const el = listRef.current;
    if (!el || prefersReducedMotion()) return;

    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const line = window.innerHeight * 0.72;
      const p = (line - r.top) / (r.height || 1);
      setFill(Math.min(1, Math.max(0, p)));
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return (
    <section id="journey" className="ui-section ui-journey">
      <SectionHead
        label="Journey"
        title="Where I've been"
        note="Work and study, most recent first."
      />

      <ol className="ui-timeline" ref={listRef} style={{ "--fill": fill }}>
        {TIMELINE.map((item, i) => (
          <li key={i} className="ui-tl-item" data-reveal style={{ "--d": `${i * 50}ms` }}>
            <span className="ui-tl-year">{item.date.match(/\d{4}/)?.[0]}</span>
            <span className="ui-tl-main">
              <span className="ui-tl-role">
                {item.title}
                {item.tag === "current" && <span className="ui-now">Now</span>}
              </span>
              <span className="ui-tl-org">{item.org}</span>
              <span className="ui-tl-date">{item.date}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Commits() {
  return (
    <section id="commits" className="ui-section">
      <SectionHead
        label="Activity"
        title="What I've been building"
        note="A year of contributions on GitHub."
      />

      <div data-reveal>
        <GithubHalftone />
      </div>
    </section>
  );
}

function Awards() {
  // Nothing to show is better than an empty heading.
  if (!AWARDS.length) return null;

  return (
    <section id="awards" className="ui-section">
      <SectionHead
        label="Awards"
        title="Recognition"
        note="Wins picked up along the way."
      />

      {/* data-trail-off: HalftoneTrail goes quiet over the list so the
          hover grow reads cleanly — no dots and no cursor there. */}
      <ul className="ui-awards" data-trail-off>
        {AWARDS.map((a, i) => (
          <li
            key={a.id}
            className="ui-award"
            data-reveal
            style={{ "--d": `${i * 60}ms` }}
          >
            <span className="ui-award-mark" aria-hidden="true" />

            {/* Only the title is on every award — the résumé dates and
                attributes them inconsistently, so the rest are optional. */}
            <div className="ui-award-body">
              <h3 className="ui-award-title">{a.title}</h3>
              {a.org && <p className="ui-award-org">{a.org}</p>}
              {a.note && <p className="ui-award-note">{a.note}</p>}
              {a.year && <p className="ui-award-year">{a.year}</p>}
            </div>

            <span
              className="ui-award-mark ui-award-mark-right"
              aria-hidden="true"
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Gallery() {
  return (
    <section id="gallery" className="ui-section">
      <SectionHead
        label="Design"
        title="Visual work"
        note="Layouts and graphics made along the way. Swipe, drag, or use the arrows."
      />

      <div data-reveal>
        <VisualCarousel />
      </div>
    </section>
  );
}

function Contact({ onOpenCli, onOpenResume }) {
  return (
    <section id="contact" className="ui-section ui-contact-section">
      <div className="ui-contact-grid">
      <div className="ui-cta" data-reveal>
        <span className="ui-label">Contact</span>
        <h2 className="ui-cta-title">
          Have something in mind? Let&apos;s build it.
        </h2>
        <p className="ui-note">
          Tell me the idea in a sentence or two, using the form or the
          details below. I&apos;ll take it from there.
        </p>
        <a href={`mailto:${CONTACT.email}`} className="ui-mail">
          {CONTACT.email}
        </a>
        <a
          href={`tel:${CONTACT.phone.replace(/\s+/g, "")}`}
          className="ui-mail ui-mail-quiet"
        >
          {CONTACT.phone}
        </a>

        <div className="ui-links">
          <a href={CONTACT.github} target="_blank" rel="noopener noreferrer">
            <span>GitHub</span>@esmike03
          </a>
          <a href={CONTACT.linkedin} target="_blank" rel="noopener noreferrer">
            <span>LinkedIn</span>Earl Mike Sarabia
          </a>
          <a
            href="#resume"
            onClick={onOpenResume}
          >
            <span>Résumé</span>View PDF
          </a>
          <p>
            <span>Based in</span>
            {CONTACT.location}
          </p>
        </div>
      </div>

      {/* Own wrapper for data-reveal: the form swaps to a "sent" panel, and
          useReveal's `is-in` class must survive that. */}
      <div className="ui-contact-form" data-reveal style={{ "--d": "80ms" }}>
        <ContactForm />
      </div>
      </div>

      <div className="ui-endbar" data-reveal style={{ "--d": "120ms" }}>
        <span className="ui-endbar-meta">
          © {new Date().getFullYear()} {CONTACT.name} · {CONTACT.location}
        </span>

        <div className="ui-endbar-links">
          <a href={CONTACT.linkedin} target="_blank" rel="noopener noreferrer">
            <FiLinkedin aria-hidden="true" />
            LinkedIn
          </a>
          <a href={CONTACT.github} target="_blank" rel="noopener noreferrer">
            <FiGithub aria-hidden="true" />
            GitHub
          </a>
          <a
            href="#resume"
            onClick={onOpenResume}
          >
            Résumé
          </a>
          <button type="button" onClick={onOpenCli}>
            Terminal version
          </button>
        </div>
      </div>
    </section>
  );
}

const MODES = [
  { id: "light", label: "Light", Icon: FiSun },
  { id: "dark", label: "Dark", Icon: FiMoon },
  { id: "system", label: "System", Icon: FiMonitor },
];

// Logo per stack item, drawn in the text colour. Anything unlisted just
// shows its name.
const STACK_ICONS = {
  Laravel: SiLaravel,
  PHP: SiPhp,
  React: SiReact,
  JavaScript: SiJavascript,
  Rust: SiRust,
  "C++": SiCplusplus,
  "C#": CSharpMark,
  "Three.js": SiThreedotjs,
  TailwindCSS: SiTailwindcss,
  MySQL: SiMysql,
  Firebase: SiFirebase,
  "Android (Java)": SiAndroid,
  Linux: SiLinux,
  GitHub: SiGithub,
  Automation: FiZap, // no brand mark — a generic bolt
  WordPress: SiWordpress,
  Figma: SiFigma,
  Photoshop: SiAdobephotoshop,
  "Premiere Pro": SiAdobepremierepro,
};
const STACK = SKILLS_TEXT.split("|")
  .map((s) => s.trim())
  .filter(Boolean)
  .map((name) => ({ name, Icon: STACK_ICONS[name] }));

/* Sidebar. Wide screens: a fixed column on the left. Below 900px: a drawer
   that slides in from the left, opened by the nav's menu button.
   Top to bottom: name, appearance picker, tech stack, contact details. */
/* Work experience, added up from the timeline's jobs: the entries dated
   to the month ("Jan 2025 – May 2025", "Mar 2026 – Present"). Year-only
   entries — school and organisations — don't count. Months are counted
   inclusively, and "Present" runs to this month, so it grows by itself. */
const MONTH = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function experienceLabel(now = new Date()) {
  let months = 0;
  for (const t of TIMELINE) {
    const m = /^([A-Z][a-z]{2}) (\d{4})\s*[–-]\s*(?:(Present)|([A-Z][a-z]{2}) (\d{4}))/.exec(t.date);
    if (!m || !(m[1] in MONTH)) continue;
    const start = Number(m[2]) * 12 + MONTH[m[1]];
    const end = m[3] ? now.getFullYear() * 12 + now.getMonth() : Number(m[5]) * 12 + MONTH[m[4]];
    if (end >= start) months += end - start + 1;
  }
  if (!months) return null;
  const y = Math.floor(months / 12);
  const mo = months % 12;
  const parts = [];
  if (y) parts.push(`${y} yr${y === 1 ? "" : "s"}`);
  if (mo) parts.push(`${mo} mo${mo === 1 ? "" : "s"}`);
  return `${parts.join(" ")} experience`;
}
const EXPERIENCE = experienceLabel();

// Total visits, beside the name at the top of the sidebar. Hidden until
// the counter answers (and if it can't be reached at all).
const compactNum = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
function VisitCount() {
  const [n, setN] = useState(null);
  useEffect(() => {
    let dead = false;
    lookupVisits().then((v) => !dead && setN(v));
    return () => {
      dead = true;
    };
  }, []);
  if (n === null) return null;
  const full = n.toLocaleString("en-US");
  return (
    <span className="ui-side-visits" title={`${full} visits`} aria-label={`${full} visits`}>
      <FiEye aria-hidden="true" />
      <span aria-hidden="true">{n >= 10000 ? compactNum.format(n) : full}</span>
    </span>
  );
}

function SideRail({ pref, onChoose, open, onClose, onOpenResume, showCrt, onToggleCrt }) {
  // Drawer only: Escape closes it, and the page behind doesn't scroll.
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && onClose();
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      html.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <>
      <div
        className={`ui-side-backdrop${open ? " is-open" : ""}`}
        onClick={onClose}
        aria-hidden="true"
      />
      <aside id="ui-side" className={`ui-side${open ? " is-open" : ""}`}>
        <div className="ui-side-top">
          {/* Name at the very top of the column. */}
          <a href="#top" className="ui-side-head" onClick={onClose}>
            <span className="ui-side-name">
              Earl Mike
              <VisitCount />
            </span>
            <span className="ui-side-role">Full-stack developer · {CONTACT.location}</span>
            {EXPERIENCE && (
              <span className="ui-side-exp">
                <FiBriefcase aria-hidden="true" />
                {EXPERIENCE}
              </span>
            )}
          </a>
          <button
            type="button"
            className="ui-side-close"
            onClick={onClose}
            aria-label="Close menu"
          >
            <FiX aria-hidden="true" />
          </button>
        </div>

        {/* Tech stack fills the free middle of the column. */}
        <div className="ui-side-stack">
          <p className="ui-side-label">Tech stack</p>
          {/* No dot trail over the chips (like Awards): it fades out near them. */}
          <ul data-trail-off>
            {STACK.map((s) => (
              <li key={s.name}>
                {s.Icon && <s.Icon aria-hidden="true" />}
                {s.name}
              </li>
            ))}
          </ul>
        </div>

        {/* Appearance — three icon buttons on one line, below the stack —
            plus a switch for the hero's retro PC. */}
        <div className="ui-side-prefs">
        <div className="ui-side-modes" role="radiogroup" aria-label="Appearance">
          {MODES.map((m) => {
            const on = pref === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={m.label}
                title={m.label}
                className={on ? "is-active" : undefined}
                onClick={(e) => onChoose(m.id, e)}
              >
                <m.Icon aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className={`ui-side-crt${showCrt ? " is-active" : ""}`}
          onClick={onToggleCrt}
          aria-pressed={showCrt}
          aria-label="Show the retro PC"
          title={showCrt ? "Hide the retro PC" : "Show the retro PC"}
        >
          <FiTv aria-hidden="true" />
        </button>
        </div>

        {/* Contact block, pinned to the bottom of the column. */}
      <div className="ui-side-card">
        <ul className="ui-side-contact">
          <li>
            <a href={`mailto:${CONTACT.email}`}>
              <FiMail aria-hidden="true" />
              <span>{CONTACT.email}</span>
            </a>
          </li>
          <li>
            <a href={`tel:${CONTACT.phone.replace(/\s+/g, "")}`}>
              <FiPhone aria-hidden="true" />
              <span>{CONTACT.phone}</span>
            </a>
          </li>
        </ul>
        <div className="ui-side-links">
          <a href={CONTACT.github} target="_blank" rel="noopener noreferrer" aria-label="GitHub" title="GitHub">
            <FiGithub aria-hidden="true" />
          </a>
          <a href={CONTACT.linkedin} target="_blank" rel="noopener noreferrer" aria-label="LinkedIn" title="LinkedIn">
            <FiLinkedin aria-hidden="true" />
          </a>
          <a
            href="#resume"
            aria-label="Résumé"
            title="Résumé"
            onClick={onOpenResume}
          >
            <FiFileText aria-hidden="true" />
          </a>
        </div>
      </div>
      </aside>
    </>
  );
}

/* Memoised so a theme switch re-renders only the nav. Theming is pure CSS
   (tokens under html[data-theme]), so nothing here depends on it — and the
   switch's flushSync runs inside the view-transition capture, where every
   millisecond spent rendering delays the reveal. */
const Trail = memo(HalftoneTrail);
const Drop = memo(RaindropLens);

/* Pointer hover effect. "raindrop" is the experimental water drop that
   refracts the page (RaindropLens.jsx); set "halftone" to go back to the
   dot trail. In raindrop mode a click bursts the drop and sends a water
   ripple out; theme switches keep their halftone ripple either way. */
const HOVER_EFFECT = "raindrop";
const Page = memo(function Page({ onOpenCli, onOpenResume, showCrt }) {
  return (
    <main>
      <Hero showCrt={showCrt} />
      <Work />
      <Commits />
      <About />
      <Journey />
      <Awards />
      <Gallery />
      <Contact onOpenCli={onOpenCli} onOpenResume={onOpenResume} />
    </main>
  );
});

export default function Gui({ onOpenCli }) {
  useReveal();
  const { theme, pref, choose, toggle, switches } = useTheme();
  // Mobile drawer for the sidebar (always shown as a column on wide screens).
  const [sideOpen, setSideOpen] = useState(false);
  const closeSide = useCallback(() => setSideOpen(false), []);
  const openSide = useCallback(() => setSideOpen(true), []);

  // The hero's retro PC: hidden until the visitor switches it on from the
  // sidebar (remembered in this browser).
  const [showCrt, setShowCrt] = useState(() => {
    try {
      return localStorage.getItem("ui-crt") === "show";
    } catch {
      return false;
    }
  });
  const toggleCrt = useCallback(() => {
    setShowCrt((on) => {
      try {
        localStorage.setItem("ui-crt", on ? "hide" : "show");
      } catch {
        // not remembered — fine
      }
      return !on;
    });
  }, []);

  // Résumé links point at "#resume", never at the PDF itself, so no click —
  // plain, Ctrl/⌘ or middle — can download the file. Only the viewer's
  // Download button does. A new tab opened on "#resume" starts with the
  // viewer open.
  const [resumeOpen, setResumeOpen] = useState(
    () => typeof window !== "undefined" && window.location.hash === "#resume",
  );
  const closeResume = useCallback(() => {
    setResumeOpen(false);
    if (window.location.hash === "#resume") {
      history.replaceState(null, "", window.location.pathname + window.location.search);
    }
  }, []);
  const openResume = useCallback((e) => {
    e?.preventDefault();
    setSideOpen(false); // the mobile drawer gives way to the viewer
    setResumeOpen(true);
  }, []);

  return (
    <div className="ui-root">
      <Trail pointerFx={HOVER_EFFECT === "halftone"} />
      {HOVER_EFFECT === "raindrop" && <Drop />}
      <Nav
        onOpenCli={onOpenCli}
        theme={theme}
        onToggleTheme={toggle}
        switches={switches}
        sideOpen={sideOpen}
        onOpenSide={openSide}
      />
      <SideRail
        pref={pref}
        onChoose={choose}
        showCrt={showCrt}
        onToggleCrt={toggleCrt}
        open={sideOpen}
        onClose={closeSide}
        onOpenResume={openResume}
      />
      <Page onOpenCli={onOpenCli} onOpenResume={openResume} showCrt={showCrt} />
      <ResumeModal open={resumeOpen} url={CONTACT.resume} onClose={closeResume} />
    </div>
  );
}
