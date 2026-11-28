import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import { decide, decrypt, hashKey, newOrderId, buildUpiUri, ORDER_TTL_MS, type Decision } from './core';

export const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false } }
);

export class ApiError extends Error {
  constructor(public http: number, public code: string, message: string) {
    super(message);
  }
}

export const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function authenticate(req: VercelRequest) {
  const key = first(req.query.api_key) || (req.headers['x-api-key'] as string | undefined);
  if (!key || !/^kp_live_[A-Za-z0-9]{16,64}$/.test(key))
    throw new ApiError(401, 'invalid_api_key', 'Missing or malformed api_key');
  const { data } = await supabase
    .from('api_keys')
    .select('id,user_id')
    .eq('key_hash', hashKey(key))
    .is('revoked_at', null)
    .maybeSingle();
  if (!data) throw new ApiError(401, 'invalid_api_key', 'Invalid or revoked api_key');
  return { keyId: data.id as string, userId: data.user_id as string };
}

/** Wraps a GET handler: JSON envelope, error mapping, and api_logs row (never logs the key). */
export function api(
  endpoint: string,
  fn: (req: VercelRequest, ctx: { userId?: string }) => Promise<unknown>
) {
  return async (req: VercelRequest, res: VercelResponse) => {
    const ctx: { userId?: string } = {};
    let http = 200;
    let body: unknown;
    try {
      if (req.method !== 'GET') throw new ApiError(405, 'method_not_allowed', 'Use GET');
      body = { status: 'success', data: await fn(req, ctx) };
    } catch (e) {
      if (e instanceof ApiError) {
        http = e.http;
        body = { status: 'error', error: { code: e.code, message: e.message } };
      } else {
        console.error(endpoint, e);
        http = 500;
        body = { status: 'error', error: { code: 'internal_error', message: 'Something went wrong' } };
      }
    }
    try {
      await supabase.from('api_logs').insert({
        user_id: ctx.userId ?? null,
        endpoint,
        method: req.method,
        status_code: http,
        ip: (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ?? null,
      });
    } catch {}
    res.setHeader('Cache-Control', 'no-store');
    res.status(http).json(body);
  };
}

export async function fetchPaytmStatus(mid: string, orderId: string) {
  const url =
    'https://securegw.paytm.in/merchant-status/getTxnStatus?JsonData=' +
    encodeURIComponent(JSON.stringify({ MID: mid, ORDERID: orderId }));
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
    return await r.json();
  } catch {
    return null;
  }
}

export async function verifyWithPaytm(mid: string, orderId: string, amountPaise: number): Promise<Decision> {
  return decide(await fetchPaytmStatus(mid, orderId), { mid, orderId, amountPaise });
}

/** Sends signed payment.paid webhooks. One attempt here; failures are logged with next_retry_at for the cron retrier. */
export async function dispatchPaid(userId: string, payload: Record<string, unknown>) {
  const { data: hooks } = await supabase
    .from('webhooks')
    .select('id,url,secret_enc')
    .eq('user_id', userId)
    .eq('active', true);
  const body = JSON.stringify({ event: 'payment.paid', data: payload });
  await Promise.all(
    (hooks ?? []).map(async (h) => {
      const ts = Math.floor(Date.now() / 1000);
      const sig = crypto.createHmac('sha256', decrypt(h.secret_enc)).update(`${ts}.${body}`).digest('hex');
      let code: number | null = null;
      try {
        const r = await fetch(h.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-KwickPay-Signature': `t=${ts},v1=${sig}` },
          body,
          signal: AbortSignal.timeout(5000),
        });
        code = r.status;
      } catch {}
      const ok = code !== null && code >= 200 && code < 300;
      await supabase.from('webhook_deliveries').insert({
        webhook_id: h.id,
        event: 'payment.paid',
        order_id: payload.order_id,
        payload: body,
        attempt: 1,
        status_code: code,
        success: ok,
        next_retry_at: ok ? null : new Date(Date.now() + 60_000).toISOString(),
      });
    })
  );
}

export async function requireUser(req: VercelRequest) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  const { data } = await supabase.auth.getUser(token);
  if (!data.user) throw new ApiError(401, 'unauthorized', 'Sign in required');
  return data.user;
}

/** Expire, throttle, verify with Paytm and settle one order. Returns the freshest order row. */
export async function refreshOrder(order: any) {
  if (order.status !== 'PENDING') return order;
  if (new Date(order.expires_at).getTime() < Date.now()) {
    await supabase.from('orders').update({ status: 'EXPIRED' }).eq('order_id', order.order_id).eq('status', 'PENDING');
    return { ...order, status: 'EXPIRED' };
  }

  let mid: string;
  if (order.route === 'wallet' || order.route === 'platform') {   // wallet, plan and demo orders are verified against the platform's master MID
    const m = await masterAccount();
    if (!m) return order;
    mid = m.mid;
  } else {
    const { data: conn } = await supabase
      .from('merchant_connections').select('mid_enc,status').eq('user_id', order.user_id).maybeSingle();
    if (!conn || conn.status !== 'approved') return order;
    mid = decrypt(conn.mid_enc);
  }

  const cutoff = new Date(Date.now() - 5000).toISOString();
  const { data: claimed } = await supabase
    .from('orders').update({ last_checked_at: new Date().toISOString() })
    .eq('order_id', order.order_id).eq('status', 'PENDING')
    .or(`last_checked_at.is.null,last_checked_at.lt.${cutoff}`).select('order_id');
  if (!claimed?.length) return order;

  const d = await verifyWithPaytm(mid, order.order_id, order.amount_paise);
  if (d.status !== 'PAID') return order;

  const { data: settled, error } = await supabase.rpc('settle_order', {
    p_order_id: order.order_id, p_utr: d.utr, p_paid_at: new Date().toISOString(),
  });
  if (error) { if (error.code === '23505') return order; throw error; }
  const fresh = (await supabase.from('orders').select('*').eq('order_id', order.order_id).single()).data;
  if (settled === true && fresh && fresh.purpose === 'payment')
    await dispatchPaid(order.user_id, {
      order_id: fresh.order_id, amount: fresh.amount_paise / 100, utr: fresh.utr, paid_at: fresh.paid_at,
    });
  return fresh ?? order;
}

const RETRY_DELAYS_S = [60, 300, 1800, 7200]; // after attempts 1..4, then give up after attempt 5

/** Send one signed webhook and log it. Failed deliveries get a next_retry_at for /api/retry. */
export async function deliver(h: { id: string; url: string; secret_enc: string }, event: string, orderId: string | null, body: string, attempt: number) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = crypto.createHmac('sha256', decrypt(h.secret_enc)).update(`${ts}.${body}`).digest('hex');
  let code: number | null = null;
  try {
    const r = await fetch(h.url, {
      method: 'POST', redirect: 'manual',
      headers: { 'Content-Type': 'application/json', 'X-KwickPay-Signature': `t=${ts},v1=${sig}` },
      body, signal: AbortSignal.timeout(5000),
    });
    code = r.status;
  } catch {}
  const ok = code !== null && code >= 200 && code < 300;
  await supabase.from('webhook_deliveries').insert({
    webhook_id: h.id, event, order_id: orderId, payload: body, attempt, status_code: code, success: ok,
    next_retry_at: ok || attempt >= 5 ? null : new Date(Date.now() + RETRY_DELAYS_S[attempt - 1] * 1000).toISOString(),
  });
  return { ok, code };
}

export async function masterAccount() {
  const { data } = await supabase.from('platform_settings').select('master_mid_enc,master_upi_enc').eq('id', 1).maybeSingle();
  if (!data?.master_mid_enc || !data?.master_upi_enc) return null;
  return { mid: decrypt(data.master_mid_enc), upi: decrypt(data.master_upi_enc) };
}

export async function kycApproved(userId: string) {
  const { data } = await supabase.from('kyc_submissions').select('id').eq('user_id', userId).eq('status', 'approved').maybeSingle();
  return !!data;
}

// ---- password-only admin session: a signed, expiring token. No user or email is ever an admin. ----
const adminKey = () => crypto.createHash('sha256').update('kwickpay-admin:' + (process.env.ENCRYPTION_KEY || '')).digest();
const adminSig = (p: string) => crypto.createHmac('sha256', adminKey()).update(p).digest('hex');
export const makeAdminToken = () => { const p = String(Date.now() + 8 * 3600_000); return `${p}.${adminSig(p)}`; };
export function requireAdmin(req: VercelRequest) {
  const [p, sig] = String(req.headers['x-admin-token'] || '').split('.');
  const good = p ? adminSig(p) : '';
  if (!p || !sig || sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good)) || Number(p) < Date.now())
    throw new ApiError(401, 'admin_session_expired', 'Admin session expired. Sign in again');
}

export const clientIp = (req: VercelRequest) => (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || 'unknown';

/** Simple per-IP limiter backed by the database (works across serverless instances). */
export async function rateLimit(bucket: string, ip: string, max: number, windowMs: number) {
  const since = new Date(Date.now() - windowMs).toISOString();
  const { count } = await supabase.from('rate_events').select('id', { count: 'exact', head: true }).eq('bucket', bucket).eq('ip', ip).gte('at', since);
  if ((count ?? 0) >= max) throw new ApiError(429, 'rate_limited', 'Too many requests. Try again later');
  await supabase.from('rate_events').insert({ bucket, ip });
}

/** A merchant may collect once an admin approved their own MID, or their wallet KYC. */
export async function canCollect(userId: string) {
  const { data: c } = await supabase.from('merchant_connections').select('status').eq('user_id', userId).maybeSingle();
  return c?.status === 'approved' || (await kycApproved(userId));
}

/** Where this merchant's payments go: their own approved MID (0% fee) or the platform master account (wallet, needs KYC). */
export async function resolveCollector(userId: string): Promise<{ route: 'direct' | 'wallet'; vpa: string }> {
  const { data: conn } = await supabase.from('merchant_connections').select('upi_id_enc,status').eq('user_id', userId).maybeSingle();
  if (conn?.status === 'approved') return { route: 'direct', vpa: decrypt(conn.upi_id_enc) };
  if (!(await kycApproved(userId)))
    throw new ApiError(403, 'kyc_required', 'Complete KYC to collect through the KwickPay wallet, or connect your own approved Paytm MID');
  const m = await masterAccount();
  if (!m) throw new ApiError(503, 'wallet_unavailable', 'Wallet collection is not available right now');
  return { route: 'wallet', vpa: m.upi };
}

/** Plan enforcement. One atomic database call per API request. */
export async function quota(userId: string, calls: number, newTxn: boolean) {
  const { data, error } = await supabase.rpc('consume_quota', { p_user: userId, p_calls: calls, p_new_txn: newTxn });
  if (error) throw error;
  if (data === 'api_limit_reached') throw new ApiError(429, 'api_limit_reached', 'The API call limit for your plan is used up. Upgrade your plan to continue');
  if (data === 'txn_limit_reached') throw new ApiError(429, 'txn_limit_reached', 'The transaction limit for your plan is used up. Upgrade your plan to continue');
}

export async function makeOrder(o: {
  userId: string | null; amountPaise: number; route: 'direct' | 'wallet' | 'platform'; vpa: string;
  purpose?: 'payment' | 'plan' | 'demo'; planId?: string; formId?: string; formTitle?: string; thanks?: string;
  payer?: { name?: string; email?: string; phone?: string };
}) {
  for (let i = 0; i < 3; i++) {
    const orderId = newOrderId(o.route === 'wallet' ? 'QP' : 'KP');
    const upiUri = buildUpiUri(o.vpa, orderId, o.amountPaise);
    const { error } = await supabase.from('orders').insert({
      order_id: orderId, user_id: o.userId, mode: 'live', route: o.route, purpose: o.purpose ?? 'payment', plan_id: o.planId ?? null,
      form_id: o.formId ?? null, form_title: o.formTitle ?? null, thanks: o.thanks ?? null,
      payer_name: o.payer?.name ?? null, payer_email: o.payer?.email ?? null, payer_phone: o.payer?.phone ?? null,
      amount_paise: o.amountPaise, status: 'PENDING', upi_uri: upiUri, expires_at: new Date(Date.now() + ORDER_TTL_MS).toISOString(),
    });
    if (error?.code === '23505') continue;
    if (error) throw error;
    return { orderId, upiUri };
  }
  throw new ApiError(500, 'order_create_failed', 'Could not create the order, try again');
}
