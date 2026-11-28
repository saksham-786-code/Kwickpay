import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { supabase, dash, inr, when } from '../lib';

const bar = (label: string, used: number, cap: number) => {
  const pc = Math.min(100, Math.round((used / cap) * 100));
  return (<div style={{ margin: '12px 0' }}><div className="row" style={{ justifyContent: 'space-between', margin: '0 0 6px' }}><span>{label}</span><span className="mute">{used.toLocaleString('en-IN')} of {cap.toLocaleString('en-IN')} used</span></div>
    <div className="bar big"><i style={{ width: `${pc}%` }} /></div></div>);
};

export default function Plan() {
  const nav = useNavigate(); const [d, setD] = useState<any>(null); const [msg, setMsg] = useState('');
  useEffect(() => {
    Promise.all([
      supabase.from('plans').select('id,name,price_paise,txn_limit,call_limit,days').order('price_paise'),
      supabase.from('subscriptions').select('plan_id,ends_at,txn_used,call_used').maybeSingle(),
      supabase.from('orders').select('order_id,plan_id,amount_paise,status,created_at').eq('purpose', 'plan').order('created_at', { ascending: false }).limit(20),
    ]).then(([p, s, o]) => setD({ plans: p.data ?? [], sub: s.data, hist: o.data ?? [] }));
  }, []);
  if (!d) return null;
  const free = d.plans.find((x: any) => x.days === 0), cur = d.plans.find((x: any) => x.id === d.sub?.plan_id) ?? free;
  const lapsed = cur.days > 0 && (!d.sub?.ends_at || new Date(d.sub.ends_at).getTime() < Date.now());   // the server also drops it to Free on the next call
  const eff = lapsed ? free : cur, used = lapsed ? { t: 0, c: 0 } : { t: d.sub?.txn_used ?? 0, c: d.sub?.call_used ?? 0 };
  const buy = async (id: string) => { try { const r = await dash({ action: 'buy_plan', plan_id: id }); nav(`/checkout/${r.order_id}`); } catch (e: any) { setMsg(e.message); } };
  return (<>
    <h2>Plan &amp; usage</h2><p className="err">{msg}</p>
    <div className="glass">
      <div className="row" style={{ margin: '0 0 6px' }}><span className="pill approved">Active</span><b>{eff.name} plan</b></div>
      <p className="mute" style={{ margin: 0 }}>{eff.days ? `Ends ${when(d.sub.ends_at)}.` : 'Free forever. No payment needed.'}{lapsed ? ` Your ${cur.name} plan ended, so you are back on Free.` : ''}</p>
      {bar('Transactions', used.t, eff.txn_limit)}{bar('API calls', used.c, eff.call_limit)}
      <p className="mute" style={{ marginBottom: 0 }}>When a paid plan ends you return to the Free plan. If you use up your limits, the API stops until you upgrade.</p>
    </div>
    <h3 style={{ margin: '18px 0 8px' }}>Choose a plan</h3>
    <div className="grid3">{d.plans.map((x: any) => <div className="glass" key={x.id}><h3>{x.name}</h3>
      <div className="num" style={{ fontSize: 26 }}>{x.price_paise ? inr(x.price_paise).replace('.00', '') : 'Free'}</div>
      <p className="mute">{x.txn_limit.toLocaleString('en-IN')} transactions<br />{x.call_limit.toLocaleString('en-IN')} API calls<br />{x.days ? `${x.days} days` : 'No expiry, free always'}</p>
      {eff.id === x.id && <span className="pill approved">Current plan</span>}{' '}
      {x.price_paise > 0 && <button className="sm" onClick={() => buy(x.id)}>{eff.id === x.id ? 'Extend for ' : 'Pay '}{inr(x.price_paise).replace('.00', '')}{eff.id === x.id ? '' : ' to activate'}</button>}</div>)}</div>
    <p className="mute">You pay KwickPay by UPI QR. Your plan switches on automatically as soon as Paytm confirms the payment.</p>
    <h3 style={{ margin: '18px 0 8px' }}>Plan payments</h3>
    <div className="glass scroll"><table><thead><tr><th>Date</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
      <tbody>{d.hist.map((o: any) => <tr key={o.order_id}><td>{when(o.created_at)}</td><td>{d.plans.find((x: any) => x.id === o.plan_id)?.name}</td><td>{inr(o.amount_paise)}</td><td><span className={`pill ${o.status}`}>{o.status}</span></td></tr>)}</tbody></table>
      {d.hist.length === 0 && <p className="mute">No plan payments yet.</p>}</div>
  </>);
}
