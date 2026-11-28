import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabase, deliver } from '../lib/server';

// Called every minute by Supabase pg_cron + pg_net. Retries failed webhooks and expires stale orders.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!process.env.CRON_SECRET || req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`)
    return res.status(401).json({ status: 'error' });
  const now = new Date().toISOString();

  const day = new Date(Date.now() - 86400_000).toISOString();
  await supabase.from('rate_events').delete().lt('at', day);
  await supabase.from('admin_attempts').delete().lt('at', day);
  await supabase.from('orders').update({ status: 'EXPIRED' }).eq('status', 'PENDING').lt('expires_at', now);

  const { data: due } = await supabase.from('webhook_deliveries').select('id,webhook_id,event,order_id,payload,attempt')
    .eq('success', false).not('next_retry_at', 'is', null).lte('next_retry_at', now).limit(50);
  let sent = 0;
  for (const d of due ?? []) {
    // claim the row so overlapping runs never double-send
    const { data: claimed } = await supabase.from('webhook_deliveries').update({ next_retry_at: null })
      .eq('id', d.id).not('next_retry_at', 'is', null).select('id');
    if (!claimed?.length) continue;
    const { data: hook } = await supabase.from('webhooks').select('id,url,secret_enc').eq('id', d.webhook_id).eq('active', true).maybeSingle();
    if (!hook) continue;
    await deliver(hook, d.event, d.order_id, d.payload, d.attempt + 1); sent++;
  }
  res.json({ status: 'success', retried: sent });
}
