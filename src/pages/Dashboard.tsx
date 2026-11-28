import { useEffect, useState } from 'react';
import { supabase, inr, when } from '../lib';

export function Overview() {
  const [rows, setRows] = useState<any[]>([]);
  useEffect(() => {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    supabase.from('orders').select('amount_paise,status').eq('purpose', 'payment').gte('created_at', d.toISOString()).then(({ data }) => setRows(data || []));
  }, []);
  const paid = rows.filter((r) => r.status === 'PAID');
  const vol = paid.reduce((s, r) => s + r.amount_paise, 0);
  return (<>
    <h2 style={{ margin: '0 0 14px' }}>Today</h2>
    <div className="stats">
      <div className="glass stat"><small>Volume</small><div className="num">{inr(vol)}</div></div>
      <div className="glass stat"><small>Success rate</small><div className="num">{rows.length ? Math.round((paid.length / rows.length) * 100) : 0}%</div></div>
      <div className="glass stat"><small>Orders</small><div className="num">{rows.length}</div></div>
    </div>
    {rows.length === 0 && <p className="mute" style={{ marginTop: 20 }}>No orders yet today. Create one with the API from the <a href="/docs">docs</a> or share a payment form.</p>}
  </>);
}

export function Ledger() {
  const [status, setStatus] = useState(''); const [q, setQ] = useState(''); const [rows, setRows] = useState<any[]>([]);
  const load = () => {
    let r = supabase.from('orders').select('order_id,amount_paise,status,utr,paid_at,created_at,form_title').eq('purpose', 'payment')
      .order('created_at', { ascending: false }).limit(200);
    if (status) r = r.eq('status', status);
    const s = q.replace(/[^A-Za-z0-9]/g, '');
    if (s) r = r.or(`order_id.ilike.%${s}%,utr.ilike.%${s}%`);
    r.then(({ data }) => setRows(data || []));
  };
  useEffect(load, [status, q]);
  const csv = () => {
    const body = ['Order ID,Amount,Status,UTR,Paid at,Created,Form', ...rows.map((r) => [r.order_id, r.amount_paise / 100, r.status, r.utr ?? '', r.paid_at ?? '', r.created_at, `"${(r.form_title ?? '').replace(/"/g, '""')}"`].join(','))].join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/csv' })); a.download = 'kwickpay-payments.csv'; a.click();
  };
  return (<>
    <div className="row" style={{ margin: '0 0 14px', alignItems: 'center' }}>
      <input style={{ width: 220 }} placeholder="Search order ID or UTR" value={q} onChange={(e) => setQ(e.target.value)} />
      <select style={{ width: 150 }} value={status} onChange={(e) => setStatus(e.target.value)}>
        <option value="">All statuses</option>{['PAID', 'PENDING', 'EXPIRED', 'FAILED'].map((s) => <option key={s}>{s}</option>)}</select>
      <button className="ghost" onClick={csv}>Export CSV</button>
    </div>
    <div className="glass scroll"><table>
      <thead><tr><th>Order ID</th><th>Amount</th><th>Status</th><th>UTR</th><th>From</th><th>Created</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.order_id}>
        <td>{r.order_id}</td><td>{inr(r.amount_paise)}</td><td><span className={`pill ${r.status}`}>{r.status}</span></td>
        <td>{r.utr ?? '–'}</td><td>{r.form_title ?? 'API'}</td><td>{when(r.created_at)}</td>
      </tr>)}</tbody></table>
      {rows.length === 0 && <p className="mute">No payments match. Change the filters or create an order with the API.</p>}
    </div>
  </>);
}
