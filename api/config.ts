import type { VercelRequest, VercelResponse } from '@vercel/node';
import { supabase } from '../lib/server';

// Public site settings. Only the WhatsApp number is shared; empty means the chat button is not shown.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const { data } = await supabase.from('platform_settings').select('whatsapp_number').eq('id', 1).maybeSingle();
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=60');
  res.json({ status: 'success', data: { whatsapp: data?.whatsapp_number || '' } });
}
