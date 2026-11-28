import type { VercelRequest, VercelResponse } from '@vercel/node';
import crypto from 'node:crypto';
import { ApiError, supabase, makeAdminToken } from '../lib/server';

// Password-only admin sign in. The password lives in the ADMIN_PASSWORD env var, never in code.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  try {
    if (req.method !== 'POST') throw new ApiError(405, 'method_not_allowed', 'Use POST');
    const pw = process.env.ADMIN_PASSWORD;
    if (!pw) throw new ApiError(503, 'admin_not_configured', 'Admin access is not configured');
    const ip = (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() || 'unknown';
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    const { count } = await supabase.from('admin_attempts').select('id', { count: 'exact', head: true }).eq('ip', ip).gte('at', since);
    if ((count ?? 0) >= 5) throw new ApiError(429, 'too_many_attempts', 'Too many attempts. Try again in 15 minutes');
    const h = (v: string) => crypto.createHash('sha256').update(v).digest();
    if (!crypto.timingSafeEqual(h(String(req.body?.password ?? '')), h(pw))) {
      await supabase.from('admin_attempts').insert({ ip });
      throw new ApiError(401, 'wrong_password', 'Incorrect password');
    }
    res.json({ status: 'success', data: { token: makeAdminToken() } });
  } catch (e: any) {
    const http = e instanceof ApiError ? e.http : 500;
    res.status(http).json({ status: 'error', error: { code: e.code || 'error', message: http === 500 ? 'Something went wrong' : e.message } });
  }
}
