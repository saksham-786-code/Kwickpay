import { api, authenticate, first, ApiError, supabase, refreshOrder, quota } from '../lib/server';
import { ORDER_ID_RE } from '../lib/core';

export default api('/api/autoverify', async (req, ctx) => {
  const auth = await authenticate(req);
  ctx.userId = auth.userId;
  await quota(auth.userId, 1, false);   // counts as one API call
  const orderId = first(req.query.order_id);
  if (!orderId || !ORDER_ID_RE.test(orderId))
    throw new ApiError(400, 'invalid_order_id', 'order_id must look like KP + 10 hex characters');
  const { data } = await supabase.from('orders').select('*').eq('order_id', orderId).eq('user_id', auth.userId).maybeSingle();
  if (!data) throw new ApiError(404, 'order_not_found', 'No such order');
  const o = await refreshOrder(data);
  return { order_id: o.order_id, status: o.status, amount: o.amount_paise / 100, utr: o.utr ?? null, paid_at: o.paid_at ?? null };
});
