import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dash, inr, when } from '../lib';

export default function AdminPlans() {
  const [d, setD] = useState<any>(null); const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const [f, setF] = useState({ name: '', price_rupees: '', txn_limit: '', call_limit: '', days: '' });
  const load = () => dash({ action: 'admin_plans' }).then(setD).catch((e) => { setBad(true); setMsg(e.message); });
  useEffect(() => { load(); }, []);
  const act = async (body: any, ok: string) => { try { await dash(body); setBad(false); setMsg(ok); load(); } catch (e: any) { setBad(true); setMsg(e.message); } };
  if (!d) return <p className={bad ? 'err' : 'mute'}>{msg || 'Loading…'}</p>;
  const pill = (s: string) => <span className={`pill ${s === 'approved' ? 'approved' : s === 'none' ? 'EXPIRED' : 'pending'}`}>{s}</span>;
  return (<>
    <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><h2>Plans &amp; merchants</h2><Link to="/saksham" className="btn ghost">Back to admin</Link></div>
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <h3 style={{ margin: '14px 0 8px' }}>Merchants</h3>
    <div className="glass scroll"><table><thead><tr><th>Business</th><th>Paytm MID</th><th>KYC</th><th>Plan</th><th>Ends</th><th>Transactions</th><th>API calls</th><th>Action</th></tr></thead>
      <tbody>{d.merchants.map((m: any) => <tr key={m.user_id}>
        <td>{m.business || '–'}<br /><small className="mute">{m.email}</small></td><td>{pill(m.mid)}</td><td>{pill(m.kyc)}</td><td>{m.plan}</td><td>{m.ends_at ? when(m.ends_at) : '–'}</td>
        <td>{m.txn_used} / {m.txn_limit}</td><td>{m.call_used} / {m.call_limit}</td>
        <td className="act"><select aria-label="Grant plan" defaultValue="" onChange={(e) => e.target.value && act({ action: 'admin_grant', user_id: m.user_id, plan_id: e.target.value }, `Granted ${e.target.selectedOptions[0].text} to ${m.email}.`)}>
            <option value="">Grant plan…</option>{d.plans.map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {m.ends_at && <button className="sm ghost" onClick={() => act({ action: 'admin_switch_off', user_id: m.user_id }, 'Paid plan switched off. The merchant is back on Free.')}>Switch off</button>}</td></tr>)}</tbody></table></div>
    <h3 style={{ margin: '18px 0 8px' }}>Plans</h3>
    <div className="glass scroll"><table><thead><tr><th>Plan</th><th>Price</th><th>Transactions</th><th>API calls</th><th>Valid for</th><th></th></tr></thead>
      <tbody>{d.plans.map((p: any) => <tr key={p.id}><td>{p.name}</td><td>{p.price_paise ? inr(p.price_paise) : 'Free always'}</td><td>{p.txn_limit.toLocaleString('en-IN')}</td><td>{p.call_limit.toLocaleString('en-IN')}</td><td>{p.days ? `${p.days} days` : 'No expiry'}</td>
        <td><button className="sm ghost" disabled={!p.days} onClick={() => act({ action: 'admin_plan_delete', id: p.id }, 'Plan deleted.')}>Delete</button></td></tr>)}</tbody></table></div>
    <div className="glass" style={{ marginTop: 14 }}><h3>Add a paid plan</h3>
      <div className="row" style={{ margin: '8px 0 0' }}>
        {([['name', 'Plan name', 'text'], ['price_rupees', 'Price in ₹', 'number'], ['txn_limit', 'Transactions', 'number'], ['call_limit', 'API calls', 'number'], ['days', 'Days valid', 'number']] as const).map(([k, ph, t]) =>
          <input key={k} type={t} aria-label={ph} placeholder={ph} value={(f as any)[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />)}</div>
      <div className="row"><button onClick={() => act({ action: 'admin_plan_add', ...f }, 'Plan added.')}>Add plan</button></div></div>
    <h3 style={{ margin: '18px 0 8px' }}>Plan and demo payments received</h3>
    <div className="glass scroll"><table><thead><tr><th>Time</th><th>For</th><th>From</th><th>Amount</th><th>Status</th><th>UTR</th></tr></thead>
      <tbody>{d.payments.map((o: any) => <tr key={o.order_id}><td>{when(o.created_at)}</td><td>{o.purpose === 'plan' ? `${o.plan} plan` : 'Demo'}</td><td>{o.merchant}</td><td>{inr(o.amount_paise)}</td><td><span className={`pill ${o.status}`}>{o.status}</span></td><td>{o.utr ?? '–'}</td></tr>)}</tbody></table>
      {d.payments.length === 0 && <p className="mute">Plan purchases and demo payments appear here.</p>}</div>
  </>);
}
