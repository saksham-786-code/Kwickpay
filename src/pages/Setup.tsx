import { useEffect, useState } from 'react';
import { supabase, dash, when, copySecret, useCanCollect } from '../lib';
import Gate from '../Gate';

export function Connect() {
  const [c, setC] = useState<any>(null); const [f, setF] = useState({ business_name: '', upi_id: '', mid: '' });
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const load = () => supabase.from('merchant_connections').select('*').maybeSingle().then(({ data }) => setC(data));
  useEffect(() => { load(); }, []);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  async function save(e: any) {
    e.preventDefault();
    try { await dash({ action: 'connect', ...f }); setBad(false); setMsg('Saved. An admin will review it before live payments turn on.'); setF({ business_name: '', upi_id: '', mid: '' }); load(); }
    catch (er: any) { setBad(true); setMsg(er.message); }
  }
  return (<>
    <h2>Connect Paytm</h2>
    <p className="mute">No Paytm business MID? Skip this and use the <a href="/dashboard/wallet">KwickPay wallet</a> instead.</p>
    {c && <div className="glass" style={{ margin: '14px 0' }}>
      <b>{c.business_name}</b> <span className={`pill ${c.status}`}>{c.status === 'approved' ? 'Live approved' : 'Pending review'}</span>
      <p className="mute">UPI ID {c.upi_masked} · MID {c.mid_masked}</p></div>}
    <form className="glass" onSubmit={save}>
      <label>Business name</label><input required value={f.business_name} onChange={set('business_name')} />
      <label>Paytm UPI ID</label><input required placeholder="shop@paytm" value={f.upi_id} onChange={set('upi_id')} />
      <label>Paytm MID</label><input required value={f.mid} onChange={set('mid')} />
      <p className="mute">Never enter passwords, OTPs, PINs or merchant keys here. We only need the UPI ID and MID, and store them encrypted.</p>
      <p className={bad ? 'err' : 'ok'}>{msg}</p><button>{c ? 'Update connection' : 'Save connection'}</button>
    </form></>);
}

export function Keys() {
  const [keys, setKeys] = useState<any[]>([]); const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false); const [ask, setAsk] = useState('');
  const g = useCanCollect();
  const load = () => supabase.from('api_keys').select('id,prefix,created_at').order('created_at', { ascending: false }).then(({ data }) => setKeys(data || []));
  useEffect(() => { load(); }, []);
  const run = async (body: any, ok: string) => { try { await dash(body); setBad(false); setMsg(ok); setAsk(''); load(); } catch (e: any) { setBad(true); setMsg(e.message); } };
  const copy = async (id: string) => {
    try { const ok = await copySecret('key', id); setBad(!ok); setMsg(ok ? 'Key copied to your clipboard.' : 'Copy failed. Allow clipboard access and try again.'); }
    catch (e: any) { setBad(true); setMsg(e.message); }
  };
  return (<>
    <div className="row" style={{ justifyContent: 'space-between', margin: '0 0 14px' }}><h2>API keys</h2>
      <button disabled={!g?.ok} onClick={() => run({ action: 'create_key' }, 'Key created. Use Copy whenever you need it.')}>New API key</button></div>
    <Gate what="API keys" showOk />
    <p className="mute">Keys stay hidden. Press Copy to put one on your clipboard any time.</p>
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <div className="glass scroll"><table><thead><tr><th>Key</th><th>Created</th><th></th></tr></thead>
      <tbody>{keys.map((k) => <tr key={k.id}><td>{k.prefix}••••••••••••••••</td><td>{when(k.created_at)}</td>
        <td className="act"><button className="sm ghost" onClick={() => copy(k.id)}>Copy</button>
          {ask === k.id
            ? <><span className="mute">Delete permanently?</span><button className="sm" onClick={() => run({ action: 'revoke_key', id: k.id }, 'Key revoked and permanently deleted.')}>Yes, revoke</button><button className="sm ghost" onClick={() => setAsk('')}>Cancel</button></>
            : <button className="sm ghost" onClick={() => setAsk(k.id)}>Revoke</button>}</td></tr>)}</tbody></table>
      {keys.length === 0 && <p className="mute">No keys yet. Create your first API key above.</p>}</div></>);
}
