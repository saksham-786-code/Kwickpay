import { Link } from 'react-router-dom';
import { useCanCollect } from './lib';

// Shown on pages that need an approved Paytm MID or approved wallet KYC.
export default function Gate({ what, showOk }: { what: string; showOk?: boolean }) {
  const g = useCanCollect();
  if (!g) return null;
  if (g.ok) return showOk ? <div className="glass"><span className="pill approved">Approved</span> <span className="mute">You can create {what}.</span></div> : null;
  return (<div className="glass"><span className="pill pending">Not approved yet</span>
    <p className="mute" style={{ margin: '8px 0' }}>To create {what}, either connect your own Paytm MID and wait for admin approval, or complete KYC to collect through the KwickPay wallet.</p>
    <div className="row" style={{ margin: 0 }}><Link to="/dashboard/connect" className="btn">Connect Paytm</Link><Link to="/dashboard/wallet" className="btn ghost">Use the wallet</Link></div></div>);
}
