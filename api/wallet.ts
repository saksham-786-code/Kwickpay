import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { ApiError, supabase, requireUser, requireAdmin } from '../lib/server';
import { encrypt, decrypt, isAadhaar, isUpi, isIfsc, isAccount, isMid, normalizeWhatsApp } from '../lib/core';

const BUCKET = 'kyc';
const bad = (code: string, msg: string, http = 400) => new ApiError(http, code, msg);
const toPaise = (v: unknown) => { const s = String(v ?? '').trim(); return /^\d{1,8}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : 0; };
const mask = (v: string) => v.slice(0, 2) + '****' + v.slice(-2);
const NIL = '00000000-0000-0000-0000-000000000000';
const rpc = async (fn: string, args: any) => {
  const { error } = await supabase.rpc(fn, args);
  if (error) throw bad(error.code === '23505' ? 'duplicate_utr' : 'rejected', error.code === '23505' ? 'That bank reference was already used on another payout' : error.message);
};

export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') throw bad('method_not_allowed', 'Use POST', 405);
    const b = req.body || {};
    const action = String(b.action || '');
    if (action.startsWith('admin_')) requireAdmin(req);
    const user: any = action.startsWith('admin_') ? null : await requireUser(req);
    let data: any = {};

    switch (action) {
      // ---------------- merchant: KYC ----------------
      case 'kyc_start': {
        const { data: open } = await supabase.from('kyc_submissions').select('status').eq('user_id', user.id).in('status', ['pending', 'approved']).maybeSingle();
        if (open) throw bad('kyc_exists', open.status === 'approved' ? 'Your KYC is already approved' : 'Your KYC is already under review');
        const otp = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');   // server-generated so it cannot be pre-recorded
        const { data: ch, error } = await supabase.from('kyc_challenges')
          .insert({ user_id: user.id, otp, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() }).select('id').single();
        if (error) throw error;
        data = { challenge_id: ch.id, otp };
        break;
      }
      case 'kyc_submit': {
        const name = String(b.legal_name || '').trim(), biz = String(b.business_name || '').trim();
        const aadhaar = String(b.aadhaar || '').replace(/\s/g, '');
        if (name.length < 2 || name.length > 100) throw bad('invalid_name', 'Enter your full legal name');
        if (biz.length < 2 || biz.length > 100) throw bad('invalid_business', 'Enter your registered business or shop name');
        if (!isAadhaar(aadhaar)) throw bad('invalid_aadhaar', 'Enter a valid 12-digit Aadhaar number');
        const dir = `${user.id}/${String(b.challenge_id)}`;
        const paths = [b.front_path, b.back_path, b.video_path].map(String);
        if (!paths.every((p) => p.startsWith(dir + '/') && /^[\w\-\/]+\.(jpe?g|png|webp|mp4|webm|mov)$/i.test(p)))
          throw bad('invalid_files', 'Upload the Aadhaar photos and the verification video again');
        const { data: ch } = await supabase.from('kyc_challenges').select('id,otp,expires_at,used').eq('id', b.challenge_id).eq('user_id', user.id).maybeSingle();
        if (!ch || ch.used || new Date(ch.expires_at).getTime() < Date.now()) throw bad('challenge_expired', 'Your verification code expired. Start KYC again');
        const { data: listed } = await supabase.storage.from(BUCKET).list(dir);
        const have = new Set((listed ?? []).map((f) => f.name));
        if (!paths.every((p) => have.has(p.split('/').pop()!))) throw bad('files_missing', 'Some files did not upload. Try again');
        const { error } = await supabase.from('kyc_submissions').insert({
          user_id: user.id, legal_name: name, business_name: biz, aadhaar_enc: encrypt(aadhaar), aadhaar_last4: aadhaar.slice(-4),
          front_path: paths[0], back_path: paths[1], video_path: paths[2], otp: ch.otp });
        if (error) throw error.code === '23505' ? bad('kyc_exists', 'You already have a KYC submission in review or approved') : error;
        await supabase.from('kyc_challenges').update({ used: true }).eq('id', ch.id);
        break;
      }
      // ---------------- merchant: payout profile + withdrawals ----------------
      case 'save_payout_profile': {
        if (b.kind === 'upi') {
          const upi = String(b.upi_id || '').trim();
          if (!isUpi(upi)) throw bad('invalid_upi', 'Enter a valid UPI ID like name@bank');
          const { error } = await supabase.from('payout_profiles').upsert({ user_id: user.id, kind: 'upi', upi_id: upi, holder_name: null, account_enc: null, account_last4: null, ifsc: null, updated_at: new Date().toISOString() });
          if (error) throw error;
        } else if (b.kind === 'bank') {
          const holder = String(b.holder_name || '').trim(), acc = String(b.account_no || '').trim(), ifsc = String(b.ifsc || '').trim().toUpperCase();
          if (holder.length < 2) throw bad('invalid_holder', 'Enter the account holder name');
          if (!isAccount(acc)) throw bad('invalid_account', 'Account number must be 9 to 18 digits');
          if (!isIfsc(ifsc)) throw bad('invalid_ifsc', 'Enter a valid IFSC code like HDFC0001234');
          const { error } = await supabase.from('payout_profiles').upsert({ user_id: user.id, kind: 'bank', upi_id: null, holder_name: holder, account_enc: encrypt(acc), account_last4: acc.slice(-4), ifsc, updated_at: new Date().toISOString() });
          if (error) throw error;
        } else throw bad('invalid_kind', 'Choose UPI or bank transfer');
        break;
      }
      case 'request_payout': {
        let amount = 0;
        if (b.max) {
          const { data: w } = await supabase.from('wallet_accounts').select('available_paise').eq('user_id', user.id).maybeSingle();
          amount = w?.available_paise ?? 0;
        } else amount = toPaise(b.amount);
        if (amount <= 0) throw bad('invalid_amount', 'Enter an amount above ₹0');
        const { data: id, error } = await supabase.rpc('request_payout', { p_user: user.id, p_amount: amount });
        if (error) throw bad('payout_failed', error.message);
        const { data: po } = await supabase.from('payouts').select('amount_paise,fee_pct,fee_paise,net_paise').eq('id', id).single();
        data = { payout_id: id, amount: po!.amount_paise / 100, fee_pct: po!.fee_pct, fee: po!.fee_paise / 100, receive: po!.net_paise / 100 };
        break;
      }

      // ---------------- admin: platform settings ----------------
      case 'admin_settings_get': {
        const { data: s } = await supabase.from('platform_settings').select('master_upi_masked,master_mid_masked,fee_pct,master_mid_enc,whatsapp_number').eq('id', 1).single();
        data = { upi: s?.master_upi_masked ?? null, mid: s?.master_mid_masked ?? null, fee_pct: s?.fee_pct ?? 2.5, ready: !!s?.master_mid_enc, whatsapp: s?.whatsapp_number ?? '' };
        break;
      }
      case 'admin_settings_set': {
        const patch: any = { updated_at: new Date().toISOString() };
        if (b.master_upi) { const v = String(b.master_upi).trim(); if (!isUpi(v)) throw bad('invalid_upi', 'Enter a valid master UPI ID'); patch.master_upi_enc = encrypt(v); patch.master_upi_masked = mask(v); }
        if (b.master_mid) { const v = String(b.master_mid).trim(); if (!isMid(v)) throw bad('invalid_mid', 'Enter a valid master Paytm MID'); patch.master_mid_enc = encrypt(v); patch.master_mid_masked = mask(v); }
        if (b.fee_pct !== undefined && b.fee_pct !== '') {
          const f = Number(b.fee_pct);
          if (!(f >= 1 && f <= 5) || Math.abs(f * 100 - Math.round(f * 100)) > 1e-9) throw bad('invalid_fee', 'Platform fee must be between 1% and 5%, up to 2 decimals');
          patch.fee_pct = f;
        }
        if (b.whatsapp !== undefined) {   // '' removes the number, which hides the chat button
          const w = normalizeWhatsApp(b.whatsapp);
          if (w === null) throw bad('invalid_whatsapp', 'Enter the WhatsApp number with country code, for example +91 98765 43210');
          patch.whatsapp_number = w || null;
        }
        const { error } = await supabase.from('platform_settings').update(patch).eq('id', 1);
        if (error) throw error;
        break;
      }

      // ---------------- admin: KYC queue ----------------
      case 'admin_kyc_list': {
        let q = supabase.from('kyc_submissions').select('id,user_id,legal_name,business_name,aadhaar_last4,status,reject_note,created_at').order('created_at', { ascending: false }).limit(100);
        if (['pending', 'approved', 'rejected'].includes(b.status)) q = q.eq('status', b.status);
        const { data: rows } = await q;
        const ids = [...new Set((rows ?? []).map((r) => r.user_id))];
        const { data: ps } = await supabase.from('profiles').select('id,email').in('id', ids.length ? ids : [NIL]);
        data = { rows: (rows ?? []).map((r) => ({ ...r, email: ps?.find((p) => p.id === r.user_id)?.email ?? '' })) };
        break;
      }
      case 'admin_kyc_view': {
        const { data: k } = await supabase.from('kyc_submissions').select('*').eq('id', b.id).maybeSingle();
        if (!k) throw bad('not_found', 'Submission not found', 404);
        const sign = async (p: string) => (await supabase.storage.from(BUCKET).createSignedUrl(p, 300)).data?.signedUrl ?? null;
        data = { id: k.id, status: k.status, otp: k.otp, legal_name: k.legal_name, business_name: k.business_name, aadhaar: decrypt(k.aadhaar_enc),
          reject_note: k.reject_note, front: await sign(k.front_path), back: await sign(k.back_path), video: await sign(k.video_path) };
        break;
      }
      case 'admin_kyc_review': {
        const note = String(b.note || '').trim();
        if (!b.approve && note.length < 5) throw bad('note_required', 'Enter a rejection reason of at least 5 characters');
        await rpc('kyc_review', { p_id: b.id, p_approve: !!b.approve, p_note: note, p_admin: null });
        break;
      }

      // ---------------- admin: withdrawals ----------------
      case 'admin_payouts': {
        let q = supabase.from('payouts').select('*').order('created_at', { ascending: false }).limit(100);
        if (['pending', 'settled', 'rejected'].includes(b.status)) q = q.eq('status', b.status);
        const { data: rows } = await q;
        const ids = [...new Set((rows ?? []).map((r) => r.user_id))];
        const { data: ps } = await supabase.from('profiles').select('id,email,business_name').in('id', ids.length ? ids : [NIL]);
        data = { rows: (rows ?? []).map((r) => {
          const p = ps?.find((x) => x.id === r.user_id);
          return { id: r.id, status: r.status, amount_paise: r.amount_paise, fee_pct: r.fee_pct, fee_paise: r.fee_paise, net_paise: r.net_paise, created_at: r.created_at, utr: r.utr, note: r.note,
            merchant: p?.business_name || p?.email || r.user_id, email: p?.email,
            dest: r.dest_kind === 'upi' ? { kind: 'upi', upi: r.dest_upi } : { kind: 'bank', holder: r.dest_holder, account: decrypt(r.dest_account_enc), ifsc: r.dest_ifsc } };
        }) };
        break;
      }
      case 'admin_payout_settle': {
        const utr = String(b.utr || '').trim();
        if (!/^\d{12}$/.test(utr)) throw bad('invalid_utr', 'Enter the 12-digit bank reference UTR');
        await rpc('settle_payout', { p_id: b.id, p_utr: utr, p_admin: null });
        break;
      }
      case 'admin_payout_reject': {
        const note = String(b.note || '').trim();
        if (note.length < 5) throw bad('note_required', 'Enter a reason of at least 5 characters so the merchant knows why');
        await rpc('reject_payout', { p_id: b.id, p_note: note, p_admin: null });
        break;
      }
      default: throw bad('unknown_action', 'Unknown action');
    }
    res.json({ status: 'success', data });
  } catch (e: any) {
    const http = e instanceof ApiError ? e.http : 500;
    if (http === 500) console.error(e);
    res.status(http).json({ status: 'error', error: { code: e.code || 'error', message: http === 500 ? 'Something went wrong' : e.message } });
  }
}
