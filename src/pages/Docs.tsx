import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Bg, Brand } from '../App';

const B = location.origin;
const code: Record<string, string> = {
  cURL: `curl "${B}/api/autoqr?api_key=YOUR_KEY&amount=50"\ncurl "${B}/api/autoverify?api_key=YOUR_KEY&order_id=KP3F9A21C07B"`,
  'Node.js': `const r = await fetch("${B}/api/autoqr?api_key=" + KEY + "&amount=50");\nconst { data } = await r.json();\nconsole.log(data.checkout_url);`,
  Python: `import requests\nr = requests.get("${B}/api/autoqr", params={"api_key": KEY, "amount": 50})\nprint(r.json()["data"]["checkout_url"])`,
};
const sample = `{ "status": "success", "data": {
  "order_id": "KP3F9A21C07B", "upi_id": "sh****@paytm", "amount": 50,
  "upi_uri": "upi://pay?pa=shop%40paytm&pn=KP3F9A21C07B&am=50.00&cu=INR&tn=KP3F9A21C07B&tr=KP3F9A21C07B",
  "qr_url": "${B}/api/qr/KP3F9A21C07B.svg", "checkout_url": "${B}/checkout/KP3F9A21C07B", "valid_seconds": 600 } }`;
const verifySample = `{ "status": "success", "data": { "order_id": "KP3F9A21C07B", "status": "PAID", "amount": 50, "utr": "412345678901", "paid_at": "2026-11-24T10:15:00Z" } }`;
const hook = `// Header: X-KwickPay-Signature: t=<unix>,v1=<hex>
import crypto from "node:crypto";
function valid(rawBody, header, secret) {
  const [t, v1] = header.split(",").map((p) => p.split("=")[1]);
  const mac = crypto.createHmac("sha256", secret).update(t + "." + rawBody).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(v1)) && Date.now() / 1000 - t < 300;
}`;

export default function Docs() {
  const [tab, setTab] = useState('cURL'); const [key, setKey] = useState(''); const [amt, setAmt] = useState('50'); const [out, setOut] = useState('');
  const run = async () => {
    setOut('Running…');
    try { const r = await fetch(`/api/autoqr?api_key=${encodeURIComponent(key)}&amount=${encodeURIComponent(amt)}`); setOut(JSON.stringify(await r.json(), null, 2)); }
    catch { setOut('Could not reach the API.'); }
  };
  return (<><Bg /><div className="wrap" style={{ paddingBottom: 50 }}>
    <nav className="top"><Brand /><div className="links"><Link to="/auth" className="btn">Get an API key</Link></div></nav>
    <h1>API docs</h1>
    <p className="mute">Two calls cover a payment: create a QR, then check if it was paid. Both are GET requests.</p>
    <div className="glass" style={{ margin: '16px 0' }}>
      <div className="toggle">{Object.keys(code).map((t) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      <pre>{code[tab]}</pre></div>
    <div className="glass"><h3>Create a QR</h3><p className="mute">GET /api/autoqr?api_key=KEY&amount=50. Amount is 1 to 100000 rupees.</p><pre>{sample}</pre></div>
    <div className="glass" style={{ margin: '16px 0' }}><h3>Check a payment</h3><p className="mute">GET /api/autoverify?api_key=KEY&order_id=ID. Status is PENDING, PAID, EXPIRED or FAILED.</p><pre>{verifySample}</pre></div>
    <div className="glass"><h3>Verify webhook signatures</h3><p className="mute">We send payment.paid to your endpoint. Reject any request whose signature does not match.</p><pre>{hook}</pre></div>
    <div className="glass" style={{ margin: '16px 0' }}><h3>Try it live</h3><p className="mute">This creates a real order against your plan limits. Copy your key from the API keys page.</p>
      <label>Your API key (kp_live_…)</label><input value={key} onChange={(e) => setKey(e.target.value)} />
      <label>Amount in rupees</label><input value={amt} onChange={(e) => setAmt(e.target.value)} />
      <div className="row"><button onClick={run}>Create a real order</button></div>{out && <pre>{out}</pre>}</div>
  </div></>);
}
