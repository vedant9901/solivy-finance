'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { money } from '../../lib/utils';

/**
 * v2.14.0 — the finance dashboard, simplified.
 *
 * One request (`/api/dashboard-summary`, aggregated on the server). Four rows, read top to bottom:
 *   1. Performance  — Turnover, Gross margin, EBITDA, Net profit (with margins)
 *   2. Position     — Available funds, Receivables (overdue), Vendor payables, Borrowings vs lent
 *   3. Charts       — Turnover & EBITDA by month · Cash in vs cash out · Receivables ageing
 *   4. Attention    — what is due or late, and the largest debtors
 * Every card states its definition on hover; nothing on screen is an estimate.
 */
type Summary = any;
const PERIODS: Array<[string, string]> = [['month', 'This month'], ['fy', 'This FY'], ['12m', '12 months'], ['lastfy', 'Last FY']];
const short = (v: number) => {
  const a = Math.abs(v), s = v < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)} L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k`;
  return `${s}₹${Math.round(a)}`;
};
const pctTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleString('en-IN', { month: 'short' });

function Kpi({ label, value, sub, tone, hint, onClick }: { label: string; value: string; sub?: React.ReactNode; tone?: 'good' | 'bad' | 'warn'; hint: string; onClick?: () => void }) {
  const Tag: any = onClick ? 'button' : 'div';
  return <Tag className={`fd-kpi${onClick ? ' fd-click' : ''}`} title={hint} onClick={onClick} type={onClick ? 'button' : undefined}>
    <span className="fd-kpi-label">{label}<span className="fd-info" aria-hidden="true">ⓘ</span></span>
    <strong className={`fd-kpi-value${tone ? ` fd-${tone}` : ''}`}>{value}</strong>
    {sub && <span className="fd-kpi-sub">{sub}</span>}
    <span className="sr-only">{hint}</span>
  </Tag>;
}

/** Grouped bars, one shared rupee axis, hover tooltip, legend, and a table toggle for exact values. */
function MonthBars({ rows, a, b, title, sub }: { rows: any[]; a: [string, string]; b: [string, string]; title: string; sub: string }) {
  const [hover, setHover] = useState<number | null>(null); const [table, setTable] = useState(false);
  const W = 640, H = 220, L = 52, R = 8, T = 10, B = 26;
  const vals = rows.flatMap((r) => [Number(r[a[0]] || 0), Number(r[b[0]] || 0)]);
  const max = Math.max(1, ...vals), min = Math.min(0, ...vals);
  const y = (v: number) => T + (H - T - B) * (1 - (v - min) / (max - min || 1));
  const step = (W - L - R) / Math.max(1, rows.length), bw = Math.max(3, Math.min(14, step / 2 - 4));
  const ticks = [min, (min + max) / 2, max].filter((v, i, s) => s.indexOf(v) === i);
  const empty = vals.every((v) => v === 0);
  return <section className="fd-card fd-chart" aria-label={title}>
    <header className="fd-card-head"><div><h3>{title}</h3><p>{sub}</p></div>
      <div className="fd-legend" aria-hidden={table}>
        <span><i style={{ background: 'var(--fd-s1)' }} />{a[1]}</span><span><i style={{ background: 'var(--fd-s2)' }} />{b[1]}</span>
        <button type="button" className="fd-link" onClick={() => setTable((t) => !t)}>{table ? 'Chart' : 'Table'}</button>
      </div></header>
    {empty ? <p className="fd-empty">No postings in this period.</p> : table ?
      <div className="fd-table-wrap"><table className="fd-table"><thead><tr><th>Month</th><th>{a[1]}</th><th>{b[1]}</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.month}><td>{monthLabel(r.month)} {r.month.slice(0, 4)}</td><td>{money(r[a[0]])}</td><td>{money(r[b[0]])}</td></tr>)}</tbody></table></div> :
      <div className="fd-svg-wrap"><svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${title}: ${a[1]} and ${b[1]} by month`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="fd-grid" /><text x={L - 6} y={y(t) + 4} className="fd-axis" textAnchor="end">{short(t)}</text></g>)}
        {min < 0 && <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="fd-zero" />}
        {rows.map((r, i) => {
          const cx = L + step * i + step / 2, va = Number(r[a[0]] || 0), vb = Number(r[b[0]] || 0);
          const bar = (v: number, x: number, fill: string) => { const top = Math.min(y(v), y(0)), h = Math.max(v === 0 ? 0 : 1, Math.abs(y(v) - y(0))); return <rect x={x} y={top} width={bw} height={h} rx={Math.min(3, bw / 2)} fill={fill} />; };
          return <g key={r.month} onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${monthLabel(r.month)}: ${a[1]} ${money(va)}, ${b[1]} ${money(vb)}`}>
            <rect x={cx - step / 2} y={T} width={step} height={H - T - B} className={hover === i ? 'fd-hit on' : 'fd-hit'} />
            {bar(va, cx - bw - 1, 'var(--fd-s1)')}{bar(vb, cx + 1, 'var(--fd-s2)')}
            <text x={cx} y={H - 8} className="fd-axis" textAnchor="middle">{monthLabel(r.month)}</text>
          </g>;
        })}
      </svg>
        {hover !== null && rows[hover] && <div className="fd-tip" style={{ left: `${Math.min(78, Math.max(4, ((L + step * hover + step / 2) / W) * 100 - 10))}%` }}>
          <b>{monthLabel(rows[hover].month)} {rows[hover].month.slice(0, 4)}</b>
          <span><i style={{ background: 'var(--fd-s1)' }} />{a[1]} {money(rows[hover][a[0]])}</span>
          <span><i style={{ background: 'var(--fd-s2)' }} />{b[1]} {money(rows[hover][b[0]])}</span>
        </div>}
      </div>}
  </section>;
}

function Ageing({ rows, total }: { rows: any[]; total: number }) {
  const max = Math.max(1, ...rows.map((r) => Number(r.amount)));
  return <section className="fd-card" aria-label="Receivables ageing">
    <header className="fd-card-head"><div><h3>Receivables ageing</h3><p>Outstanding by days past due · {money(total)}</p></div></header>
    {total <= 0 ? <p className="fd-empty">Nothing outstanding.</p> : <ul className="fd-bars">{rows.map((r, i) => <li key={r.bucket}>
      <span className="fd-bar-label">{r.bucket}</span>
      <span className="fd-bar-track"><span className={`fd-bar-fill${i >= 3 ? ' late' : ''}`} style={{ width: `${(Number(r.amount) / max) * 100}%` }} /></span>
      <span className="fd-bar-value">{money(r.amount)}</span></li>)}</ul>}
  </section>;
}

export default function FinanceDashboard({ api, mode, companyId, onOpenTab, userName }: { api: (p: string, o?: any) => Promise<any>; mode: string; companyId: number; onOpenTab: (k: string) => void; userName?: string }) {
  const [period, setPeriod] = useState(() => { try { return localStorage.getItem('solivy-dash-period') || 'fy'; } catch { return 'fy'; } });
  const [s, setS] = useState<Summary | null>(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(true); const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true; setLoading(true); setErr('');
    api(`/dashboard-summary?period=${period}&mode=${mode}`).then((j) => { if (live) setS(j); }).catch((e) => { if (live) setErr(e.message || 'Could not load the dashboard.'); }).finally(() => { if (live) setLoading(false); });
    try { localStorage.setItem('solivy-dash-period', period); } catch { /* private window */ }
    return () => { live = false; };
    // `api` is recreated on every render of the page, so it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, mode, companyId, tick]);
  const p = s?.pnl, pos = s?.position;
  const attention = useMemo(() => {
    if (!pos) return [];
    const out: Array<{ text: string; tab: string; tone: 'bad' | 'warn' }> = [];
    if (pos.overdue > 0) out.push({ text: `${money(pos.overdue)} of receivables is overdue`, tab: 'receivables', tone: 'bad' });
    if (pos.payables_due_7d > 0) out.push({ text: `${pos.payables_due_7d_count} vendor bill${pos.payables_due_7d_count === 1 ? '' : 's'} overdue or due within 7 days · ${money(pos.payables_due_7d)}`, tab: 'payments', tone: 'warn' });
    if (pos.interest_due_7d > 0) out.push({ text: `Interest of ${money(pos.interest_due_7d)} on borrowings overdue or due within 7 days`, tab: 'funding', tone: 'warn' });
    if (pos.free_cash !== null && pos.free_cash < 0) out.push({ text: `Vendor dues exceed bank & cash by ${money(-pos.free_cash)}`, tab: 'accounts', tone: 'bad' });
    if (p?.sales_without_cost > 0) out.push({ text: `${p.sales_without_cost} sales invoice${p.sales_without_cost === 1 ? ' has' : 's have'} no cost recorded (${money(p.sales_without_cost_value)}) — left out of margin`, tab: 'receivables', tone: 'warn' });
    return out;
  }, [pos, p]);

  return <div className="fd-root">
    <div className="fd-top">
      <div><h2>Finance overview{userName ? <span className="fd-hello"> · {userName}</span> : null}</h2><p className="fd-sub">{s?.period?.label || '…'}{s?.as_of ? ` · as of ${s.as_of}` : ''}</p></div>
      <div className="fd-controls">
        <div className="fd-seg" role="tablist" aria-label="Period">{PERIODS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={period === k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}</div>
        <button type="button" className="fd-refresh" aria-label="Refresh" title="Refresh" onClick={() => setTick((t) => t + 1)} disabled={loading}>↻</button>
      </div>
    </div>
    {err && <p className="fd-error" role="alert">{err}</p>}
    {!s && loading && <div className="fd-skeleton" aria-busy="true">Loading…</div>}
    {s && <>
      {p && <section className="fd-row" aria-label="Performance">
        <Kpi label="Turnover" value={short(p.turnover)} sub={<>{money(p.turnover)}{p.turnover_sales > 0 ? ` · sales ${short(p.turnover_sales)}` : ''}</>} hint="Bills raised on purchases financed (receivable amount) plus sales invoices (taxable value, excluding GST), dated in this period." />
        <Kpi label="Gross margin" value={short(p.gross_margin)} sub={`${pctTxt(p.gross_margin_pct)} of turnover`} tone={p.gross_margin < 0 ? 'bad' : undefined} hint="Turnover minus the purchase cost of those bills and the recorded cost of those sales." />
        <Kpi label="EBITDA" value={short(p.ebitda)} sub={`${pctTxt(p.ebitda_pct)} margin · expenses ${short(p.opex)}`} tone={p.ebitda < 0 ? 'bad' : 'good'} hint="Gross margin minus operating expenses (Money Out → Other payments). No depreciation or tax is recorded in SOLIVY, so this equals operating profit before interest." />
        <Kpi label="Net profit (pre-tax)" value={short(p.net_profit)} sub={`${pctTxt(p.net_margin_pct)} · interest paid ${short(p.interest_paid)}`} tone={p.net_profit < 0 ? 'bad' : 'good'} hint="EBITDA plus interest received on loans given, minus interest paid on borrowings. Before income tax." />
      </section>}
      <section className="fd-row" aria-label="Position today">
        <Kpi label="Available funds" value={pos.cash === null ? 'Not tracked' : short(pos.cash)} sub={pos.cash === null ? 'Bank tracking is off in Company Settings' : <>after vendor dues <b className={pos.free_cash < 0 ? 'fd-bad' : ''}>{short(pos.free_cash)}</b></>} hint="Balance of all active bank and cash accounts today. 'After vendor dues' subtracts unpaid purchase bills." onClick={() => onOpenTab('accounts')} />
        <Kpi label="Receivables" value={short(pos.receivables)} sub={<><b className={pos.overdue > 0 ? 'fd-bad' : ''}>{short(pos.overdue)} overdue</b>{pos.dso_days !== null ? ` · ${pos.dso_days} days of turnover` : ''}</>} hint="Money still to be collected on financing bills and sales invoices (after TDS). Overdue = past the due date. Days of turnover = outstanding ÷ average daily turnover in the period." onClick={() => onOpenTab('receivables')} />
        <Kpi label="Vendor payables" value={short(pos.payables)} sub={pos.payables_due_7d > 0 ? <b className="fd-warn">{short(pos.payables_due_7d)} due by next week</b> : 'nothing due this week'} hint="Unpaid balance of posted purchase bills." onClick={() => onOpenTab('payments')} />
        <Kpi label="Borrowed · Lent" value={`${short(pos.borrowings)} · ${short(pos.loans_given)}`} sub={pos.next_interest ? (pos.next_interest.date < s.as_of ? <b className="fd-bad">interest {money(pos.next_interest.amount)} overdue since {pos.next_interest.date}</b> : `next interest ${money(pos.next_interest.amount)} on ${pos.next_interest.date}`) : 'no interest scheduled'} hint="Borrowed = principal outstanding on active funding loans. Lent = principal outstanding on loans given." onClick={() => onOpenTab('funding')} />
      </section>
      <div className="fd-grid2">
        {p && <MonthBars rows={s.monthly} a={['turnover', 'Turnover']} b={['ebitda', 'EBITDA']} title="Turnover & EBITDA" sub="By month, billed basis" />}
        {pos.cash !== null && <MonthBars rows={s.monthly} a={['cash_in', 'Cash in']} b={['cash_out', 'Cash out']} title="Cash flow" sub="Bank & cash postings by month (own-account transfers excluded)" />}
        <Ageing rows={s.ageing} total={pos.receivables} />
        <section className="fd-card" aria-label="Needs attention">
          <header className="fd-card-head"><div><h3>Needs attention</h3><p>Due, late or incomplete</p></div></header>
          {attention.length ? <ul className="fd-alerts">{attention.map((a) => <li key={a.text}><button type="button" className={`fd-alert ${a.tone}`} onClick={() => onOpenTab(a.tab)}><span aria-hidden="true">{a.tone === 'bad' ? '!' : '•'}</span>{a.text}<span className="fd-go" aria-hidden="true">›</span></button></li>)}</ul> : <p className="fd-empty fd-good">All clear — nothing overdue or due this week.</p>}
          {s.top_debtors?.length > 0 && <><h4 className="fd-h4">Largest debtors</h4><table className="fd-table"><tbody>{s.top_debtors.map((t: any) => <tr key={t.name}><td>{t.name}</td><td>{money(t.outstanding)}</td><td className={t.overdue > 0 ? 'fd-bad' : 'fd-muted'}>{t.overdue > 0 ? `${short(t.overdue)} late` : 'on time'}</td></tr>)}</tbody></table></>}
        </section>
      </div>
    </>}
  </div>;
}
