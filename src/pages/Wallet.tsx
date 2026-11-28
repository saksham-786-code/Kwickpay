import { useEffect, useState } from 'react';
import { supabase, wal, inr, when } from '../lib';
import Kyc from './Kyc';

export default function Wallet() {
  const [d, setD] = useState<any>(null); const [kyc, setKyc] = useState(false);
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const [pf, setPf] = useState({ kind: 'upi', upi_id: '', holder_name: '', account_no: '', ifsc: '' }); const [amt, setAmt] = useState('');

  const load = async () => {
    const [c, k, w, p, po, lg, fee] = await Promise.all([
      supabase.from('merchant_connections').select('status').maybeSingle(),
      supabase.from('kyc_submissions').select('id,status,reject_note,legal_name,business_name,created_at').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      supabase.from('wallet_accounts').select('available_paise,pending_paise').maybeSingle(),
      supabase.from('payout_profiles').select('kind,upi_id,holder_name,account_last4,ifsc').maybeSingle(),
      supabase.from('payouts').select('id,amount_paise,fee_paise,net_paise,status,dest_kind,dest_upi,dest_account_last4,utr,note,created_at').order('created_at', { ascending: false }).limit(30),
      supabase.from('wallet_ledger').select('id,kind,order_id,gross_paise,fee_paise,amount_paise,available_after,created_at').order('created_at', { ascending: false }).limit(50),
      supabase.from('platform_settings').select('fee_pct').eq('id', 1).maybeSingle(),
    ]);
    setD({ direct: c.data?.status === 'approved', kyc: k.data, w: w.data ?? { available_paise: 0, pending_paise: 0 }, p: p.data, po: po.data ?? [], lg: lg.data ?? [], fee: fee.data?.fee_pct ?? 2.5 });
  };
  useEffect(() => { load(); }, []);
  if (!d) return null;

  const run = async (body: any, ok: string) => {
    try { await wal(body); setBad(false); setMsg(ok); await load(); } catch (e: any) { setBad(true); setMsg(e.message); }
    window.scrollTo(0, 0);
  };
  const approved = d.kyc?.status === 'approved';
  const ap = Math.round(Number(amt) * 100) || 0, fee = Math.round((ap * Math.round(d.fee * 100)) / 10000);   // same rounding as the database
  const set = (k: string) => (e: any) => setPf({ ...pf, [k]: k === 'ifsc' ? e.target.value.toUpperCase() : e.target.value });

  if (d.direct) return (<><h2>Wallet</h2><div className="glass"><span className="pill approved">Direct MID merchant</span>
    <p className="mute" style={{ marginBottom: 0 }}>Your payments go straight to your own bank account through your approved Paytm MID. The platform fee is 0%, so you don’t need the wallet.</p></div></>);

  return (<>
    <h2>Wallet</h2>
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <div className="glass"><span className="pill pending">Wallet merchant</span>
      <p className="mute" style={{ marginBottom: 0 }}>You don’t have an approved Paytm MID, so KwickPay collects payments for you and credits your full balance. A {d.fee}% fee is taken only when you withdraw. Collection and payouts unlock when your KYC is approved.</p></div>

    {kyc ? <Kyc onCancel={() => setKyc(false)} onDone={() => { setKyc(false); setBad(false); setMsg('KYC submitted. An admin will review it.'); load(); }} />
      : <div className="glass">
        {approved && <><span className="pill approved">KYC approved</span> <span className="mute">{d.kyc.legal_name} · {d.kyc.business_name}</span></>}
        {d.kyc?.status === 'pending' && <><span className="pill pending">KYC under review</span><p className="mute" style={{ marginBottom: 0 }}>An admin is reviewing your documents.</p></>}
        {d.kyc?.status === 'rejected' && <><span className="pill EXPIRED">KYC rejected</span><p className="err">Reason: {d.kyc.reject_note}</p><button onClick={() => setKyc(true)}>Re-submit KYC</button></>}
        {!d.kyc && <><span className="pill pending">KYC required</span><p className="mute">Collecting payments and requesting payouts stay locked until your KYC is approved.</p><button onClick={() => setKyc(true)}>Start KYC</button></>}
      </div>}

    <div className="stats" style={{ margin: '14px 0' }}>
      <div className="glass stat"><small>Available balance</small><div className="num">{inr(d.w.available_paise)}</div></div>
      <div className="glass stat"><small>Pending payout</small><div className="num">{inr(d.w.pending_paise)}</div></div>
      <div className="glass stat"><small>Withdrawal fee</small><div className="num">{d.fee}%</div></div></div>

    <div className="glass">
      <h3>Payout profile</h3>
      {d.p && <p className="mute">Saved: {d.p.kind === 'upi' ? d.p.upi_id : `${d.p.holder_name} · A/c ••••${d.p.account_last4} · ${d.p.ifsc}`}</p>}
      <div className="toggle"><button className={pf.kind === 'upi' ? 'on' : ''} onClick={() => setPf({ ...pf, kind: 'upi' })}>UPI ID</button><button className={pf.kind === 'bank' ? 'on' : ''} onClick={() => setPf({ ...pf, kind: 'bank' })}>Bank transfer</button></div>
      {pf.kind === 'upi' ? <><label>UPI ID</label><input placeholder="name@bank" value={pf.upi_id} onChange={set('upi_id')} /></>
        : <><label>Account holder name</label><input value={pf.holder_name} onChange={set('holder_name')} />
          <label>Account number (9 to 18 digits)</label><input inputMode="numeric" value={pf.account_no} onChange={set('account_no')} />
          <label>IFSC code</label><input value={pf.ifsc} onChange={set('ifsc')} /></>}
      <div className="row"><button onClick={() => run({ action: 'save_payout_profile', ...pf }, 'Payout profile saved.')}>Save payout profile</button></div>
    </div>

    <div className="glass" style={{ marginTop: 14 }}>
      <h3>Withdraw</h3>
      <label>Amount to withdraw (₹)</label><input type="number" min="1" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder="Enter amount" />
      {ap > 0 && <div className="glass" style={{ marginTop: 10 }}>
        <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><span className="mute">Withdrawal amount</span><b>{inr(ap)}</b></div>
        <div className="row" style={{ justifyContent: 'space-between', margin: '6px 0' }}><span className="mute">Fee ({d.fee}%)</span><b className="err">−{inr(fee)}</b></div>
        <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><span>You will receive</span><b className="num" style={{ fontSize: 22 }}>{inr(ap - fee)}</b></div></div>}
      <div className="row">
        <button disabled={!approved || !d.p || !(ap > 0)} onClick={() => run({ action: 'request_payout', amount: amt }, `Payout requested: ${inr(ap)} withdrawn, ${inr(fee)} fee, ${inr(ap - fee)} to be sent to you. The amount is locked until an admin settles it.`)}>Request payout</button>
        <button className="ghost" disabled={!approved || !d.p || d.w.available_paise <= 0} onClick={() => setAmt((d.w.available_paise / 100).toFixed(2))}>Withdraw Max</button></div>
      {(!approved || !d.p) && <p className="mute">{approved ? 'Save a payout profile to enable withdrawals.' : 'Complete KYC to enable withdrawals.'}</p>}
    </div>

    <h3 style={{ margin: '18px 0 8px' }}>Payouts</h3>
    <div className="glass scroll"><table><thead><tr><th>Requested</th><th>Withdrawn</th><th>Fee</th><th>You receive</th><th>To</th><th>Status</th><th>UTR / note</th></tr></thead>
      <tbody>{d.po.map((p: any) => <tr key={p.id}><td>{when(p.created_at)}</td><td>{inr(p.amount_paise)}</td><td>−{inr(p.fee_paise)}</td><td><b>{inr(p.net_paise)}</b></td><td>{p.dest_kind === 'upi' ? p.dest_upi : `Bank ••••${p.dest_account_last4}`}</td>
        <td><span className={`pill ${p.status === 'settled' ? 'PAID' : p.status === 'pending' ? 'PENDING' : 'FAILED'}`}>{p.status}</span></td><td>{p.utr || p.note || '–'}</td></tr>)}</tbody></table>
      {d.po.length === 0 && <p className="mute">No payouts yet.</p>}</div>

    <h3 style={{ margin: '18px 0 8px' }}>Wallet activity</h3>
    <div className="glass scroll"><table><thead><tr><th>Time</th><th>Entry</th><th>Order</th><th>Gross</th><th>Fee</th><th>Net / amount</th><th>Balance after</th></tr></thead>
      <tbody>{d.lg.map((l: any) => <tr key={l.id}><td>{when(l.created_at)}</td>
        <td>{({ credit: 'Payment credited', payout_lock: 'Payout locked', payout_refund: 'Payout refunded', payout_settled: 'Payout settled' } as any)[l.kind]}</td>
        <td>{l.order_id ?? '–'}</td><td>{l.gross_paise != null ? inr(l.gross_paise) : '–'}</td><td>{l.fee_paise != null ? inr(l.fee_paise) : '–'}</td>
        <td>{l.kind === 'payout_lock' ? '−' : ''}{inr(l.amount_paise)}</td><td>{inr(l.available_after)}</td></tr>)}</tbody></table>
      {d.lg.length === 0 && <p className="mute">Credits and payouts appear here.</p>}</div>
  </>);
}
