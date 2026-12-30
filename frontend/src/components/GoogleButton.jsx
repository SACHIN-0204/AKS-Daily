import React, { useContext, useEffect, useRef, useState } from "react";
import { AuthContext } from "../context/AuthContext";
import { useStoreConfig } from "../hooks/useStoreConfig";
import { useT } from "../i18n/LanguageContext";

const SCRIPT_SRC = "https://accounts.google.com/gsi/client";

const loadGoogle = () =>
  new Promise((resolve, reject) => {
    if (window.google?.accounts?.id) return resolve();
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = resolve;
    script.onerror = () => { script.remove(); reject(new Error("Google script failed to load")); };
    document.head.appendChild(script);
  });

// "Sign in with Google". Shows nothing until the server has a GOOGLE_CLIENT_ID.
const GoogleButton = ({ onSuccess }) => {
  const { login } = useContext(AuthContext);
  const { googleClientId } = useStoreConfig();
  const { lang, t, tm } = useT();
  const box = useRef(null);
  const latest = useRef({});
  const [error, setError] = useState("");
  latest.current = { login, onSuccess };

  useEffect(() => {
    if (!googleClientId) return undefined;
    let alive = true;

    const signIn = async ({ credential }) => {
      setError("");
      try {
        const res = await fetch("/api/auth/google", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ credential }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || "Google sign-in failed. Please try again.");
        latest.current.login({
          id: data._id,
          name: data.username,
          email: data.email || "",
          phone: data.phone || "",
          role: data.role || "user",
          token: data.token,
        });
        latest.current.onSuccess?.();
      } catch (err) {
        if (alive) setError(err.message);
      }
    };

    loadGoogle()
      .then(() => {
        if (!alive || !box.current) return;
        window.google.accounts.id.initialize({ client_id: googleClientId, callback: signIn });
        box.current.innerHTML = "";
        window.google.accounts.id.renderButton(box.current, { theme: "outline", size: "large", text: "continue_with", width: 280, locale: lang });
      })
      .catch(() => { if (alive) setError(t("google.unavailable")); });

    return () => { alive = false; };
  }, [googleClientId, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!googleClientId) return null;
  return (
    <div style={{ marginTop: 16 }}>
      <div ref={box} style={{ display: "flex", justifyContent: "center", minHeight: 40 }} />
      {error && <div className="auth-message error">{tm(error)}</div>}
    </div>
  );
};

export default GoogleButton;
