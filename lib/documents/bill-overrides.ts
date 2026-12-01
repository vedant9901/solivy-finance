import { purchaseCalc, effectiveDiscountRule } from '../utils';

/**
 * v2.13.0 — values a commercial or third-party bill may print differently from the purchase.
 *
 * A trader often bills onward at a different figure than they bought at — bought at ₹30, billed at
 * ₹35 — or needs a different weight, description or date on the document. These overrides belong
 * to **one document** (purchase × bill type × third party), are stored apart from the purchase in
 * `document_overrides`, and are applied only when that document is rendered.
 *
 * The purchase, its payable, its payments, the vendor ledger and every report are untouched: the
 * accounting record stays what was actually bought. Amounts on the overridden bill are recomputed
 * by the same `purchaseCalc` the purchase uses, under the discount rule the purchase was saved
 * with, so the document's own arithmetic stays consistent. Every save is audited.
 */
export const NUMERIC_OVERRIDES = ['rate', 'net_weight', 'gross_weight', 'bags_qty', 'freight', 'unload_charge', 'driver_rokdi', 'other_charges', 'discount_pct', 'moisture', 'quality_deduct_per_mt', 'quality_deduct_rate_per_kg'] as const;
export const TEXT_OVERRIDES = ['goods_description', 'truck_number', 'hsn', 'invoice_no', 'purchase_date'] as const;
export type BillDocType = 'commercial' | 'third-party';

/** Only the listed fields, each validated; anything else is dropped, never stored. */
export function sanitizeOverrides(input: any): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
  for (const k of NUMERIC_OVERRIDES) {
    const v = input[k];
    if (v === undefined || v === null || v === '') continue;
    const num = Number(v);
    if (!Number.isFinite(num) || num < 0) throw Error(`${k.replaceAll('_', ' ')} must be a number of zero or more.`);
    if (k === 'rate' && num <= 0) throw Error('Rate must be greater than zero.');
    if (k === 'discount_pct' && num > 100) throw Error('Discount cannot exceed 100 %.');
    out[k] = Math.round(num * 10000) / 10000;
  }
  for (const k of TEXT_OVERRIDES) {
    const v = input[k];
    if (v === undefined || v === null) continue;
    const t = String(v).trim();
    if (!t) continue;
    if (k === 'purchase_date' && !/^\d{4}-\d{2}-\d{2}$/.test(t)) throw Error('Bill date must be a valid date.');
    out[k] = t.slice(0, 160);
  }
  return out;
}

/** The purchase as this bill prints it. Never written back. */
export function applyOverrides(row: any, overrides: Record<string, any>, companyDiscountDefault: number) {
  const keys = Object.keys(overrides || {});
  if (!keys.length) return { row, applied: [] as string[] };
  const next = { ...row, ...overrides };
  if (keys.some((k) => (NUMERIC_OVERRIDES as readonly string[]).includes(k))) {
    const rule = effectiveDiscountRule(row, companyDiscountDefault).rule;
    Object.assign(next, purchaseCalc({ ...next, discount_after_quality: rule }));
  }
  return { row: next, applied: keys };
}

export function loadOverrides(d: any, purchaseId: number, docType: BillDocType, thirdPartyId: number): Record<string, any> {
  try {
    const r = d.prepare('SELECT overrides FROM document_overrides WHERE purchase_id=? AND doc_type=? AND third_party_id=?').get(purchaseId, docType, docType === 'third-party' ? thirdPartyId : 0) as any;
    return r ? sanitizeOverrides(JSON.parse(r.overrides || '{}')) : {};
  } catch { return {}; }
}
