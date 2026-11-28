import { useEffect, useState } from 'react';
import { Routes, Route, Link, NavLink, Navigate, Outlet, useNavigate } from 'react-router-dom';
import { supabase } from './lib';
import Landing from './pages/Landing';
import Auth, { ResetPassword } from './pages/Auth';
import Docs from './pages/Docs';
import Checkout from './pages/Checkout';
import { Overview, Ledger } from './pages/Dashboard';
import { Connect, Keys } from './pages/Setup';
import Admin from './pages/Admin';
import Wallet from './pages/Wallet';
import AdminWallet from './pages/AdminWallet';
import AdminShell from './pages/AdminShell';
import Webhooks from './pages/Webhooks';
import Forms from './pages/Forms';
import Plan from './pages/Plan';
import PayForm from './pages/PayForm';
import AdminPlans from './pages/AdminPlans';
import WhatsAppButton from './WhatsAppButton';

export const Bg = () => <div className="bg"><i /><i /></div>;
export const Brand = () => <Link to="/" className="brand">Kwick<b>Pay</b></Link>;

function useSession() {
  const [s, setS] = useState<any>(undefined);
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setS(data.session));
    const { data } = supabase.auth.onAuthStateChange((_e, sess) => setS(sess));
    return () => data.subscription.unsubscribe();
  }, []);
  return s;
}

function Shell({ admin }: { admin?: boolean }) {
  const s = useSession(); const nav = useNavigate();
  if (s === undefined) return null;
  if (!s) return <Navigate to="/auth" replace />;
  return (<><Bg /><div className="wrap">
    <nav className="top"><Brand />
      <div className="links"><Link to="/docs">Docs</Link>
        <button className="ghost sm" onClick={async () => { await supabase.auth.signOut(); nav('/'); }}>Sign out</button></div></nav>
    {admin ? <Outlet /> : <div className="shell">
      <aside className="side">
        <NavLink to="/dashboard" end>Overview</NavLink><NavLink to="/dashboard/ledger">Payments</NavLink>
        <NavLink to="/dashboard/wallet">Wallet</NavLink><NavLink to="/dashboard/forms">Payment forms</NavLink><NavLink to="/dashboard/connect">Connect Paytm</NavLink><NavLink to="/dashboard/keys">API keys</NavLink><NavLink to="/dashboard/plan">Plan &amp; usage</NavLink><NavLink to="/dashboard/webhooks">Webhooks</NavLink>
      </aside><main><Outlet /></main></div>}
  </div></>);
}

function useTableLabels() {   // copies each column header onto its cells so tables can stack as cards on small screens
  useEffect(() => {
    const label = () => document.querySelectorAll('table').forEach((t) => {
      const h = [...t.querySelectorAll('th')].map((x) => x.textContent || '');
      t.querySelectorAll('tbody tr').forEach((r) => [...r.children].forEach((c, i) => (c as HTMLElement).dataset.l = h[i] || ''));
    });
    label(); const o = new MutationObserver(label); o.observe(document.body, { childList: true, subtree: true }); return () => o.disconnect();
  }, []);
}

export default function App() {
  useTableLabels();
  return (<><Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/auth" element={<Auth />} />
    <Route path="/reset-password" element={<ResetPassword />} />
    <Route path="/docs" element={<Docs />} />
    <Route path="/pay/:slug" element={<PayForm />} />
    <Route path="/checkout/:id" element={<Checkout />} />
    <Route path="/dashboard" element={<Shell />}>
      <Route index element={<Overview />} /><Route path="ledger" element={<Ledger />} />
      <Route path="wallet" element={<Wallet />} /><Route path="connect" element={<Connect />} /><Route path="keys" element={<Keys />} /><Route path="forms" element={<Forms />} /><Route path="plan" element={<Plan />} /><Route path="webhooks" element={<Webhooks />} />
    </Route>
    <Route path="/saksham" element={<AdminShell />}><Route index element={<Admin />} /><Route path="wallet" element={<AdminWallet />} /><Route path="plans" element={<AdminPlans />} /></Route>
    <Route path="*" element={<Navigate to="/" />} />
  </Routes><WhatsAppButton /></>);
}
