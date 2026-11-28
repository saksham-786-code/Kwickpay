import type { VercelRequest, VercelResponse } from '@vercel/node';
import { ApiError, supabase, first, clientIp, rateLimit, quota, resolveCollector, makeOrder } from '../lib/server';
import { parseAmount } from '../lib/core';

const dead = () => new ApiError(404, 'link_inactive', 'This link is no longer active');
const SLUG = /^[a-z0-9]{6,20}$/;

async function load(slug: unknown) {
  if (typeof slug !== 'string' || !SLUG.test(slug)) throw dead();
  const { data: f } = await supabase.from('payment_forms').select('*').eq('slug', slug).maybeSingle();
  if (!f) throw dead();                               // revoked, or the donation goal was reached
  const { data: paid } = await supabase.from('orders').select('amount_paise').eq('form_id', f.id).eq('status', 'PAID');
  const { data: p } = await supabase.from('profiles').select('business_name').eq('id', f.user_id).maybeSingle();
  return { f, raised: (paid ?? []).reduce((a, r) => a + r.amount_paise, 0), donations: paid?.length ?? 0, merchant: p?.business_name ?? null };
}

// Public. GET = form details + live goal progress, POST = start a payment.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'GET') {
      const { f, raised, donations, merchant } = await load(first(req.query.slug));
      return res.json({ status: 'success', data: {
        type: f.type, title: f.title, description: f.description ?? '', amounts: f.amounts_paise, allow_custom: f.allow_custom, min: f.min_paise,
        ask_name: f.ask_name, ask_email: f.ask_email, ask_phone: f.ask_phone, button_text: f.button_text,
        goal: f.type === 'donation' ? f.goal_paise : null, show_goal: f.show_goal, raised, donations, merchant } });
    }
    if (req.method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Use GET or POST');

    const b = req.body || {};
    await rateLimit('form', clientIp(req), 20, 10 * 60_000);
    const { f } = await load(b.slug);
    const amount = parseAmount(String(b.amount ?? ''));
    if (!amount || amount < f.min_paise) throw new ApiError(400, 'invalid_amount', 'Enter a valid amount');
    if (!f.allow_custom && !f.amounts_paise.map(Number).includes(amount)) throw new ApiError(400, 'invalid_amount', 'Choose one of the listed amounts');
    const name = String(b.name ?? '').trim(), email = String(b.email ?? '').trim(), phone = String(b.phone ?? '').replace(/\D/g, '').slice(-10);
    if (f.ask_name && (name.length < 2 || name.length > 100)) throw new ApiError(400, 'invalid_name', 'Enter your full name');
    if (f.ask_email && !/^\S+@\S+\.\S+$/.test(email)) throw new ApiError(400, 'invalid_email', 'Enter a valid email address');
    if (f.ask_phone && !/^[6-9]\d{9}$/.test(phone)) throw new ApiError(400, 'invalid_phone', 'Enter a valid 10-digit phone number');

    // The merchant must still be allowed to collect and be inside their plan; payers just see a generic message.
    let collector;
    try { await quota(f.user_id, 0, true); collector = await resolveCollector(f.user_id); }
    catch { throw new ApiError(403, 'unavailable', 'This form is not accepting payments right now'); }
    const { orderId } = await makeOrder({ userId: f.user_id, amountPaise: amount, route: collector.route, vpa: collector.vpa,
      formId: f.id, formTitle: f.title, thanks: f.thanks, payer: { name, email, phone } });
    res.json({ status: 'success', data: { order_id: orderId } });
  } catch (e: any) {
    const http = e instanceof ApiError ? e.http : 500;
    if (http === 500) console.error(e);
    res.status(http).json({ status: 'error', error: { code: e.code || 'error', message: http === 500 ? 'Something went wrong' : e.message } });
  }
}
