import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { wal, inr, when } from '../lib';

const pill = (s: string) => <span className={`pill ${s === 'settled' ? 'PAID' : s === 'approved' ? 'approved' : s === 'pending' ? 'PENDING' : 'FAILED'}`}>{s}</span>;

function Settings() {
  const [s, setS] = useState<any>(null); const [f, setF] = useState({ master_upi: '', master_mid: '', fee_pct: '', whatsapp: '' });
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const load = () => wal({ action: 'admin_settings_get' }).then((x) => { setS(x); setF((p) => ({ ...p, fee_pct: String(x.fee_pct), whatsapp: x.whatsapp ?? '' })); });
  useEffect(() => { load(); }, []);
  const save = async () => { try { await wal({ action: 'admin_settings_set', ...f, master_upi: f.master_upi.trim(), master_mid: f.master_mid.trim() }); setBad(false); setMsg('Saved.'); setF({ ...f, master_upi: '', master_mid: '' }); load(); } catch (e: any) { setBad(true); setMsg(e.message); } };
  if (!s) return null;
  return (<div className="glass">
    <p className="mute" style={{ marginTop: 0 }}>Wallet merchants’ payments are collected on this master account and credited in full. The fee below is taken only when a merchant withdraws. Leave a field empty to keep its current value.</p>
    <p>{s.ready ? <span className="pill approved">Set</span> : <span className="pill EXPIRED">Not set</span>} UPI {s.upi ?? '–'} · MID {s.mid ?? '–'}</p>
    <label>Master UPI ID</label><input placeholder="platform@paytm" value={f.master_upi} onChange={(e) => setF({ ...f, master_upi: e.target.value })} />
    <label>Master Paytm MID</label><input value={f.master_mid} onChange={(e) => setF({ ...f, master_mid: e.target.value })} />
    <label>Withdrawal fee % (1 to 5)</label><input type="number" min="1" max="5" step="0.01" value={f.fee_pct} onChange={(e) => setF({ ...f, fee_pct: e.target.value })} />
    <label>WhatsApp support number</label><input placeholder="+91 98765 43210" value={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.value })} />
    <p className="mute" style={{ fontSize: 13, margin: '6px 0 0' }}>Shown as a floating chat button on every public page. Leave it empty to hide the button.</p>
    <p className={bad ? 'err' : 'ok'}>{msg}</p><button onClick={save}>Save settings</button></div>);
}

function Kyc() {
  const [st, setSt] = useState('pending'); const [rows, setRows] = useState<any[]>([]); const [v, setV] = useState<any>(null);
  const [ok, setOk] = useState(false); const [note, setNote] = useState(''); const [err, setErr] = useState('');
  const load = () => wal({ action: 'admin_kyc_list', status: st }).then((x) => setRows(x.rows));
  useEffect(() => { load(); }, [st]);
  const open = async (id: string) => { setOk(false); setNote(''); setErr(''); setV(await wal({ action: 'admin_kyc_view', id })); };
  const review = async (approve: boolean) => {
    try { await wal({ action: 'admin_kyc_review', id: v.id, approve, note }); setV(null); load(); } catch (e: any) { setErr(e.message); }
  };
  return (<>
    <div className="toggle" style={{ marginBottom: 12 }}>{['pending', 'approved', 'rejected', 'all'].map((s) => <button key={s} className={st === s ? 'on' : ''} onClick={() => setSt(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
    <div className="glass scroll"><table><thead><tr><th>Merchant</th><th>Legal name</th><th>Submitted</th><th>Status</th><th></th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.business_name}<br /><small className="mute">{r.email}</small></td><td>{r.legal_name}</td><td>{when(r.created_at)}</td><td>{pill(r.status)}</td><td><button className="sm" onClick={() => open(r.id)}>Review</button></td></tr>)}</tbody></table>
      {rows.length === 0 && <p className="mute">Nothing here.</p>}</div>
    {v && <aside className="drawer glass">
      <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><h3>KYC review</h3><button className="ghost sm" onClick={() => setV(null)}>Close</button></div>
      <p className="mute">{v.business_name} {pill(v.status)}</p>
      <div className="imgs"><div><div className="mute">Aadhaar front</div><img alt="Aadhaar front" src={v.front} /></div><div><div className="mute">Aadhaar back</div><img alt="Aadhaar back" src={v.back} /></div></div>
      <h3 style={{ margin: '14px 0 6px' }}>Verification video</h3><video className="vid" controls playsInline src={v.video} />
      <p className="mute" style={{ margin: 0 }}>The merchant was shown this code:</p><div className="otpbig">{v.otp}</div>
      <p>Legal name: <b>{v.legal_name}</b><br />Business: <b>{v.business_name}</b><br />Aadhaar: <b>{v.aadhaar}</b></p>
      {v.status === 'pending' ? <>
        <label className="ck"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} /> The code in the video matches</label>
        <label>Rejection reason (required to reject)</label><input value={note} onChange={(e) => setNote(e.target.value)} /><p className="err">{err}</p>
        <div className="row"><button disabled={!ok} onClick={() => review(true)}>Approve</button><button className="ghost" onClick={() => review(false)}>Reject</button></div></>
        : v.reject_note && <p className="err">Reason: {v.reject_note}</p>}
    </aside>}
  </>);
}

function Payouts() {
  const [st, setSt] = useState('pending'); const [rows, setRows] = useState<any[]>([]); const [f, setF] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const load = () => wal({ action: 'admin_payouts', status: st }).then((x) => setRows(x.rows));
  useEffect(() => { load(); }, [st]);
  const act = async (body: any, ok: string) => { try { await wal(body); setBad(false); setMsg(ok); load(); } catch (e: any) { setBad(true); setMsg(e.message); } };
  return (<>
    <div className="toggle" style={{ marginBottom: 12 }}>{['pending', 'settled', 'rejected', 'all'].map((s) => <button key={s} className={st === s ? 'on' : ''} onClick={() => setSt(s)}>{s[0].toUpperCase() + s.slice(1)}</button>)}</div>
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <div className="glass scroll"><table><thead><tr><th>Merchant</th><th>Withdraw amount</th><th>Fee</th><th>Transfer to merchant</th><th>Pay to</th><th>Requested</th><th>Action</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.id}><td>{r.merchant}<br /><small className="mute">{r.email}</small></td><td>{inr(r.amount_paise)}</td><td>−{inr(r.fee_paise)} ({r.fee_pct}%)</td><td><b>{inr(r.net_paise)}</b></td>
        <td>{r.dest.kind === 'upi' ? r.dest.upi : <>{r.dest.holder}<br />A/c {r.dest.account}<br />{r.dest.ifsc}</>}</td><td>{when(r.created_at)}</td>
        <td className="act">{r.status === 'pending' ? <>
          <input style={{ width: 160 }} inputMode="numeric" placeholder="12-digit UTR" aria-label="Bank reference UTR" value={f['u' + r.id] ?? ''} onChange={(e) => setF({ ...f, ['u' + r.id]: e.target.value })} />{' '}
          <button className="sm" onClick={() => act({ action: 'admin_payout_settle', id: r.id, utr: f['u' + r.id] }, 'Payout marked settled.')}>Approve &amp; Mark Settled</button><br />
          <input style={{ width: 160, marginTop: 6 }} placeholder="Reason (to reject)" aria-label="Rejection reason" value={f['r' + r.id] ?? ''} onChange={(e) => setF({ ...f, ['r' + r.id]: e.target.value })} />{' '}
          <button className="sm ghost" onClick={() => act({ action: 'admin_payout_reject', id: r.id, note: f['r' + r.id] }, 'Payout rejected and the amount refunded to the merchant.')}>Reject</button></>
          : <>{pill(r.status)} {r.utr ? `UTR ${r.utr}` : r.note}</>}</td></tr>)}</tbody></table>
      {rows.length === 0 && <p className="mute">No payout requests here.</p>}</div>
  </>);
}

export default function AdminWallet() {
  const [tab, setTab] = useState('kyc');
  return (<>
    <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><h2>Wallet admin</h2><Link to="/saksham" className="btn ghost">Back to admin</Link></div>
    <div className="toggle" style={{ margin: '14px 0' }}>{[['kyc', 'KYC review'], ['payouts', 'Withdrawals'], ['settings', 'Platform settings']].map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === 'kyc' && <Kyc />}{tab === 'payouts' && <Payouts />}{tab === 'settings' && <Settings />}
  </>);
}
