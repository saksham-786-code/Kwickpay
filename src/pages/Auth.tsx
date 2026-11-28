import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../lib';
import { Bg, Brand } from '../App';

export default function Auth() {
  const [mode, setMode] = useState<'in' | 'up' | 'forgot'>('in');
  const [f, setF] = useState({ email: '', password: '', name: '' });
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false); const [busy, setBusy] = useState(false);
  const nav = useNavigate();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });

  async function submit(e: any) {
    e.preventDefault(); setBusy(true); setMsg('');
    let error: any;
    if (mode === 'in') ({ error } = await supabase.auth.signInWithPassword({ email: f.email, password: f.password }));
    else if (mode === 'up') {
      const r = await supabase.auth.signUp({ email: f.email, password: f.password, options: { data: { business_name: f.name } } });
      error = r.error; if (!error && !r.data.session) { setBad(false); setMsg('Check your email to confirm your account, then sign in.'); setBusy(false); return; }
    } else {
      ({ error } = await supabase.auth.resetPasswordForEmail(f.email, { redirectTo: location.origin + '/reset-password' }));
      if (!error) { setBad(false); setMsg('Reset link sent. Check your email.'); setBusy(false); return; }
    }
    setBusy(false);
    if (error) { setBad(true); setMsg(error.message); } else nav('/dashboard');
  }

  return (<><Bg /><div className="wrap"><nav className="top"><Brand /></nav>
    <form className="glass pay" style={{ textAlign: 'left' }} onSubmit={submit}>
      <h2>{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create your account' : 'Reset your password'}</h2>
      {mode === 'up' && <><label>Business name</label><input required value={f.name} onChange={set('name')} /></>}
      <label>Email</label><input type="email" required value={f.email} onChange={set('email')} />
      {mode !== 'forgot' && <><label>Password</label><input type="password" required minLength={8} value={f.password} onChange={set('password')} /></>}
      <p className={bad ? 'err' : 'ok'}>{msg}</p>
      <button disabled={busy} style={{ width: '100%' }}>{mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}</button>
      <p className="mute">
        {mode !== 'in' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('in'); }}>Sign in</a>}{' '}
        {mode !== 'up' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('up'); }}>Create account</a>}{' '}
        {mode === 'in' && <a href="#" onClick={(e) => { e.preventDefault(); setMode('forgot'); }}>Forgot password?</a>}
      </p>
    </form></div></>);
}

export function ResetPassword() {
  const [p, setP] = useState(''); const [msg, setMsg] = useState(''); const nav = useNavigate();
  return (<><Bg /><div className="wrap"><nav className="top"><Brand /></nav>
    <form className="glass pay" style={{ textAlign: 'left' }} onSubmit={async (e) => {
      e.preventDefault(); const { error } = await supabase.auth.updateUser({ password: p });
      error ? setMsg(error.message) : nav('/dashboard'); }}>
      <h2>Choose a new password</h2>
      <label>New password</label><input type="password" minLength={8} required value={p} onChange={(e) => setP(e.target.value)} />
      <p className="err">{msg}</p><button style={{ width: '100%' }}>Save password</button>
    </form></div></>);
}
