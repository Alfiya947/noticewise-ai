"use client";

import { useState } from "react";

export function PublicTitleHint() {
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  return (
    <details className="card">
      <summary>Get an optional AI category suggestion</summary>
      <form onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setMessage("");
        try {
          const response = await fetch("/api/category-hint", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ title: title.trim() }),
            signal: AbortSignal.timeout(8500),
          });
          if (response.status === 400) {
            setMessage("Enter a short public title without links, contact details or line breaks.");
            return;
          }
          if (!response.ok) throw Error();
          const hint = await response.json();
          setMessage(hint.category ? `Suggested category: ${hint.category} (${hint.provider}).` :
            "Cloud suggestion unavailable. Your local report is still available.");
        } catch {
          setMessage("Cloud suggestion unavailable. Your local report is still available.");
        } finally {
          setBusy(false);
        }
      }}>
        <label>
          Public notice title
          <input required minLength={3} maxLength={120} disabled={busy} value={title}
            onChange={(event) => { setTitle(event.target.value); setMessage(""); }} />
        </label>
        <p className="desc">Only this title is sent to a cloud provider. Use a public title without names or student details.</p>
        <button className="outline" disabled={busy} type="submit">{busy ? "Checking…" : "Send public title"}</button>
        <p role="status">{message}</p>
      </form>
    </details>
  );
}
