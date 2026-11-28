import { useEffect, useState } from 'react';
import { supabase, dash, when, copySecret } from '../lib';

export default function Webhooks() {
  const [hooks, setHooks] = useState<any[]>([]); const [log, setLog] = useState<any[]>([]); const [ask, setAsk] = useState('');
  const [url, setUrl] = useState(''); const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false);
  const load = () => {
    supabase.from('webhooks').select('id,url,active,created_at').order('created_at', { ascending: false }).then(({ data }) => setHooks(data || []));
    supabase.from('webhook_deliveries').select('id,event,order_id,attempt,status_code,success,created_at').order('created_at', { ascending: false }).limit(50).then(({ data }) => setLog(data || []));
  };
  useEffect(() => { load(); }, []);
  const run = async (body: any, ok: (d: any) => string) => {
    try { const d = await dash(body); setBad(false); setMsg(ok(d)); setAsk(''); load(); } catch (e: any) { setBad(true); setMsg(e.message); }
  };
  const copy = async (id: string) => {
    try { const ok = await copySecret('webhook', id); setBad(!ok); setMsg(ok ? 'Signing secret copied to your clipboard.' : 'Copy failed. Allow clipboard access and try again.'); }
    catch (e: any) { setBad(true); setMsg(e.message); }
  };
  return (<>
    <h2>Webhooks</h2>
    <p className="mute">We send a signed payment.paid event to your server when an order is paid. Failed deliveries retry up to 5 times. Signing secrets stay hidden: press Copy whenever you need one.</p>
    <form className="glass" style={{ margin: '14px 0' }} onSubmit={(e) => { e.preventDefault(); run({ action: 'create_webhook', url }, () => 'Endpoint added. Use Copy secret to get its signing secret.'); setUrl(''); }}>
      <label>Endpoint URL</label><input required placeholder="https://yourstore.com/kwickpay-webhook" value={url} onChange={(e) => setUrl(e.target.value)} />
      <div className="row"><button>Add endpoint</button></div>
    </form>
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <div className="glass scroll"><table><thead><tr><th>Endpoint</th><th>Signing secret</th><th></th></tr></thead>
      <tbody>{hooks.map((h) => <tr key={h.id}><td>{h.url}</td><td>whsec_••••••••••••</td><td>
        <button className="sm ghost" onClick={() => copy(h.id)}>Copy secret</button>{' '}
        <button className="sm ghost" onClick={() => run({ action: 'test_webhook', id: h.id }, (d) => d.ok ? `Test event delivered (HTTP ${d.code}).` : `Delivery failed${d.code ? ` (HTTP ${d.code})` : ': no response'}.`)}>Send test event</button>{' '}
        {ask === h.id
          ? <>Delete permanently? <button className="sm" onClick={() => run({ action: 'delete_webhook', id: h.id }, () => 'Endpoint revoked and permanently deleted, with its delivery log.')}>Yes, revoke</button> <button className="sm ghost" onClick={() => setAsk('')}>Cancel</button></>
          : <button className="sm ghost" onClick={() => setAsk(h.id)}>Revoke</button>}</td></tr>)}</tbody></table>
      {hooks.length === 0 && <p className="mute">No endpoints yet. Add the URL where your server receives payment events.</p>}</div>
    <h3 style={{ margin: '22px 0 8px' }}>Delivery log</h3>
    <div className="glass scroll"><table><thead><tr><th>Time</th><th>Event</th><th>Order</th><th>Attempt</th><th>Result</th></tr></thead>
      <tbody>{log.map((l) => <tr key={l.id}><td>{when(l.created_at)}</td><td>{l.event}</td><td>{l.order_id}</td><td>{l.attempt}</td>
        <td><span className={`pill ${l.success ? 'PAID' : 'FAILED'}`}>{l.success ? 'Delivered' : 'Failed'} {l.status_code ?? ''}</span></td></tr>)}</tbody></table>
      {log.length === 0 && <p className="mute">Deliveries appear here after the first event.</p>}</div>
  </>);
}
