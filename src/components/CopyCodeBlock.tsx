"use client";

import { useEffect, useRef, useState } from "react";

type CopyState = "idle" | "copied" | "failed";

interface CopyCodeBlockProps {
  code: string;
  label?: string;
  className?: string;
}

export default function CopyCodeBlock({
  code,
  label = "código",
  className,
}: CopyCodeBlockProps) {
  const [state, setState] = useState<CopyState>("idle");
  const [announcement, setAnnouncement] = useState("");
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMessageRef = useRef("");

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy() {
    if (timerRef.current) clearTimeout(timerRef.current);
    let nextState: CopyState = "copied";
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(code);
    } catch {
      nextState = "failed";
    }

    setState(nextState);
    let message = nextState === "copied" ? "Copiado" : "No se pudo copiar";
    if (message === lastMessageRef.current) {
      message += "\u00a0";
    }
    lastMessageRef.current = message;
    setAnnouncement("");
    requestAnimationFrame(() => setAnnouncement(message));

    timerRef.current = setTimeout(() => {
      setState("idle");
      setAnnouncement("");
    }, 2000);
  }

  return (
    <div className={className ? `copyable ${className}` : "copyable"}>
      <span className="copy-wrap">
        <button
          type="button"
          className="copy-btn"
          data-copied={state === "copied" ? "" : undefined}
          data-failed={state === "failed" ? "" : undefined}
          aria-label={`Copiar ${label}`}
          onClick={handleCopy}
        >
          {state === "copied"
            ? "Copiado"
            : state === "failed"
              ? "Error"
              : "Copiar"}
        </button>
        <span className="copy-tip" role="status" aria-live="polite">
          {announcement}
        </span>
      </span>
      <pre tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
