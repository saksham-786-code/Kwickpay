import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabase, refreshOrder, first } from '../lib/server';
import { ORDER_ID_RE } from '../lib/core';

// Public: drives the hosted checkout page and verifies the payment with Paytm.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const id = first(req.query.id);
  res.setHeader('Cache-Control', 'no-store');
  if (!id || !ORDER_ID_RE.test(id)) return res.status(400).json({ status: 'error', error: { message: 'Bad order id' } });
  const { data } = await supabase.from('orders').select('*').eq('order_id', id).maybeSingle();
  if (!data) return res.status(404).json({ status: 'error', error: { message: 'Order not found' } });
  const o = await refreshOrder(data);

  let merchant = 'KwickPay';
  if (o.purpose === 'payment' && o.user_id) {
    const { data: p } = await supabase.from('profiles').select('business_name').eq('id', o.user_id).maybeSingle();
    merchant = p?.business_name || 'Payment';
  }
  let formSlug: string | null = null;
  if (o.form_id) formSlug = (await supabase.from('payment_forms').select('slug').eq('id', o.form_id).maybeSingle()).data?.slug ?? null;

  res.json({ status: 'success', data: {
    order_id: o.order_id, status: o.status, amount: o.amount_paise / 100, expires_at: o.expires_at, upi_uri: o.upi_uri,
    merchant, title: o.form_title, thanks: o.thanks, purpose: o.purpose, form_slug: formSlug,
    closed: o.purpose === 'payment' && !!o.form_title && !formSlug,   // the form's link was revoked or its goal was reached
  } });
}
