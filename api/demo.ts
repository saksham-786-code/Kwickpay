import type { VercelRequest, VercelResponse } from '@vercel/node';
import { ApiError, clientIp, rateLimit, masterAccount, makeOrder } from '../lib/server';

// Public: the landing page's demo. A real ₹1 payment to the platform's master account.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Use POST');
    await rateLimit('demo', clientIp(req), 5, 3600_000);
    const m = await masterAccount();
    if (!m) throw new ApiError(503, 'demo_unavailable', 'Demo payments are not available yet');
    const { orderId } = await makeOrder({ userId: null, amountPaise: 100, route: 'platform', vpa: m.upi, purpose: 'demo',
      formTitle: 'KwickPay demo', thanks: 'Demo payment received. Thank you!' });
    res.json({ status: 'success', data: { order_id: orderId } });
  } catch (e: any) {
    const http = e instanceof ApiError ? e.http : 500;
    res.status(http).json({ status: 'error', error: { code: e.code || 'error', message: http === 500 ? 'Something went wrong' : e.message } });
  }
}
