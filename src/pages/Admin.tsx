import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { dash, inr, when } from '../lib';

export default function Admin() {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [probe, setProbe] = useState('');
  const load = () => dash({ action: 'admin_list' }).then(setD).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);
  if (err) return <div className="glass"><h2>Admin</h2><p className="err">{err}</p></div>;
  if (!d) return null;
  const act = async (body: any) => { try { const r = await dash(body); if (r.raw !== undefined) setProbe(JSON.stringify(r.raw, null, 2) ?? 'No response from Paytm'); load(); } catch (e: any) { setErr(e.message); } };
  return (<>
    <div className="row" style={{ justifyContent: 'space-between', margin: 0 }}><h2>Admin</h2><div className="row" style={{ margin: 0 }}><Link to="/saksham/plans" className="btn">Plans &amp; merchants</Link><Link to="/saksham/wallet" className="btn">Wallet: KYC, withdrawals, fee</Link></div></div>
    <div className="stats" style={{ margin: '14px 0' }}>
      <div className="glass stat"><small>Total live volume</small><div className="num">{inr(d.volume)}</div></div>
      <div className="glass stat"><small>Merchants connected</small><div className="num">{d.connections.length}</div></div></div>
    <div className="glass scroll"><table><thead><tr><th>Business</th><th>UPI ID</th><th>MID</th><th>Status</th><th></th></tr></thead>
      <tbody>{d.connections.map((c: any) => <tr key={c.user_id}>
        <td>{c.business_name}</td><td>{c.upi_masked}</td><td>{c.mid_masked}</td><td><span className={`pill ${c.status}`}>{c.status}</span></td>
        <td><button className="sm ghost" onClick={() => act({ action: 'admin_probe', user_id: c.user_id })}>Test MID</button>{' '}
          <button className="sm" onClick={() => act({ action: 'admin_set', user_id: c.user_id, approve: c.status !== 'approved' })}>{c.status === 'approved' ? 'Turn off live' : 'Approve live'}</button></td></tr>)}</tbody></table></div>
    {probe && <><h3 style={{ marginTop: 20 }}>Raw Paytm reply</h3><pre>{probe}</pre></>}
    <h3 style={{ margin: '20px 0 8px' }}>Recent API calls</h3>
    <div className="glass scroll"><table><thead><tr><th>Time</th><th>Endpoint</th><th>Status</th><th>IP</th></tr></thead>
      <tbody>{d.logs.map((l: any, i: number) => <tr key={i}><td>{when(l.created_at)}</td><td>{l.endpoint}</td><td>{l.status_code}</td><td>{l.ip}</td></tr>)}</tbody></table></div>
  </>);
}
