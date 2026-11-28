import crypto from 'node:crypto';

export const ORDER_TTL_MS = 10 * 60 * 1000;
export const VALID_SECONDS = 600;
export const ORDER_ID_RE = /^(KP|QP)[0-9A-F]{10}$/; // KP = direct MID, QP = wallet

export function newOrderId(prefix: 'KP' | 'QP' = 'KP'): string {
  return prefix + crypto.randomBytes(5).toString('hex').toUpperCase();
}

/** Platform fee in paise, rounded half-up. Mirrors settle_order() in SQL, which is the source of truth. */
export function calcFee(grossPaise: number, pct: number) {
  const fee = Math.round((grossPaise * Math.round(pct * 100)) / 10000);
  return { gross: grossPaise, fee, net: grossPaise - fee };
}

// ---- validators ----
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
/** 12 digits, first digit 2-9, valid Verhoeff checksum. */
export const isAadhaar = (n: string) =>
  /^[2-9]\d{11}$/.test(n) && [...n].reverse().reduce((c, d, i) => VD[c][VP[i % 8][+d]], 0) === 0;
export const isUpi = (v: string) => /^[\w.\-]{2,}@[a-zA-Z]{2,}$/.test(v);
export const isIfsc = (v: string) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v);
export const isAccount = (v: string) => /^\d{9,18}$/.test(v);
export const isMid = (v: string) => /^[A-Za-z0-9@_\-]{6,40}$/.test(v);

/** "50" or "50.25" -> paise integer. Returns null if invalid or outside 1..100000 INR. */
export function parseAmount(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^\d{1,6}(\.\d{1,2})?$/.test(raw)) return null;
  const paise = Math.round(Number(raw) * 100);
  return paise >= 100 && paise <= 10_000_000 ? paise : null;
}

export function buildUpiUri(vpa: string, orderId: string, amountPaise: number): string {
  const am = (amountPaise / 100).toFixed(2);
  return (
    `upi://pay?pa=${encodeURIComponent(vpa)}&pn=${orderId}` +
    `&am=${am}&cu=INR&tn=${orderId}&tr=${orderId}`
  );
}

export function maskVpa(vpa: string): string {
  const [name, handle] = vpa.split('@');
  if (!handle) return '****';
  return `${name.slice(0, 2)}${'*'.repeat(Math.max(2, name.length - 2))}@${handle}`;
}

export const hashKey = (key: string) =>
  crypto.createHash('sha256').update(key).digest('hex');

// ---- AES-256-GCM for UPI ID / MID / webhook secrets ----
function encKey(): Buffer {
  const k = Buffer.from(process.env.ENCRYPTION_KEY || '', 'base64');
  if (k.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes base64');
  return k;
}
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join('.');
}
export function decrypt(blob: string): string {
  const [iv, tag, ct] = blob.split('.').map((s) => Buffer.from(s, 'base64'));
  const d = crypto.createDecipheriv('aes-256-gcm', encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

// ---- Paytm verification decision (never returns PAID unless every rule passes) ----
export type Decision = {
  status: 'PAID' | 'PENDING' | 'UNAVAILABLE';
  utr?: string;
  reason: string;
};

export function decide(
  resp: any,
  expect: { mid: string; orderId: string; amountPaise: number }
): Decision {
  if (!resp || typeof resp !== 'object') return { status: 'UNAVAILABLE', reason: 'no_response' };
  if (String(resp.RESPCODE) === '334') return { status: 'PENDING', reason: 'txn_not_found' };
  if (resp.STATUS !== 'TXN_SUCCESS') return { status: 'PENDING', reason: 'not_success' };
  if (String(resp.RESPCODE) !== '01') return { status: 'PENDING', reason: 'bad_respcode' };
  if (resp.ORDERID !== expect.orderId) return { status: 'PENDING', reason: 'orderid_mismatch' };
  if (resp.MID !== expect.mid) return { status: 'PENDING', reason: 'mid_mismatch' };
  const amt = String(resp.TXNAMOUNT ?? '');
  if (!/^\d+(\.\d{1,2})?$/.test(amt) || Math.round(Number(amt) * 100) !== expect.amountPaise)
    return { status: 'PENDING', reason: 'amount_mismatch' };
  const utr = String(resp.BANKTXNID ?? '');
  if (!/^\d{12}$/.test(utr)) return { status: 'PENDING', reason: 'bad_utr' };
  return { status: 'PAID', utr, reason: 'ok' };
}

/** "100, 500, 1000" or [100, 500] -> unique amounts in paise (1 to 100000 rupees, 2 decimals max), at most 6. */
export function parseAmountList(input: unknown): number[] {
  const parts = Array.isArray(input) ? input : String(input ?? '').split(',');
  const out = new Set<number>();
  for (const p of parts) {
    const s = String(p).trim();
    if (!/^\d{1,6}(\.\d{1,2})?$/.test(s)) continue;
    const paise = Math.round(Number(s) * 100);
    if (paise >= 100 && paise <= 10_000_000) out.add(paise);
  }
  return [...out].slice(0, 6);
}

/** '' clears the number. Returns digits with country code (a bare 10-digit Indian mobile gets 91), or null if invalid. */
export function normalizeWhatsApp(input: unknown): string | null {
  const raw = String(input ?? '').trim();
  if (raw === '') return '';
  let d = raw.replace(/[\s\-().]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.startsWith('00')) d = d.slice(2);
  if (!/^\d+$/.test(d)) return null;
  if (d.length === 10 && /^[6-9]/.test(d)) d = '91' + d;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}
