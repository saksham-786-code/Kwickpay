import { api, authenticate, first, ApiError, quota, resolveCollector, makeOrder } from '../lib/server';
import { VALID_SECONDS, maskVpa, parseAmount } from '../lib/core';

export default api('/api/autoqr', async (req, ctx) => {
  const auth = await authenticate(req);
  ctx.userId = auth.userId;
  await quota(auth.userId, 1, true);   // one API call; refused if the plan's call or transaction limit is used up

  const amountPaise = parseAmount(first(req.query.amount));
  if (!amountPaise) throw new ApiError(400, 'invalid_amount', 'amount must be 1 to 100000, up to 2 decimals');

  // Own approved MID -> straight to the merchant's bank (0% fee). Otherwise wallet: KYC required, master account collects.
  const { route, vpa } = await resolveCollector(auth.userId);
  const { orderId, upiUri } = await makeOrder({ userId: auth.userId, amountPaise, route, vpa });

  const base = process.env.APP_URL!;
  return {
    order_id: orderId, route, upi_id: maskVpa(vpa), amount: amountPaise / 100, upi_uri: upiUri,
    qr_url: `${base}/api/qr/${orderId}.svg`, checkout_url: `${base}/checkout/${orderId}`, valid_seconds: VALID_SECONDS,
  };
});
