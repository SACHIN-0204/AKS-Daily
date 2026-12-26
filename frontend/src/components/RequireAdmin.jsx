import React, { useContext, useEffect, useState } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';

// Guards every /admin screen. The role saved in the browser can be edited by anyone, so the server
// is asked who this token really belongs to. Nothing renders until it says "admin".
// (This protects the screens only. The API enforces access by itself.)
const RequireAdmin = () => {
  const { user, logout } = useContext(AuthContext);
  const token = user?.token;
  const [check, setCheck] = useState({ token: null, result: null });

  useEffect(() => {
    if (!token) return undefined;
    let cancelled = false;
    const verify = async () => {
      let result = 'error';
      try {
        const res = await fetch('/api/me', { headers: { Authorization: `Bearer ${token}` } });
        if (res.status === 401) result = 'expired';
        else if (res.ok) result = (await res.json()).role === 'admin' ? 'admin' : 'denied';
      } catch {
        // offline or bad response: stays "error", which shows nothing private
      }
      if (cancelled) return;
      setCheck({ token, result });
      if (result === 'expired') logout();
    };
    verify();
    return () => { cancelled = true; };
    // logout is recreated on every render; only a new token needs a new check
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  if (!token) return <Navigate to="/login" replace />;

  const result = check.token === token ? check.result : null;
  if (result === 'admin') return <Outlet />;
  if (result === 'denied') return <Navigate to="/" replace />;
  if (result === 'error') return <div role="alert" style={boxStyle}>Could not confirm your access. Please reload the page.</div>;
  return <div style={boxStyle}>Checking access…</div>;
};

const boxStyle = { minHeight: '50vh', display: 'grid', placeItems: 'center' };

export default RequireAdmin;
