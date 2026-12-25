'use client';
import React, { useState } from 'react';
import { money } from '../../lib/utils';

/**
 * v2.13.2 — change only the receivable of a purchase whose payments are already allocated.
 * Who owes you and in how many days; the vendor payable, payments and TDS are not touched.
 */
export default function ReceivableEditDialog({ purchase, parties, api, PartyPicker, onClose, onSaved }: { purchase: any; parties: any[]; api: any; PartyPicker: any; onClose: () => void; onSaved: (msg: string) => void }) {
  const [f, setF] = useState<any>({ receivable_party_id: purchase.receivable_party_id || '', receivable_bill_date: purchase.receivable_bill_date || purchase.purchase_date || '', receivable_due_days: purchase.receivable_due_days ?? 0, receivable_due_date: purchase.receivable_due_date || '', receivable_notes: purchase.receivable_notes || '' });
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  const received = Number(purchase.received_amount || 0) > 0;
  const amount = Number(purchase.net_payable || 0) + Number(purchase.discount_amount || 0) + Number(purchase.other_charges || 0);
  const save = async () => {
    setBusy(true); setErr('');
    try {
      const j = await api('/purchases', { method: 'PUT', body: JSON.stringify({ id: purchase.id, receivable_only: true, ...f, receivable_party_id: Number(f.receivable_party_id) || 0 }) });
      onSaved(j.message || 'Receivable updated.'); onClose();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  };
  return <div className="fixed inset-0 z-[110] grid place-items-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="Edit receivable">
    <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl sm:p-6">
      <div className="text-xs font-black uppercase tracking-[.16em]" style={{ color: 'var(--accent-ink)' }}>Receivable · {purchase.sample_no}</div>
      <h3 className="mt-1 text-xl font-black">Who owes you for this purchase</h3>
      <p className="muted mt-1 text-sm">{Number(purchase.paid_amount || 0) > 0 ? 'Payments are already allocated, so the purchase itself is locked. ' : ''}You can set or change the receivable — the vendor payable, its payments and TDS are not affected. Amount {money(amount)} is taken from the purchase.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">{received
          ? <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">Party: <b>{purchase.receivable_party_name}</b> — receipts are already recorded, so the party cannot change.</div>
          : <><label className="text-sm font-semibold">Receivable party</label><PartyPicker parties={(parties || []).filter((p: any) => p.active)} value={f.receivable_party_id} onChange={(id: number) => setF({ ...f, receivable_party_id: id })} /></>}</div>
        <label className="text-sm font-semibold">Bill date<input type="date" aria-label="Receivable bill date" min={purchase.purchase_date} value={f.receivable_bill_date} onChange={(e) => setF({ ...f, receivable_bill_date: e.target.value, receivable_due_date: '' })} /><span className="muted block text-xs font-normal">When the party was billed. Not before the purchase date ({purchase.purchase_date}).</span></label>
        <label className="text-sm font-semibold">Receivable days<input type="number" min={0} aria-label="Receivable days" value={f.receivable_due_days} onChange={(e) => setF({ ...f, receivable_due_days: e.target.value, receivable_due_date: '' })} /></label>
        <label className="text-sm font-semibold">Due date<input type="date" aria-label="Receivable due date" value={f.receivable_due_date} onChange={(e) => setF({ ...f, receivable_due_date: e.target.value })} /><span className="muted block text-xs font-normal">Leave empty to count the days from the bill date.</span></label>
        <label className="text-sm font-semibold sm:col-span-2">Notes<input aria-label="Receivable notes" value={f.receivable_notes} onChange={(e) => setF({ ...f, receivable_notes: e.target.value })} /></label>
      </div>
      {err && <p className="mt-3 text-sm text-red-700" role="alert">{err}</p>}
      <div className="mt-4 flex flex-wrap justify-end gap-2">
        {!received && purchase.receivable_party_id && <button className="danger-outline btn mr-auto" disabled={busy} onClick={() => { setF({ ...f, receivable_party_id: '' }); }}>Remove receivable</button>}
        <button className="btn border border-slate-200 bg-white" onClick={onClose}>Cancel</button>
        <button className="primary btn" disabled={busy} onClick={save}>Save receivable</button>
      </div>
    </div>
  </div>;
}
