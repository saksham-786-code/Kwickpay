import { useEffect, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

async function post(url: string, body: any) {
  const admin = String(body?.action || '').startsWith('admin_');   // admin calls use the password session, never a user login
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (admin) headers['x-admin-token'] = sessionStorage.getItem('kp_admin') || '';
  else { const { data: { session } } = await supabase.auth.getSession(); headers.Authorization = `Bearer ${session?.access_token}`; }
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const j = await r.json();
  if (admin && r.status === 401) { sessionStorage.removeItem('kp_admin'); location.reload(); }
  if (j.status !== 'success') throw new Error(j.error?.message || 'Request failed');
  return j.data;
}
export const dash = (body: any) => post('/api/dash', body);
export const wal = (body: any) => post('/api/wallet', body);
export const inr = (paise: number) => '₹' + (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2 });
export const when = (s?: string) => (s ? new Date(s).toLocaleString('en-IN') : '');

/** Copies a key or webhook secret to the clipboard without ever putting it on screen. */
export async function copySecret(kind: 'key' | 'webhook', id: string) {
  const { secret } = await dash({ action: 'copy_secret', kind, id });
  try { await navigator.clipboard.writeText(secret); return true; }
  catch {
    const a = document.createElement('textarea'); a.value = secret; a.setAttribute('readonly', ''); a.style.cssText = 'position:fixed;opacity:0;top:0';
    document.body.appendChild(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok;
  }
}

/** Whether this merchant may create keys and forms: an admin-approved own MID, or approved wallet KYC. */
export function useCanCollect() {
  const [s, setS] = useState<{ ok: boolean; mid: string; kyc: string } | null>(null);
  useEffect(() => {
    Promise.all([
      supabase.from('merchant_connections').select('status').maybeSingle(),
      supabase.from('kyc_submissions').select('status').order('created_at', { ascending: false }).limit(1).maybeSingle(),
    ]).then(([c, k]) => setS({ ok: c.data?.status === 'approved' || k.data?.status === 'approved', mid: c.data?.status ?? 'none', kyc: k.data?.status ?? 'none' }));
  }, []);
  return s;
}
