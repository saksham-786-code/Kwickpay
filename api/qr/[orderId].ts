import type { VercelRequest, VercelResponse } from '@vercel/node';
import QRCode from 'qrcode';
import { supabase } from '../../lib/server';
import { ORDER_ID_RE } from '../../lib/core';

// /api/qr/KP1234567890.svg  or  .png
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const raw = String(req.query.orderId ?? '');
  const m = raw.match(/^([A-Z0-9]+)(?:\.(svg|png))?$/);
  if (!m || !ORDER_ID_RE.test(m[1])) return res.status(400).json({ status: 'error', error: { code: 'invalid_order_id', message: 'Bad order id' } });

  const { data } = await supabase.from('orders').select('upi_uri').eq('order_id', m[1]).maybeSingle();
  if (!data) return res.status(404).json({ status: 'error', error: { code: 'order_not_found', message: 'No such order' } });

  res.setHeader('Cache-Control', 'public, max-age=600, immutable');
  if (m[2] === 'png') {
    const png = await QRCode.toBuffer(data.upi_uri, { width: 400, margin: 4 });
    res.setHeader('Content-Type', 'image/png');
    return res.status(200).send(png);
  }
  const svg = await QRCode.toString(data.upi_uri, { type: 'svg', margin: 4, width: 400 });
  res.setHeader('Content-Type', 'image/svg+xml');
  return res.status(200).send(svg);
}
