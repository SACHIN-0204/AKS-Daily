import React, { useEffect, useState } from 'react';
import { useT } from '../i18n/LanguageContext';

// The discount needs a college email proven with a code. The server decides who is eligible;
// this card only shows the steps.
const StudentDiscount = ({ token, checked, onToggle, onVerified }) => {
  const { t, tm } = useT();
  const [verified, setVerified] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const call = async (url, body) => {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'Something went wrong. Please try again.');
    return data;
  };

  useEffect(() => {
    if (!checked) return;
    call('/api/me/student').then((d) => setVerified(d.email || '')).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checked, token]);

  const run = async (action) => {
    setBusy(true);
    setError('');
    try { await action(); } catch (e) { setError(tm(e.message)); }
    setBusy(false);
  };
  const send = () => run(async () => {
    await call('/api/me/student', { email: email.trim() });
    setSent(true);
  });
  const verify = () => run(async () => {
    const data = await call('/api/me/student/verify', { otp: code });
    setVerified(data.email || '');
    onVerified();
  });
  // These inputs sit inside the order form: Enter must not place the order
  const onEnter = (action) => (e) => { if (e.key === 'Enter') { e.preventDefault(); action(); } };

  return (
    <div className="student-bypass-card">
      <label className="student-toggle">
        <input type="checkbox" checked={checked} onChange={(e) => onToggle(e.target.checked)} /> {t('checkout.student')}
      </label>
      <p>{t('checkout.studentText')}</p>
      {checked && verified && <small style={{ color: '#1f8a43' }}>{t('checkout.studentVerified')} {verified}</small>}
      {checked && !verified && (
        <>
          <input className="student-input" type="email" placeholder={t('checkout.studentPlaceholder')} value={email} onChange={(e) => setEmail(e.target.value)} onKeyDown={onEnter(send)} />
          <button type="button" className="view-details-button" disabled={busy || !email.trim()} onClick={send}>{t('checkout.studentSend')}</button>
          {sent && (
            <>
              <input className="student-input" inputMode="numeric" maxLength={6} placeholder={t('checkout.studentCode')} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} onKeyDown={onEnter(verify)} />
              <button type="button" className="view-details-button" disabled={busy || code.length !== 6} onClick={verify}>{t('checkout.studentVerify')}</button>
            </>
          )}
          {error && <small role="alert" style={{ color: '#c0392b' }}>{error}</small>}
        </>
      )}
    </div>
  );
};

export default StudentDiscount;
