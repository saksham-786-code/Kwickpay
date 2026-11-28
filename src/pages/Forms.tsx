import { useEffect, useState } from 'react';
import { supabase, dash, inr, useCanCollect } from '../lib';
import Gate from '../Gate';
import { FormCard, FormView } from './PayForm';

const parse = (t: string) => [...new Set(t.split(',').map((x) => x.trim()).filter((x) => /^\d{1,6}(\.\d{1,2})?$/.test(x)).map((x) => Math.round(Number(x) * 100)).filter((p) => p >= 100 && p <= 10000000))].slice(0, 6);
const blank = { type: 'donation', title: '', description: '', amounts: '100, 500, 1000', allow_custom: true, min_rupees: '10', goal_rupees: '50000', show_goal: true,
  ask_name: true, ask_email: true, ask_phone: false, button_text: 'Donate now', thanks: 'Thank you for your support!' };

export default function Forms() {
  const g = useCanCollect(); const [d, setD] = useState<any>(blank);
  const [forms, setForms] = useState<any[]>([]); const [paid, setPaid] = useState<any[]>([]); const [notes, setNotes] = useState<any[]>([]);
  const [msg, setMsg] = useState(''); const [bad, setBad] = useState(false); const [ask, setAsk] = useState('');
  const load = () => {
    supabase.from('payment_forms').select('id,slug,type,title,goal_paise,created_at').order('created_at', { ascending: false }).then(({ data }) => setForms(data || []));
    supabase.from('orders').select('form_id,amount_paise').eq('status', 'PAID').not('form_id', 'is', null).then(({ data }) => setPaid(data || []));
    supabase.from('notices').select('id,text').order('created_at', { ascending: false }).then(({ data }) => setNotes(data || []));
  };
  useEffect(() => { load(); }, []);
  const set = (k: string, v: any) => setD({ ...d, [k]: v });
  const setType = (t: string) => setD({ ...d, type: t, button_text: t === 'donation' ? 'Donate now' : 'Pay now' });
  const run = async (body: any, ok: string) => { try { await dash(body); setBad(false); setMsg(ok); setAsk(''); load(); } catch (e: any) { setBad(true); setMsg(e.message); } };
  const preview: FormView = { type: d.type, title: d.title, description: d.description, amounts: parse(d.amounts), allow_custom: d.allow_custom, min: Math.max(100, Math.round(Number(d.min_rupees || 1) * 100)),
    ask_name: d.ask_name, ask_email: d.ask_email, ask_phone: d.ask_phone, button_text: d.button_text, goal: d.goal_rupees ? Math.round(Number(d.goal_rupees) * 100) : null, show_goal: d.show_goal, raised: d.goal_rupees ? Math.round(Number(d.goal_rupees) * 35) : 0, donations: 12 };
  const ck = (k: string, l: string) => <label className="ck"><input type="checkbox" checked={d[k]} onChange={(e) => set(k, e.target.checked)} /> {l}</label>;
  const tx = (k: string, l: string, ph = '') => <><label>{l}</label><input value={d[k]} placeholder={ph} onChange={(e) => set(k, e.target.value)} /></>;
  const link = (slug: string) => `${location.origin}/pay/${slug}`;
  const copy = async (slug: string) => { try { await navigator.clipboard.writeText(link(slug)); setBad(false); setMsg('Link copied.'); } catch { setBad(true); setMsg('Copy failed. Select the link and copy it.'); } };

  return (<>
    <h2>Payment forms</h2>
    <p className="mute">Build a payment or donation page and share its link. Payments are confirmed with Paytm like API payments and count toward your plan.</p>
    <Gate what="payment forms" />
    {notes.map((n) => <div className="glass" key={n.id}><span className="pill approved">Goal reached</span> {n.text} <button className="sm ghost" onClick={() => run({ action: 'dismiss_notice', id: n.id }, '')}>Dismiss</button></div>)}
    <p className={bad ? 'err' : 'ok'}>{msg}</p>
    <div className="fgrid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 14, alignItems: 'start' }}>
      <div className="glass">
        <label>Form type</label>
        <div className="toggle"><button className={d.type === 'donation' ? 'on' : ''} onClick={() => setType('donation')}>Donation</button><button className={d.type === 'payment' ? 'on' : ''} onClick={() => setType('payment')}>Payment</button></div>
        {tx('title', 'Title', 'Help us plant 1,000 trees')}{tx('description', 'Description', 'Tell people what the money is for')}
        {tx('amounts', 'Suggested amounts in rupees, separated by commas', '100, 500, 1000')}
        {ck('allow_custom', 'Let people enter their own amount')}
        <label>Smallest amount allowed (₹)</label><input type="number" min="1" value={d.min_rupees} onChange={(e) => set('min_rupees', e.target.value)} />
        {d.type === 'donation' && <><label>Donation goal (₹, leave empty for none)</label><input type="number" min="1" value={d.goal_rupees} onChange={(e) => set('goal_rupees', e.target.value)} />
          {ck('show_goal', 'Show a live progress bar on the form')}<p className="mute" style={{ fontSize: 13, margin: 0 }}>When the goal is reached, the link is revoked and deleted automatically.</p></>}
        <label>Ask the payer for</label>{ck('ask_name', 'Full name')}{ck('ask_email', 'Email address')}{ck('ask_phone', 'Phone number')}
        {tx('button_text', 'Button text')}{tx('thanks', 'Thank-you message')}
        <div className="row"><button disabled={!g?.ok} onClick={() => run({ action: 'create_form', ...d }, 'Form saved. Share its link from the list below.')}>Save form</button></div>
      </div>
      <div><h3 style={{ margin: '0 0 8px' }}>Live preview</h3><FormCard f={preview} onSubmit={async () => { throw new Error('This is only a preview.'); }} /></div>
    </div>
    <h3 style={{ margin: '18px 0 8px' }}>Your forms</h3>
    <div className="glass scroll"><table><thead><tr><th>Form</th><th>Type</th><th>Paid</th><th>Raised</th><th>Link</th><th></th></tr></thead>
      <tbody>{forms.map((f) => { const p = paid.filter((x) => x.form_id === f.id); return <tr key={f.id}>
        <td>{f.title}</td><td>{f.type === 'donation' ? 'Donation' : 'Payment'}</td><td>{p.length}</td><td>{inr(p.reduce((a, x) => a + x.amount_paise, 0))}</td><td>{link(f.slug)}</td>
        <td className="act"><a className="btn sm" href={`/pay/${f.slug}`}>Open form</a><button className="sm ghost" onClick={() => copy(f.slug)}>Copy link</button>
          {ask === f.id
            ? <><span className="mute">Delete permanently?</span><button className="sm" onClick={() => run({ action: 'delete_form', id: f.id }, 'Link revoked and deleted. Its payments stay in your records.')}>Yes, revoke</button><button className="sm ghost" onClick={() => setAsk('')}>Cancel</button></>
            : <button className="sm ghost" onClick={() => setAsk(f.id)}>Revoke link</button>}</td></tr>; })}</tbody></table>
      {forms.length === 0 && <p className="mute">No forms yet. Fill in the details above and save your first form.</p>}</div>
  </>);
}
