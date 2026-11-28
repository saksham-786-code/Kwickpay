import { describe, it, expect } from 'vitest';
import { newOrderId, ORDER_ID_RE, buildUpiUri, parseAmount, decide, calcFee, isAadhaar, isUpi, isIfsc, isAccount, parseAmountList, normalizeWhatsApp } from '../lib/core';

describe('order id', () => {
  it('is KP + 10 uppercase hex = 12 chars', () => {
    for (let i = 0; i < 200; i++) {
      const id = newOrderId();
      expect(id).toHaveLength(12);
      expect(id).toMatch(ORDER_ID_RE);
    }
  });
});

describe('upi uri', () => {
  it('matches exact format', () => {
    expect(buildUpiUri('shop@paytm', 'KP0123456789', 5000)).toBe(
      'upi://pay?pa=shop%40paytm&pn=KP0123456789&am=50.00&cu=INR&tn=KP0123456789&tr=KP0123456789'
    );
  });
});

describe('amount', () => {
  it('accepts valid, rejects invalid', () => {
    expect(parseAmount('50')).toBe(5000);
    expect(parseAmount('50.5')).toBe(5050);
    for (const bad of ['0', '-5', 'abc', '1.234', '100001', '', undefined]) expect(parseAmount(bad)).toBeNull();
  });
});

describe('verification decision', () => {
  const exp = { mid: 'MID123', orderId: 'KP0123456789', amountPaise: 5000 };
  const ok = { STATUS: 'TXN_SUCCESS', RESPCODE: '01', ORDERID: exp.orderId, MID: exp.mid, TXNAMOUNT: '50.00', BANKTXNID: '123456789012' };
  it('PAID when every rule passes', () => expect(decide(ok, exp)).toMatchObject({ status: 'PAID', utr: '123456789012' }));
  it('334 is PENDING', () => expect(decide({ RESPCODE: '334' }, exp).status).toBe('PENDING'));
  it('null response is UNAVAILABLE', () => expect(decide(null, exp).status).toBe('UNAVAILABLE'));
  const cases: [string, object][] = [
    ['status', { STATUS: 'PENDING' }],
    ['respcode', { RESPCODE: '227' }],
    ['orderid', { ORDERID: 'KPAAAAAAAAAA' }],
    ['mid', { MID: 'OTHER' }],
    ['amount', { TXNAMOUNT: '49.99' }],
    ['utr short', { BANKTXNID: '12345' }],
    ['utr missing', { BANKTXNID: undefined }],
  ];
  it.each(cases)('never PAID on %s mismatch', (_n, patch) =>
    expect(decide({ ...ok, ...patch }, exp).status).not.toBe('PAID'));
});

describe('wallet', () => {
  it('wallet order ids use QP and stay 12 chars', () => { const id = newOrderId('QP'); expect(id).toMatch(/^QP[0-9A-F]{10}$/); expect(id).toMatch(ORDER_ID_RE); });
  it('fee math: gross = fee + net', () => {
    expect(calcFee(4999, 2.5)).toEqual({ gross: 4999, fee: 125, net: 4874 });
    expect(calcFee(10000, 1)).toEqual({ gross: 10000, fee: 100, net: 9900 });
    expect(calcFee(50000, 5)).toEqual({ gross: 50000, fee: 2500, net: 47500 });
  });
  it('aadhaar needs 12 digits, a leading 2-9 and a valid checksum', () => {
    expect(isAadhaar('234123412346')).toBe(true);
    for (const bad of ['234123412345', '123412341234', '2341234123', 'abcdefghijkl']) expect(isAadhaar(bad)).toBe(false);
  });
  it('payout destination validators', () => {
    expect(isUpi('shop@okbank')).toBe(true); expect(isUpi('shop')).toBe(false);
    expect(isIfsc('HDFC0001234')).toBe(true); expect(isIfsc('HDFC1001234')).toBe(false);
    expect(isAccount('123456789')).toBe(true); expect(isAccount('12345678')).toBe(false); expect(isAccount('1234567890123456789')).toBe(false);
  });
});

describe('payment forms', () => {
  it('parses suggested amounts into unique paise values, 6 at most', () => {
    expect(parseAmountList('100, 500, 1000, 500, 0, abc, 100001, 25.5')).toEqual([10000, 50000, 100000, 2550]);
    expect(parseAmountList([10, 20])).toEqual([1000, 2000]);
    expect(parseAmountList('1,2,3,4,5,6,7,8')).toHaveLength(6);
    expect(parseAmountList('')).toEqual([]);
  });
});

describe('whatsapp number', () => {
  it('normalises, requires a country code and allows clearing', () => {
    expect(normalizeWhatsApp('+91 98765 43210')).toBe('919876543210');
    expect(normalizeWhatsApp('98765-43210')).toBe('919876543210');
    expect(normalizeWhatsApp('0044 7911 123456')).toBe('447911123456');
    expect(normalizeWhatsApp('')).toBe('');
    for (const bad of ['abc', '12345', '+0123456789', '1234567890123456']) expect(normalizeWhatsApp(bad)).toBeNull();
  });
});
