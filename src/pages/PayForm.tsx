import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Bg, Brand } from '../App';
import { inr } from '../lib';

export type FormView = {
  type: 'payment' | 'donation'; title: string; description: string; amounts: number[]; allow_custom: boolean; min: number;
  ask_name: boolean; ask_email: boolean; ask_phone: boolean; button_text: string;
  goal?: number | null; show_goal?: boolean; raised?: number; donations?: number;
};
const rs = (p: number) => inr(p).replace('.00', '');

export function GoalBar({ f }: { f: FormView }) {
  if (f.type !== 'donation' || !f.show_goal || !f.goal) return null;
  const raised = Number(f.raised ?? 0), pc = Math.min(100, Math.floor((raised / f.goal) * 100));
  return (<div style={{ margin: '14px 0 4px' }}>
    <div className="row" style={{ justifyContent: 'space-between', margin: '0 0 6px' }}><b className="num" style={{ fontSize: 22 }}>{rs(raised)}</b><span className="mute">raised of {rs(Number(f.goal))} goal</span></div>
    <div className="bar big" role="progressbar" aria-label="Donation progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pc}><i style={{ width: `${pc}%` }} /></div>
    <div className="row" style={{ justifyContent: 'space-between', margin: '6px 0 0', fontSize: 13 }}>
      <span className="mute">{pc >= 100 ? 'Goal reached. Thank you!' : `${pc}% funded`}</span>
      <span className="mute">{f.donations ?? 0} {f.donations === 1 ? 'donation' : 'donations'}</span></div></div>);
}

export function FormCard({ f, onSubmit }: { f: FormView; onSubmit: (amount: string, payer: { name: string; email: string; phone: string }) => Promise<void> }) {
  const [sel, setSel] = useState(0); const [custom, setCustom] = useState('');
  const [p, setP] = useState({ name: '', email: '', phone: '' }); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const submit = async () => {
    const amt = custom.trim() || (sel ? String(sel / 100) : '');
    if (!amt) return setErr(f.allow_custom ? 'Choose or enter an amount.' : 'Choose an amount.');
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(amt) || Math.round(Number(amt) * 100) < f.min || Number(amt) > 100000)
      return setErr(`Enter an amount from ${rs(f.min)} to ₹1,00,000, with up to 2 decimals.`);
    if (f.ask_name && p.name.trim().length < 2) return setErr('Enter your full name.');
    if (f.ask_email && !/^\S+@\S+\.\S+$/.test(p.email)) return setErr('Enter a valid email address.');
    if (f.ask_phone && !/^[6-9]\d{9}$/.test(p.phone.replace(/\D/g, '').slice(-10))) return setErr('Enter a valid 10-digit phone number.');
    setBusy(true); setErr('');
    try { await onSubmit(amt, p); } catch (e: any) { setErr(e.message); setBusy(false); }
  };
  return (<div className="glass">
    <h2>{f.title || 'Your form title'}</h2><p className="mute">{f.description || 'A short description appears here.'}</p>
    <GoalBar f={f} />
    {f.amounts.length > 0 && <div className="row" style={{ margin: '12px 0 0' }}>{f.amounts.map((a) =>
      <button key={a} className={`chip${sel === a && !custom ? ' on' : ''}`} onClick={() => { setSel(a); setCustom(''); }}>{rs(a)}</button>)}</div>}
    {f.allow_custom && <><label>{f.amounts.length ? 'Or enter another amount' : 'Amount'} (₹, minimum {rs(f.min)})</label>
      <input inputMode="decimal" placeholder="Enter amount" value={custom} onChange={(e) => { setCustom(e.target.value); setSel(0); }} /></>}
    {f.ask_name && <><label>Full name</label><input autoComplete="name" value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></>}
    {f.ask_email && <><label>Email</label><input type="email" autoComplete="email" value={p.email} onChange={(e) => setP({ ...p, email: e.target.value })} /></>}
    {f.ask_phone && <><label>Phone</label><input inputMode="tel" autoComplete="tel" value={p.phone} onChange={(e) => setP({ ...p, phone: e.target.value })} /></>}
    <p className="err">{err}</p>
    <button disabled={busy} style={{ width: '100%' }} onClick={submit}>{f.button_text || 'Pay now'}</button>
    <p className="mute" style={{ fontSize: 13, margin: '10px 0 0' }}>Pay by UPI. Your payment is confirmed automatically.</p>
  </div>);
}

// Public page: /pay/:slug. If the link was revoked or its goal was reached, the server returns 404 and the link is dead.
export default function PayForm() {
  const { slug } = useParams(); const nav = useNavigate();
  const [f, setF] = useState<FormView | null>(null); const [dead, setDead] = useState(false);
  useEffect(() => {
    let stop = false;
    const load = async () => {
      try {
        const r = await fetch(`/api/form?slug=${slug}`); const j = await r.json();
        if (j.status !== 'success') { setDead(true); return; }
        setF(j.data);
      } catch {}
      if (!stop) setTimeout(load, 5000);      // keeps the progress bar live
    };
    load(); return () => { stop = true; };
  }, [slug]);
  async function submit(amount: string, payer: any) {
    const r = await fetch('/api/form', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ slug, amount, ...payer }) });
    const j = await r.json();
    if (j.status !== 'success') { if (j.error?.code === 'link_inactive') setDead(true); throw new Error(j.error?.message || 'Could not start the payment'); }
    nav(`/checkout/${j.data.order_id}`);
  }
  return (<><Bg /><div className="wrap"><nav className="top"><Brand /></nav>
    <div className="pay" style={{ textAlign: 'left', maxWidth: 460 }}>
      {dead ? <div className="glass" style={{ textAlign: 'center' }}><h2>This link is no longer active</h2><p className="mute">The payment link was revoked, or its goal has been reached. Thank you for your support.</p><Link className="btn" to="/">Go to KwickPay</Link></div>
        : f ? <FormCard f={f} onSubmit={submit} /> : <p className="mute">Loading…</p>}
    </div></div></>);
}
