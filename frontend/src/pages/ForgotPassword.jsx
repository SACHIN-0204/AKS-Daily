import React, { useContext, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthContext } from "../context/AuthContext";
import GoogleButton from "../components/GoogleButton";
import { useT } from "../i18n/LanguageContext";
import "../styles/register.css";

const ForgotPassword = () => {
  const [step, setStep] = useState("email"); // "email" | "reset"
  const [form, setForm] = useState({ email: "", otp: "", password: "", confirm: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ type: "", text: "" });
  const { login } = useContext(AuthContext);
  const { t, tm } = useT();
  const navigate = useNavigate();

  const change = (e) => setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));

  const post = async (url, body) => {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || "Something went wrong. Please try again.");
    return data;
  };

  const run = async (action) => {
    setMessage({ type: "", text: "" });
    setBusy(true);
    try {
      await action();
    } catch (err) {
      setMessage({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (e) => {
    e.preventDefault();
    run(async () => {
      const data = await post("/api/auth/forgot-password", { email: form.email });
      setStep("reset");
      setMessage({ type: "success", text: data.message });
    });
  };

  const reset = (e) => {
    e.preventDefault();
    if (form.password !== form.confirm) {
      setMessage({ type: "error", text: t("forgot.mismatch") });
      return;
    }
    run(async () => {
      const data = await post("/api/auth/reset-password", { email: form.email, otp: form.otp, password: form.password });
      login({
        id: data._id,
        name: data.username,
        email: data.email,
        phone: data.phone || "",
        role: data.role || "user",
        token: data.token,
      });
      navigate("/");
    });
  };

  const field = (name, label, props) => (
    <div className="form-group">
      <label htmlFor={`forgot-${name}`}>{label}</label>
      <input id={`forgot-${name}`} name={name} value={form[name]} onChange={change} required {...props} />
    </div>
  );

  const notice = message.text && <div className={`auth-message ${message.type}`}>{tm(message.text)}</div>;

  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-hero">
          <h1>{t("forgot.title")}</h1>
          <p>{t("forgot.subtitle")}</p>
        </div>

        <div className="auth-form-wrap">
          {step === "email" ? (
            <form className="auth-form" onSubmit={sendCode}>
              {field("email", t("login.email"), { type: "email", autoComplete: "email" })}
              {notice}
              <button className="auth-btn" type="submit" disabled={busy}>
                {busy ? t("phone.sending") : t("phone.sendCode")}
              </button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={reset}>
              {notice}
              {field("otp", t("forgot.code"), { inputMode: "numeric", maxLength: 6, pattern: "[0-9]{6}", autoComplete: "one-time-code" })}
              {field("password", t("forgot.newPassword"), { type: "password", minLength: 8, maxLength: 72, autoComplete: "new-password" })}
              <p>{t("forgot.rule")}</p>
              {field("confirm", t("forgot.confirm"), { type: "password", autoComplete: "new-password" })}
              <button className="auth-btn" type="submit" disabled={busy}>
                {busy ? t("phone.checking") : t("forgot.submit")}
              </button>
              <button
                type="button"
                className="back-link"
                style={{ background: "none", border: 0, cursor: "pointer" }}
                onClick={() => { setStep("email"); setMessage({ type: "", text: "" }); }}
              >
                {t("forgot.again")}
              </button>
            </form>
          )}

          <GoogleButton onSuccess={() => navigate("/")} />
          <p className="auth-link"><Link to="/login">{t("forgot.back")}</Link></p>
        </div>
      </div>
    </div>
  );
};

export default ForgotPassword;
