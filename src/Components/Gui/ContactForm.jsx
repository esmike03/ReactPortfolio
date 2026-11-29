import { useState } from "react";
import { FiAlertCircle, FiCheck, FiSend } from "react-icons/fi";
import { CONTACT } from "../Terminal/data";

/* Contact form for the friendly mode.

   Messages go through Web3Forms (web3forms.com), which emails them to the
   address the access key was created for. No backend needed, so it works
   as-is on vercel.app. The access key is meant to sit in the page: it can
   only send to that one inbox. Set it as VITE_WEB3FORMS_KEY in .env.local
   for dev and in the Vercel project's Environment Variables for deploys.

   Without a key the form still works: it opens the visitor's email app
   with the message filled in. */
const ENDPOINT = "https://api.web3forms.com/submit";
const ACCESS_KEY = import.meta.env.VITE_WEB3FORMS_KEY;
const MAX = { name: 80, email: 120, message: 2000 };
const TIMEOUT_MS = 15000;

export default function ContactForm() {
  // idle | sending | sent | error
  const [status, setStatus] = useState("idle");
  const [sentTo, setSentTo] = useState("");
  const [length, setLength] = useState(0);

  async function onSubmit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") || "").trim();
    const email = String(data.get("email") || "").trim();
    const message = String(data.get("message") || "").trim();

    // Hidden field a person never sees: a bot that fills it gets a fake
    // success and nothing is sent.
    if (data.get("botcheck")) {
      setStatus("sent");
      return;
    }

    const subject = `Portfolio inquiry from ${name}`;
    if (!ACCESS_KEY) {
      const body = `${message}\n\n— ${name} (${email})`;
      window.location.href = `mailto:${CONTACT.email}?subject=${encodeURIComponent(
        subject,
      )}&body=${encodeURIComponent(body)}`;
      return;
    }

    setStatus("sending");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
    try {
      const r = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          access_key: ACCESS_KEY,
          subject,
          from_name: "Portfolio contact form",
          name,
          email,
          message,
        }),
        signal: ctrl.signal,
      });
      const res = await r.json().catch(() => null);
      if (!r.ok || !res?.success) throw new Error(res?.message || `HTTP ${r.status}`);
      setSentTo(email);
      setStatus("sent");
      form.reset();
      setLength(0);
    } catch {
      setStatus("error");
    } finally {
      clearTimeout(timer);
    }
  }

  if (status === "sent") {
    return (
      <div className="ui-form ui-form-done" role="status">
        <span className="ui-form-done-icon">
          <FiCheck aria-hidden="true" />
        </span>
        <p className="ui-form-done-title">Message sent. Thank you!</p>
        <p className="ui-note">
          {sentTo
            ? `I'll get back to you at ${sentTo}, usually within a day or two.`
            : "I'll get back to you soon."}
        </p>
        <button type="button" className="ui-form-again" onClick={() => setStatus("idle")}>
          Send another message
        </button>
      </div>
    );
  }

  const sending = status === "sending";
  return (
    <form className="ui-form" onSubmit={onSubmit} data-trail-off aria-busy={sending}>
      <div className="ui-form-row">
        <label className="ui-field">
          <span>Name</span>
          <input
            name="name"
            type="text"
            autoComplete="name"
            required
            maxLength={MAX.name}
            placeholder="Your name"
            disabled={sending}
          />
        </label>
        <label className="ui-field">
          <span>Email</span>
          <input
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={MAX.email}
            placeholder="you@example.com"
            disabled={sending}
          />
        </label>
      </div>

      <label className="ui-field">
        <span>Message</span>
        <textarea
          name="message"
          required
          minLength={10}
          maxLength={MAX.message}
          rows={5}
          placeholder="What are you building? A sentence or two is plenty."
          onInput={(e) => setLength(e.currentTarget.value.length)}
          disabled={sending}
        />
      </label>

      {/* Honeypot: off-screen and skipped by keyboard and screen readers. */}
      <input
        className="ui-hp"
        type="checkbox"
        name="botcheck"
        tabIndex={-1}
        autoComplete="off"
        aria-hidden="true"
      />

      <div className="ui-form-foot">
        <span className="ui-form-count" aria-hidden="true">
          {length} / {MAX.message}
        </span>
        <button type="submit" className="ui-send" disabled={sending}>
          <FiSend aria-hidden="true" />
          {sending ? "Sending…" : ACCESS_KEY ? "Send message" : "Send via email app"}
        </button>
      </div>

      <p className="ui-form-status is-error" role="alert" hidden={status !== "error"}>
        <FiAlertCircle aria-hidden="true" />
        <span>
          It didn&apos;t go through. Please try again, or email me at{" "}
          <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a>.
        </span>
      </p>
    </form>
  );
}
