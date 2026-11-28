import { useState } from 'react';
import { Outlet } from 'react-router-dom';
import { Bg, Brand } from '../App';

// Opened at /saksham. Not linked anywhere. Access is by password only.
export default function AdminShell() {
  const [tok, setTok] = useState(sessionStorage.getItem('kp_admin'));
  const [pw, setPw] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);

  async function login(e: any) {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      const r = await fetch('/api/admin-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: pw }) });
      const j = await r.json();
      if (j.status !== 'success') throw new Error(j.error?.message || 'Sign in failed');
      sessionStorage.setItem('kp_admin', j.data.token); setTok(j.data.token); setPw('');
    } catch (x: any) { setErr(x.message); }
    setBusy(false);
  }

  if (!tok) return (<><Bg /><div className="wrap"><nav className="top"><Brand /></nav>
    <form className="glass pay" style={{ textAlign: 'left' }} onSubmit={login}>
      <h2>Admin access</h2>
      <label>Password</label><input type="password" autoComplete="current-password" required value={pw} onChange={(e) => setPw(e.target.value)} />
      <p className="err">{err}</p><button disabled={busy} style={{ width: '100%' }}>{busy ? 'Checking…' : 'Sign in'}</button>
    </form></div></>);

  return (<><Bg /><div className="wrap"><nav className="top"><Brand />
    <div className="links"><button className="ghost sm" onClick={() => { sessionStorage.removeItem('kp_admin'); setTok(null); }}>Admin sign out</button></div></nav>
    <Outlet /></div></>);
}
