import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

function chime() {
  try { const c = new AudioContext();
    [660, 880, 1320].forEach((f, i) => { const o = c.createOscillator(), g = c.createGain(), t = c.currentTime + i * 0.12;
      o.frequency.value = f; o.connect(g); g.connect(c.destination); g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.4); o.start(t); o.stop(t + 0.4); });
  } catch {}
}

export default function Checkout() {
  const { id } = useParams(); const [o, setO] = useState<any>(null); const [err, setErr] = useState('');
  const [left, setLeft] = useState(600); const done = useRef(false);

  useEffect(() => { document.body.classList.add('co-page'); return () => document.body.classList.remove('co-page'); }, []);

  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const r = await fetch(`/api/order?id=${id}`); const j = await r.json();
        if (j.status !== 'success') { setErr(j.error?.message || 'Order not found'); return; }
        if (j.data.status === 'PAID' && !done.current) { done.current = true; chime(); }
        setO(j.data);
        if (j.data.status !== 'PENDING') return;          // stop polling on PAID / EXPIRED / FAILED
      } catch {}
      if (!stop) setTimeout(poll, 5000);
    };
    poll(); return () => { stop = true; };
  }, [id]);

  useEffect(() => {
    if (!o) return;
    const t = setInterval(() => setLeft(Math.max(0, Math.round((new Date(o.expires_at).getTime() - Date.now()) / 1000))), 1000);
    return () => clearInterval(t);
  }, [o]);

  const mm = String(Math.floor(left / 60)).padStart(2, '0'), ss = String(left % 60).padStart(2, '0');
  const title: string = o ? (o.title || o.merchant) : '';
  return (<div className="co"><div className="co-card">
    {o && <div className="co-head">
      <div className="co-mer"><span className="co-logo">{title.charAt(0).toUpperCase()}</span>
        <div><div className="co-name">{title}</div><div className="co-sub">{o.purpose !== 'payment' ? 'Paid to KwickPay · ' : ''}Order {o.order_id}</div></div></div>
      <div className="co-amt"><small>Amount payable</small><b>₹{o.amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</b></div></div>}

    {err && <div className="co-body"><h2 className="co-h">Payment not found</h2><p className="co-p">{err}</p><Link className="co-btn" to="/">Back to KwickPay</Link></div>}
    {!o && !err && <div className="co-body"><p className="co-p">Loading your payment…</p></div>}

    {o?.status === 'PENDING' && <div className="co-body">
      <div className="co-qrbox"><div className="co-qr"><img alt="UPI QR code" style={{ width: '100%', display: 'block' }} src={`/api/qr/${o.order_id}.svg`} /></div></div>
      <p className="co-tip">Scan this QR with any UPI app to pay. We confirm it automatically.</p>
      <div className="co-bar"><i style={{ width: `${(left / 600) * 100}%` }} /></div>
      <div className="co-time">Expires in <b>{mm}:{ss}</b></div>
      <a className="co-btn co-mob" href={o.upi_uri}>Pay with UPI app</a>
    </div>}

    {o?.status === 'PAID' && <div className="co-body">
      <div className="co-tick">✓</div><h2 className="co-h">{o.thanks || 'Payment received'}</h2><p className="co-p">You can close this page.</p>
      {o.purpose === 'plan' && <Link className="co-btn" to="/dashboard/plan">View your plan</Link>}
      {o.form_slug && <Link className="co-btn" to={`/pay/${o.form_slug}`}>Back to the form</Link>}
      {o.closed && <p className="co-ok">This link is now closed. Thank you for your support!</p>}
      <div className="confetti">{Array.from({ length: 50 }, (_, i) => <span key={i} style={{ left: `${Math.random() * 100}%`, background: ['#2563eb', '#22b8f0', '#fbbf24', '#34d399'][i % 4], animationDuration: `${2 + Math.random() * 2}s`, animationDelay: `${Math.random()}s` }} />)}</div>
    </div>}

    {(o?.status === 'EXPIRED' || o?.status === 'FAILED') && <div className="co-body">
      <div className="co-tick co-x">×</div><h2 className="co-h">{o.status === 'EXPIRED' ? 'This payment expired' : 'Payment failed'}</h2>
      <p className="co-p">Go back and {o.status === 'EXPIRED' ? 'start a new payment' : 'try again'}.</p></div>}

    <div className="co-foot">
      <svg className="co-lock" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1d4ed8" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z" /><path d="M9 12l2 2 4-4" /></svg>
      <span>Secured by <a href={window.location.origin} target="_blank" rel="noopener noreferrer">KwickPay</a> payment gateway</span>
    </div>
  </div></div>);
}
