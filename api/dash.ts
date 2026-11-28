import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { ApiError, supabase, requireUser, requireAdmin, fetchPaytmStatus, deliver, canCollect, masterAccount, makeOrder } from '../lib/server';
import { encrypt, decrypt, hashKey, maskVpa, parseAmountList } from '../lib/core';

function safeUrl(u: string) {
  let x: URL;
  try { x = new URL(u); } catch { throw new ApiError(400, 'invalid_url', 'Enter a full https:// URL'); }
  const h = x.hostname;
  if (x.protocol !== 'https:' || h === 'localhost' || h.includes('[') || /^(0|10|127)\.|^192\.168\.|^169\.254\.|^172\.(1[6-9]|2\d|3[01])\.|\.(local|internal)$/.test(h))
    throw new ApiError(400, 'invalid_url', 'Use a public https:// URL');
  return x.toString();
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Use POST');
    const b = req.body || {};
    const adminCall = String(b.action || '').startsWith('admin_');
    if (adminCall) requireAdmin(req);
    const user: any = adminCall ? null : await requireUser(req);
    let data: any = {};

    switch (b.action) {
      case 'connect': {
        const upi = String(b.upi_id || '').trim(), mid = String(b.mid || '').trim(), name = String(b.business_name || '').trim();
        if (!/^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(upi)) throw new ApiError(400, 'invalid_upi', 'Enter a valid UPI ID like shop@paytm');
        if (!/^[A-Za-z0-9@_\-]{6,40}$/.test(mid)) throw new ApiError(400, 'invalid_mid', 'Enter your Paytm MID only');
        if (name.length < 2) throw new ApiError(400, 'invalid_name', 'Enter your business name');
        const { error } = await supabase.from('merchant_connections').upsert({
          user_id: user.id, business_name: name, upi_id_enc: encrypt(upi), mid_enc: encrypt(mid),
          upi_masked: maskVpa(upi), mid_masked: mid.slice(0, 3) + '*'.repeat(Math.max(3, mid.length - 5)) + mid.slice(-2),
          status: 'pending',
        });
        if (error) throw error;
        break;
      }
      case 'create_key': {
        if (!(await canCollect(user.id))) throw new ApiError(403, 'not_approved', 'Get your Paytm MID approved or complete wallet KYC before creating API keys');
        const mode = 'live';
        const key = `kp_${mode}_${crypto.randomBytes(20).toString('hex')}`;
        const { data: row, error } = await supabase.from('api_keys').insert({
          user_id: user.id, mode, prefix: key.slice(0, 8), key_hash: hashKey(key), key_enc: encrypt(key) }).select('id').single();
        if (error) throw error;
        data = { id: row.id };   // the key itself is never sent here; the owner uses copy_secret
        break;
      }
      case 'revoke_key': {       // revoking deletes the key row for good, so it stops working at once
        const { error } = await supabase.from('api_keys').delete().eq('id', b.id).eq('user_id', user.id);
        if (error) throw error;
        break;
      }
      case 'copy_secret': {      // only the owner can ask; the browser puts it on the clipboard and never renders it
        if (b.kind === 'key') {
          const { data: k } = await supabase.from('api_keys').select('key_enc').eq('id', b.id).eq('user_id', user.id).maybeSingle();
          if (!k?.key_enc) throw new ApiError(404, 'not_found', 'This key can’t be copied. Create a new key');
          data = { secret: decrypt(k.key_enc) };
        } else if (b.kind === 'webhook') {
          const { data: w } = await supabase.from('webhooks').select('secret_enc').eq('id', b.id).eq('user_id', user.id).maybeSingle();
          if (!w) throw new ApiError(404, 'not_found', 'Webhook not found');
          data = { secret: decrypt(w.secret_enc) };
        } else throw new ApiError(400, 'invalid_kind', 'Unknown secret type');
        break;
      }
      case 'create_webhook': {
        const url = safeUrl(String(b.url || '').trim());
        const secret = 'whsec_' + crypto.randomBytes(24).toString('hex');
        const { error } = await supabase.from('webhooks').insert({ user_id: user.id, url, secret_enc: encrypt(secret) });
        if (error) throw error;
        break;
      }
      case 'delete_webhook': {
        await supabase.from('webhooks').delete().eq('id', b.id).eq('user_id', user.id);
        break;
      }
      case 'test_webhook': {
        const { data: h } = await supabase.from('webhooks').select('id,url,secret_enc').eq('id', b.id).eq('user_id', user.id).maybeSingle();
        if (!h) throw new ApiError(404, 'not_found', 'Webhook not found');
        const body = JSON.stringify({ event: 'payment.sample', data: { order_id: 'KPSAMPLE0000', amount: 1, utr: '000000000000', paid_at: new Date().toISOString() } });
        data = await deliver(h, 'payment.sample', 'KPSAMPLE0000', body, 5); // attempt 5 = no auto-retry for samples
        break;
      }
      // ---------------- payment / donation forms ----------------
      case 'create_form': {
        if (!(await canCollect(user.id))) throw new ApiError(403, 'not_approved', 'Get your Paytm MID approved or complete wallet KYC before creating payment forms');
        const type = b.type === 'donation' ? 'donation' : 'payment';
        const title = String(b.title || '').trim(), description = String(b.description || '').trim().slice(0, 300);
        if (title.length < 3 || title.length > 100) throw new ApiError(400, 'invalid_title', 'Enter a title of 3 to 100 characters');
        const amounts = parseAmountList(b.amounts), custom = b.allow_custom !== false;
        if (!amounts.length && !custom) throw new ApiError(400, 'invalid_amounts', 'Add a suggested amount or let people enter their own');
        const min = Math.max(100, Math.round(Number(b.min_rupees || 1) * 100));
        let goal: number | null = null;
        if (type === 'donation' && String(b.goal_rupees ?? '').trim() !== '') {
          goal = Math.round(Number(b.goal_rupees) * 100);
          if (!(goal >= 100 && goal <= 1_000_000_000)) throw new ApiError(400, 'invalid_goal', 'Enter a goal of at least ₹1, or leave it empty');
        }
        const slug = crypto.randomBytes(5).toString('hex');
        const { error } = await supabase.from('payment_forms').insert({
          slug, user_id: user.id, type, title, description, amounts_paise: amounts, allow_custom: custom, min_paise: min,
          ask_name: !!b.ask_name, ask_email: !!b.ask_email, ask_phone: !!b.ask_phone,
          button_text: String(b.button_text || (type === 'donation' ? 'Donate now' : 'Pay now')).trim().slice(0, 30),
          thanks: String(b.thanks || 'Thank you!').trim().slice(0, 120), goal_paise: goal, show_goal: b.show_goal !== false });
        if (error) throw error;
        data = { slug };
        break;
      }
      case 'delete_form': {      // revoking a link deletes it for good; its payments stay in your records
        const { error } = await supabase.from('payment_forms').delete().eq('id', b.id).eq('user_id', user.id);
        if (error) throw error;
        break;
      }
      case 'dismiss_notice': {
        await supabase.from('notices').delete().eq('id', b.id).eq('user_id', user.id);
        break;
      }

      // ---------------- plans: pay the platform, the plan switches on when Paytm confirms ----------------
      case 'buy_plan': {
        const { data: p } = await supabase.from('plans').select('id,name,price_paise,days').eq('id', b.plan_id).maybeSingle();
        if (!p || !p.days || p.price_paise <= 0) throw new ApiError(400, 'invalid_plan', 'Choose a paid plan');
        const m = await masterAccount();
        if (!m) throw new ApiError(503, 'payments_unavailable', 'Plan payments are not available yet');
        const { orderId } = await makeOrder({ userId: user.id, amountPaise: p.price_paise, route: 'platform', vpa: m.upi,
          purpose: 'plan', planId: p.id, formTitle: `${p.name} plan`, thanks: `${p.name} plan activated` });
        data = { order_id: orderId };
        break;
      }

      // ---------------- admin: plans and merchants (password session) ----------------
      case 'admin_plans': {
        const [pl, subs, profs, conns, kycs, pay] = await Promise.all([
          supabase.from('plans').select('*').order('price_paise'),
          supabase.from('subscriptions').select('*'),
          supabase.from('profiles').select('id,email,business_name').limit(500),
          supabase.from('merchant_connections').select('user_id,status'),
          supabase.from('kyc_submissions').select('user_id,status,created_at').order('created_at', { ascending: false }),
          supabase.from('orders').select('order_id,purpose,plan_id,amount_paise,status,utr,created_at,user_id').in('purpose', ['plan', 'demo']).order('created_at', { ascending: false }).limit(50),
        ]);
        const plans = pl.data ?? [], free = plans.find((x) => x.days === 0);
        const email = (id: string | null) => (profs.data ?? []).find((x) => x.id === id)?.email ?? '';
        data = {
          plans,
          merchants: (profs.data ?? []).map((u) => {
            const s = (subs.data ?? []).find((x) => x.user_id === u.id), pn = plans.find((x) => x.id === s?.plan_id) ?? free;
            const ended = !!pn && pn.days > 0 && (!s?.ends_at || new Date(s.ends_at).getTime() < Date.now());
            const eff = ended ? free : pn;
            return { user_id: u.id, email: u.email, business: u.business_name, mid: (conns.data ?? []).find((x) => x.user_id === u.id)?.status ?? 'none',
              kyc: (kycs.data ?? []).find((x) => x.user_id === u.id)?.status ?? 'none', plan: eff?.name, plan_id: eff?.id, ends_at: ended ? null : s?.ends_at ?? null,
              txn_used: ended ? 0 : s?.txn_used ?? 0, txn_limit: eff?.txn_limit, call_used: ended ? 0 : s?.call_used ?? 0, call_limit: eff?.call_limit };
          }),
          payments: (pay.data ?? []).map((o) => ({ ...o, merchant: o.user_id ? email(o.user_id) : 'Website visitor', plan: plans.find((x) => x.id === o.plan_id)?.name ?? '' })),
        };
        break;
      }
      case 'admin_plan_add': {
        const name = String(b.name || '').trim();
        const price = Math.round(Number(b.price_rupees) * 100), txn = Math.floor(Number(b.txn_limit)), calls = Math.floor(Number(b.call_limit)), days = Math.floor(Number(b.days));
        if (name.length < 2 || name.length > 40) throw new ApiError(400, 'invalid_name', 'Enter a plan name');
        if (!(price >= 100 && price <= 10_000_000)) throw new ApiError(400, 'invalid_price', 'Price must be ₹1 to ₹1,00,000');
        if (![txn, calls, days].every((n) => n >= 1)) throw new ApiError(400, 'invalid_limits', 'Transactions, API calls and days must each be at least 1');
        const id = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) + '-' + crypto.randomBytes(2).toString('hex');
        const { error } = await supabase.from('plans').insert({ id, name, price_paise: price, txn_limit: txn, call_limit: calls, days });
        if (error) throw error;
        break;
      }
      case 'admin_plan_delete': {
        const { data: p } = await supabase.from('plans').select('days').eq('id', b.id).maybeSingle();
        if (!p) throw new ApiError(404, 'not_found', 'Plan not found');
        if (p.days === 0) throw new ApiError(400, 'free_plan', 'The Free plan can’t be deleted');
        const { count } = await supabase.from('subscriptions').select('user_id', { count: 'exact', head: true }).eq('plan_id', b.id);
        if ((count ?? 0) > 0) throw new ApiError(400, 'in_use', 'Merchants are on this plan. Move them to another plan first');
        await supabase.from('plans').delete().eq('id', b.id);
        break;
      }
      case 'admin_grant': {
        const { error } = await supabase.rpc('activate_plan', { p_user: b.user_id, p_plan: b.plan_id });
        if (error) throw new ApiError(400, 'grant_failed', error.message);
        break;
      }
      case 'admin_switch_off': {   // ends a paid plan now; the merchant drops back to Free
        await supabase.from('subscriptions').update({ ends_at: new Date().toISOString() }).eq('user_id', b.user_id);
        break;
      }

      case 'admin_list': case 'admin_set': case 'admin_probe': {
        if (b.action === 'admin_set') {
          await supabase.from('merchant_connections').update({ status: b.approve ? 'approved' : 'pending' }).eq('user_id', b.user_id);
        } else if (b.action === 'admin_probe') {
          const { data: c } = await supabase.from('merchant_connections').select('mid_enc').eq('user_id', b.user_id).maybeSingle();
          if (!c) throw new ApiError(404, 'no_connection', 'No connection');
          data = { raw: await fetchPaytmStatus(decrypt(c.mid_enc), 'KPPROBE00000') };
        } else {
          const [conns, paid, logs] = await Promise.all([
            supabase.from('merchant_connections').select('user_id,business_name,upi_masked,mid_masked,status,created_at').order('created_at', { ascending: false }),
            supabase.from('orders').select('amount_paise').eq('status', 'PAID').eq('purpose', 'payment'),
            supabase.from('api_logs').select('endpoint,status_code,ip,created_at').order('created_at', { ascending: false }).limit(50),
          ]);
          data = { connections: conns.data ?? [], volume: (paid.data ?? []).reduce((s, r) => s + r.amount_paise, 0), logs: logs.data ?? [] };
        }
        break;
      }
      default: throw new ApiError(400, 'unknown_action', 'Unknown action');
    }
    res.json({ status: 'success', data });
  } catch (e: any) {
    const http = e instanceof ApiError ? e.http : 500;
    if (http === 500) console.error(e);
    res.status(http).json({ status: 'error', error: { code: e.code || 'error', message: http === 500 ? 'Something went wrong' : e.message } });
  }
}
