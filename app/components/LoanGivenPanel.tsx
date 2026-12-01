'use client';
import React, { useEffect, useState } from 'react';
import { money } from '../../lib/utils';
import { invalidateClientCache } from '../lib/client-http';

/**
 * v2.13.0 — Loan Given: money this organization lends to a party or to another organization of
 * the same client. Lending debits the paying account; repayments credit the receiving account,
 * principal and interest separately. Posted entries are reversed, never edited.
 */
const today = () => new Date().toISOString().slice(0, 10);
async function post(body: any, mode: string) {
  const r = await fetch('/api/loans-given', { method: 'POST', headers: { 'content-type': 'application/json', 'x-aksh-mode': mode }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(j.error || 'Could not post.');
  return j;
}

export default function LoanGivenPanel({ data, companies, mode, reload, PartyPicker }: { data: any; companies: any[]; mode: string; reload: () => any; PartyPicker?: any }) {
  const tracking = data.bankTracking !== false;
  const blank = { borrower_type: 'PARTY', loan_date: today(), principal_amount: '', account_id: '', party_id: '', destination_company_id: '', destination_account_id: '', interest_rate: '', due_date: '', reference_no: '', narration: '' };
  const [f, setF] = useState<any>(blank); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState('');
  const [repay, setRepay] = useState<any>(null); const [destAccounts, setDestAccounts] = useState<any[]>([]);
  const set = (k: string, v: any) => setF((p: any) => ({ ...p, [k]: v }));
  const self = typeof window !== 'undefined' ? Number(sessionStorage.getItem('aksh-company-id') || 0) : 0;
  const role = typeof window !== 'undefined' ? sessionStorage.getItem('aksh-role') || '' : '';
  const orgs = (companies || []).filter((c: any) => c.active && Number(c.id) !== self && (role === 'ADMIN' || (mode === 'TEST' ? c.can_test : c.can_live)));
  const loans: any[] = data.loansGiven || [];
  const accounts: any[] = data.accounts || [];
  useEffect(() => { let live = true; setDestAccounts([]); const id = Number(f.destination_company_id || 0); if (f.borrower_type !== 'INTERCOMPANY' || !id) return;
    fetch(`/api/intercompany-targets?mode=${mode}&company_id=${id}`, { cache: 'no-store' }).then((r) => r.json()).then((j) => { if (live) setDestAccounts(j.accounts || []); }).catch(() => {});
    return () => { live = false; }; }, [f.borrower_type, f.destination_company_id, mode]);
  const run = async (fn: () => Promise<any>, done: string) => { setBusy(true); setMsg(''); try { const j = await fn(); setMsg(j.message || done); invalidateClientCache(); await reload(); return true; } catch (e: any) { setMsg(e.message); return false; } finally { setBusy(false); } };
  const give = () => run(() => post({ action: 'create', ...f }, mode), 'Loan posted.').then((ok) => ok && setF(blank));
  const reverse = (l: any) => { const reason = prompt(`Reason for reversing loan ${l.loan_no}?`, ''); if (!reason) return; run(() => post({ action: 'reverse', id: l.id, reason, destination_company_id: l.destination_company_id || undefined }, mode), 'Loan reversed.'); };
  const saveRepay = () => run(() => post({ action: 'repay', ...repay }, mode), 'Repayment posted.').then((ok) => ok && setRepay(null));
  const out = loans.reduce((s, l) => s + Number(l.outstanding_principal || 0), 0);

  return <div className="space-y-4">
    <div className="card p-4 sm:p-6">
      <h2 className="text-lg font-black">Loan Given</h2>
      <p className="muted mt-1 text-sm">Lend money to a party or to another of your organizations. It is paid from your account now and tracked as outstanding until repaid. Vendor bills and the vendor ledger are not affected.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm font-semibold">Lend to<select aria-label="Lend to" value={f.borrower_type} onChange={(e) => setF({ ...blank, borrower_type: e.target.value, loan_date: f.loan_date })}><option value="PARTY">A party</option><option value="INTERCOMPANY">Another organization (inter-company)</option></select></label>
        {f.borrower_type === 'PARTY' && <div className="sm:col-span-2 lg:col-span-2">{PartyPicker
          ? <PartyPicker parties={(data.parties || []).filter((p: any) => p.active)} value={f.party_id} onChange={(id: number) => set('party_id', id)} />
          : <label className="text-sm font-semibold">Party<select aria-label="Borrower party" value={f.party_id} onChange={(e) => set('party_id', Number(e.target.value))}><option value="">Select party</option>{(data.parties || []).filter((p: any) => p.active).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
          <p className="muted mt-1 text-xs">Search by name, GST, PAN or phone. Your other organizations are under "Another organization".</p></div>}
        {f.borrower_type === 'INTERCOMPANY' && <>
          <label className="text-sm font-semibold">Organization<select aria-label="Borrower organization" value={f.destination_company_id} onChange={(e) => setF({ ...f, destination_company_id: Number(e.target.value) || '', destination_account_id: '' })}><option value="">Select organization</option>{orgs.map((c: any) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
          <label className="text-sm font-semibold">Received into (their account)<select aria-label="Destination account" value={f.destination_account_id} onChange={(e) => set('destination_account_id', Number(e.target.value))} disabled={!f.destination_company_id}><option value="">{f.destination_company_id ? (destAccounts.length ? 'Select account' : 'No active account there') : 'Choose organization first'}</option>{destAccounts.map((a: any) => <option key={a.id} value={a.id}>{a.account_name}{a.bank_name ? ` — ${a.bank_name}` : ''}</option>)}</select></label>
        </>}
        {tracking && <label className="text-sm font-semibold">Paid from (your account)<select aria-label="Paid from account" value={f.account_id} onChange={(e) => set('account_id', Number(e.target.value))}><option value="">Select bank / cash account</option>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.account_name} • Available {money(a.balance)}</option>)}</select></label>}
        {[['loan_date', 'Loan date', 'date'], ['principal_amount', 'Amount', 'number'], ['interest_rate', 'Interest % per year (optional)', 'number'], ['due_date', 'Due date (optional)', 'date'], ['loan_no', 'Loan no. (optional)', 'text'], ['reference_no', 'Reference / UTR', 'text']].map(([k, l, t]) =>
          <label key={k} className="text-sm font-semibold">{l}<input type={t} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></label>)}
        <label className="text-sm font-semibold sm:col-span-2 lg:col-span-2">Narration<input value={f.narration} onChange={(e) => set('narration', e.target.value)} /></label>
      </div>
      {msg && <p className="mt-3 text-sm" role="status">{msg}</p>}
      <div className="mt-4 flex justify-end"><button className="primary btn min-w-[200px]" disabled={busy} onClick={give}>Post loan given</button></div>
    </div>
    <div className="card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-black">Loans Given</h2><span className="badge">Outstanding {money(out)}</span></div>
      <div className="table-wrap mt-3"><table className="table"><thead><tr><th>LOAN NO.</th><th>DATE</th><th>BORROWER</th><th className="text-right">PRINCIPAL</th><th className="text-right">REPAID</th><th className="text-right">INTEREST</th><th className="text-right">OUTSTANDING</th><th>STATUS</th><th></th></tr></thead>
        <tbody>{loans.map((l) => <tr key={l.id}><td>{l.loan_no}</td><td>{l.loan_date}</td><td>{l.borrower_name}{l.borrower_type === 'INTERCOMPANY' ? ' (org)' : ''}</td><td className="text-right">{money(l.principal_amount)}</td><td className="text-right">{money(l.principal_repaid)}</td><td className="text-right">{money(l.interest_received)}</td><td className="text-right font-bold">{money(l.outstanding_principal)}</td><td><span className={`badge ${l.status === 'POSTED' ? (Number(l.outstanding_principal) > 0 ? '' : 'badge-success') : 'badge-muted'}`}>{l.status === 'POSTED' ? (Number(l.outstanding_principal) > 0 ? 'Outstanding' : 'Repaid') : 'Reversed'}</span></td>
          <td className="whitespace-nowrap">{l.status === 'POSTED' && <><button className="secondary btn text-xs" disabled={busy} onClick={() => setRepay({ loan_given_id: l.id, repayment_date: today(), principal_amount: String(l.outstanding_principal || ''), interest_amount: '', account_id: l.account_id, _no: l.loan_no })}>Receive</button> {Number(l.principal_repaid) === 0 && <button className="secondary btn text-xs" disabled={busy} onClick={() => reverse(l)}>Reverse</button>}</>}</td></tr>)}
          {!loans.length && <tr><td colSpan={9} className="py-8 text-center text-slate-500">No loans given yet. Loans you post appear here with their outstanding balance.</td></tr>}</tbody></table></div>
      {repay && <div className="mt-4 rounded-xl border p-3"><h3 className="font-bold">Receive repayment — {repay._no}</h3><div className="mt-2 grid gap-2 sm:grid-cols-2">
        {[['repayment_date', 'Date', 'date'], ['principal_amount', 'Principal received', 'number'], ['interest_amount', 'Interest received', 'number'], ['reference_no', 'Reference / UTR', 'text']].map(([k, l, t]) =>
          <label key={k} className="text-sm font-semibold">{l}<input type={t} value={repay[k] ?? ''} onChange={(e) => setRepay({ ...repay, [k]: e.target.value })} /></label>)}
        {tracking && <label className="text-sm font-semibold sm:col-span-2">Received into<select aria-label="Received into account" value={repay.account_id} onChange={(e) => setRepay({ ...repay, account_id: Number(e.target.value) })}>{accounts.map((a: any) => <option key={a.id} value={a.id}>{a.account_name}</option>)}</select></label>}</div>
        <div className="mt-3 flex gap-2"><button className="primary btn text-xs" disabled={busy} onClick={saveRepay}>Post repayment</button><button className="secondary btn text-xs" onClick={() => setRepay(null)}>Cancel</button></div></div>}
    </div>
  </div>;
}
