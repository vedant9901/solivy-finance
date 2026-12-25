'use client';
import React, { useMemo, useState } from 'react';
import { FiFileText, FiSearch, FiUsers } from 'react-icons/fi';
import { money } from '../../lib/utils';

/**
 * v2.14.2 — the purchases you can bill, searchable and paged. A table on wide screens, cards on
 * phones. Reversed purchases are not offered (a reversed entry must not generate documents).
 */
const PAGE = 20;
export default function CommercialBillsList({ purchases, onBill, thirdPartyCount }: { purchases: any[]; onBill: (p: any, type: 'purchase' | 'third-party') => void; thirdPartyCount: number }) {
  const [q, setQ] = useState(''); const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    return (purchases || []).filter((p) => String(p.status || 'POSTED').toUpperCase() !== 'REVERSED')
      .filter((p) => (!from || String(p.purchase_date) >= from) && (!to || String(p.purchase_date) <= to))
      .filter((p) => !t || [p.invoice_no, p.sample_no, p.party_name, p.receivable_party_name, p.truck_number, p.goods_description].some((v) => String(v || '').toLowerCase().includes(t)))
      .sort((a, b) => String(b.purchase_date).localeCompare(String(a.purchase_date)) || Number(b.id) - Number(a.id));
  }, [purchases, q, from, to]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)); const cur = Math.min(page, pages - 1);
  const shown = rows.slice(cur * PAGE, cur * PAGE + PAGE);
  const Actions = ({ p, full }: { p: any; full?: boolean }) => <div className={`cb-actions${full ? ' full' : ''}`}>
    <button type="button" className="primary btn text-xs" onClick={() => onBill(p, 'purchase')} aria-label={`Commercial bill for ${p.invoice_no || p.sample_no}`}><FiFileText aria-hidden="true" /> Commercial</button>
    <button type="button" className="secondary btn text-xs" onClick={() => onBill(p, 'third-party')} disabled={!thirdPartyCount} title={thirdPartyCount ? '' : 'Add a third party first'} aria-label={`Third-party bill for ${p.invoice_no || p.sample_no}`}><FiUsers aria-hidden="true" /> 3rd party</button>
  </div>;
  return <div className="cb">
    <div className="cb-filters">
      <label className="cb-search"><FiSearch aria-hidden="true" /><input aria-label="Search purchases to bill" placeholder="Search bill no, sample, party, truck, goods…" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} /></label>
      <label className="cb-date"><span>From</span><input type="date" aria-label="From date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(0); }} /></label>
      <label className="cb-date"><span>To</span><input type="date" aria-label="To date" value={to} onChange={(e) => { setTo(e.target.value); setPage(0); }} /></label>
    </div>
    <p className="cb-count">{rows.length} purchase{rows.length === 1 ? '' : 's'}{rows.length > PAGE ? ` · page ${cur + 1} of ${pages}` : ''}</p>
    {!rows.length ? <p className="cb-empty">No purchases match.</p> : <>
      <div className="cb-table-wrap"><table className="cb-table">
        <thead><tr><th>Bill / Sample</th><th>Date</th><th>Vendor</th><th>Bill to (receivable)</th><th>Truck</th><th className="r">Weight</th><th className="r">Rate</th><th className="r">Amount</th><th className="r">Bills</th></tr></thead>
        <tbody>{shown.map((p) => <tr key={p.id}>
          <td><b>{p.invoice_no || p.sample_no}</b>{p.invoice_no && p.sample_no && p.invoice_no !== p.sample_no && <small>{p.sample_no}</small>}</td>
          <td className="nw">{p.purchase_date}</td><td className="ell" title={p.party_name}>{p.party_name}</td>
          <td className="ell" title={p.receivable_party_name || ''}>{p.receivable_party_name || <span className="cb-muted">—</span>}</td>
          <td className="nw">{p.truck_number || '—'}</td><td className="r nw">{Number(p.net_weight || 0).toLocaleString('en-IN')} kg</td>
          <td className="r nw">{money(p.rate)}</td><td className="r nw"><b>{money(p.net_payable)}</b></td><td className="r"><Actions p={p} /></td>
        </tr>)}</tbody></table></div>
      <ul className="cb-cards">{shown.map((p) => <li key={p.id} className="cb-card">
        <div className="cb-card-top"><div><b>{p.invoice_no || p.sample_no}</b><small>{p.purchase_date}{p.truck_number ? ` · ${p.truck_number}` : ''}</small></div><b className="nw">{money(p.net_payable)}</b></div>
        <dl><div><dt>Vendor</dt><dd>{p.party_name}</dd></div><div><dt>Bill to</dt><dd>{p.receivable_party_name || '—'}</dd></div><div><dt>Weight · Rate</dt><dd>{Number(p.net_weight || 0).toLocaleString('en-IN')} kg · {money(p.rate)}</dd></div></dl>
        <Actions p={p} full />
      </li>)}</ul>
      {pages > 1 && <div className="cb-pager"><button type="button" className="secondary btn text-xs" disabled={cur === 0} onClick={() => setPage(cur - 1)}>‹ Previous</button><span>{cur + 1} / {pages}</span><button type="button" className="secondary btn text-xs" disabled={cur >= pages - 1} onClick={() => setPage(cur + 1)}>Next ›</button></div>}
    </>}
  </div>;
}
