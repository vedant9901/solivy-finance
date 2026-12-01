'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { money, purchaseCalc } from '../../lib/utils';

/**
 * v2.13.0 — edit what a commercial or third-party bill prints, before generating it.
 *
 * Bought at ₹30, billed at ₹35: the values typed here are saved for this one document only and the
 * purchase is never changed — its payable, payments, ledger and reports stay what was bought.
 * Leaving a field empty prints the purchase's own value.
 */
const FIELDS: Array<[string, string, 'number' | 'text' | 'date']> = [
  ['rate', 'Rate (₹/kg)', 'number'], ['net_weight', 'Net weight (kg)', 'number'], ['gross_weight', 'Gross weight (kg)', 'number'], ['bags_qty', 'Bags', 'number'],
  ['goods_description', 'Goods description', 'text'], ['hsn', 'HSN', 'text'], ['truck_number', 'Truck no.', 'text'], ['invoice_no', 'Invoice no.', 'text'], ['purchase_date', 'Bill date', 'date'],
  ['freight', 'Freight', 'number'], ['unload_charge', 'Unloading', 'number'], ['driver_rokdi', 'Driver rokdi', 'number'], ['other_charges', 'Other charges', 'number'],
  ['discount_pct', 'Discount %', 'number'], ['moisture', 'Moisture', 'number'], ['quality_deduct_per_mt', 'Quality deduct / MT', 'number'], ['quality_deduct_rate_per_kg', 'Quality deduct / kg', 'number'],
];

export default function BillOverrideDialog({ purchase, billType, thirdPartyId, thirdPartyName, mode, onClose }: { purchase: any; billType: 'purchase' | 'third-party'; thirdPartyId?: number; thirdPartyName?: string; mode: string; onClose: () => void }) {
  const [ov, setOv] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const [loaded, setLoaded] = useState(false);
  const companyId = typeof window !== 'undefined' ? Number(sessionStorage.getItem('aksh-company-id') || 1) : 1;
  const base = `/api/purchase-bill?mode=${mode}&company_id=${companyId}&id=${purchase.id}&bill_type=${billType}${billType === 'third-party' ? `&third_party_id=${thirdPartyId}` : ''}`;
  useEffect(() => { fetch(`${base}&overrides_of=1`, { cache: 'no-store' }).then((r) => r.json()).then((j) => { const o: any = {}; for (const [k, v] of Object.entries(j.overrides || {})) o[k] = String(v); setOv(o); }).catch(() => {}).finally(() => setLoaded(true)); }, [base]);
  const clean = () => Object.fromEntries(Object.entries(ov).filter(([, v]) => String(v).trim() !== ''));
  const preview = useMemo(() => { const m: any = { ...purchase }; for (const [k, v] of Object.entries(clean())) m[k] = FIELDS.find((f) => f[0] === k)?.[2] === 'number' ? Number(v) : v; try { return purchaseCalc(m); } catch { return null; } }, [ov, purchase]);
  const changed = Object.keys(clean()).length;
  const post = async (body: any) => { const r = await fetch('/api/purchase-bill', { method: 'POST', headers: { 'content-type': 'application/json', 'x-aksh-mode': mode }, body: JSON.stringify({ id: purchase.id, bill_type: billType, third_party_id: thirdPartyId, ...body }) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw Error(j.error || 'Could not save the bill values.'); return j; };
  const go = async (save: boolean) => { setBusy(true); setErr(''); try { if (save) await post(changed ? { action: 'save-overrides', overrides: clean() } : { action: 'clear-overrides' }); window.open(base, '_blank'); onClose(); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  const reset = async () => { setBusy(true); setErr(''); try { await post({ action: 'clear-overrides' }); setOv({}); } catch (e: any) { setErr(e.message); } finally { setBusy(false); } };
  return <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="Bill values">
    <div className="motion-scale w-full max-w-3xl rounded-3xl bg-white p-5 shadow-2xl sm:p-6 max-h-[92vh] overflow-y-auto">
      <div className="text-xs font-black uppercase tracking-[.16em] text-red-600">{billType === 'third-party' ? `3rd Party Bill${thirdPartyName ? ` — ${thirdPartyName}` : ''}` : 'Commercial Bill'}</div>
      <h3 className="mt-1 text-xl font-black">Bill values for {purchase.invoice_no || purchase.sample_no}</h3>
      <p className="muted mt-1 text-sm">Change any value this bill should print differently. Empty fields use the purchase. The purchase, its payable and your books are <b>not</b> changed.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">{FIELDS.map(([k, l, t]) => <label key={k} className="text-sm font-semibold">{l}<input type={t} aria-label={l} value={ov[k] ?? ''} placeholder={String(purchase[k] ?? '')} onChange={(e) => setOv((p) => ({ ...p, [k]: e.target.value }))} /></label>)}</div>
      {preview && <div className="mt-4 grid gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm sm:grid-cols-3">
        <div>Purchase net payable<div className="font-black">{money(purchase.net_payable)}</div></div>
        <div>This bill — gross<div className="font-black">{money(preview.gross_amount)}</div></div>
        <div>This bill — net<div className="font-black">{money(preview.net_payable)}</div></div>
      </div>}
      {err && <p className="mt-3 text-sm text-red-700" role="alert">{err}</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="primary btn" disabled={busy || !loaded} onClick={() => go(true)}>{changed ? `Save ${changed} value${changed === 1 ? '' : 's'} & generate` : 'Generate with purchase values'}</button>
        <button className="secondary btn" disabled={busy} onClick={reset}>Reset to purchase values</button>
        <button className="btn border border-slate-200 bg-white" onClick={onClose}>Cancel</button>
      </div>
    </div>
  </div>;
}
