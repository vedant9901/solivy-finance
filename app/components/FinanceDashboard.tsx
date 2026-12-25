'use client';
import React, { useEffect, useMemo, useState } from 'react';
import { FiArrowDownLeft, FiArrowUpRight, FiRefreshCw, FiTrendingUp, FiTrendingDown, FiTarget, FiPercent, FiBarChart2, FiInfo, FiX } from 'react-icons/fi';
import { Counter } from './ui';
import { money } from '../../lib/utils';

/**
 * v2.14.1 — financing dashboard (v2.14.2: drill-down lists, turnover formula popover).
 *
 * One request to `/api/dashboard-summary` (aggregated on the server). Figures count up, bars grow
 * in, and every card states its definition on hover. Layout, top to bottom:
 *   1. Available funds · Performance tiles (EBITDA, Turnover, Gross margin, Net profit) · Earnings target
 *   2. Chart: Turnover & EBITDA, or Cash in vs out — by month, with a table view
 *   3. Funding & interest · Top parties · Receivables ageing · Needs attention
 * The earnings target is derived from the trend of the posted figures; it is not a budget.
 */
type S = any;
const PERIODS: Array<[string, string]> = [['month', 'This month'], ['fy', 'This FY'], ['12m', '12 months'], ['lastfy', 'Last FY']];
const short = (v: number) => {
  const n = Number(v) || 0, a = Math.abs(n), s = n < 0 ? '−' : '';
  if (a >= 1e7) return `${s}₹${(a / 1e7).toFixed(a >= 1e8 ? 0 : 1)} Cr`;
  if (a >= 1e5) return `${s}₹${(a / 1e5).toFixed(a >= 1e6 ? 0 : 1)} L`;
  if (a >= 1e3) return `${s}₹${(a / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k`;
  return `${s}₹${Math.round(a)}`;
};
const pctTxt = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
const mLabel = (m: string, long = false) => new Date(`${m}-01T00:00:00`).toLocaleString('en-IN', long ? { month: 'long', year: 'numeric' } : { month: 'short' });
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; };
const niceMax = (v: number) => { if (v <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(v))); for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p; return 10 * p; };
const Num = ({ v, compact = false }: { v: number | null | undefined; compact?: boolean }) => <Counter value={Number(v) || 0} format={compact ? short : money} duration={900} />;

/** A progress bar that grows from zero when it appears and moves when the value changes. */
function Progress({ pct, label, tone }: { pct: number; label: string; tone?: 'good' | 'warn' }) {
  const [w, setW] = useState(0);
  useEffect(() => { const t = requestAnimationFrame(() => setW(Math.max(0, Math.min(100, pct)))); return () => cancelAnimationFrame(t); }, [pct]);
  return <div className="sd-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)} aria-label={label}><i className={tone ? `sd-${tone}` : ''} style={{ width: `${w}%` }} /></div>;
}

function TargetBlock({ title, t, unitLeft, perLabel, basisNote }: { title: string; t: any; unitLeft: string; perLabel: string; basisNote: string }) {
  if (!t || t.target === null) return <div className="sd-target"><div className="sd-target-head"><span>{title}</span></div><p className="sd-muted-note">Not enough history yet — a target appears after the first full month of earnings.</p></div>;
  const pct = t.target > 0 ? (t.earned / t.target) * 100 : 100;
  const met = t.earned >= t.target;
  const onPace = t.projected >= t.target;
  return <div className="sd-target">
    <div className="sd-target-head"><span>{title}</span><span className={`sd-chip ${met ? 'sd-chip-good' : onPace ? 'sd-chip-good' : 'sd-chip-warn'}`}>{met ? 'Target met' : onPace ? 'On pace' : 'Behind pace'}</span></div>
    <div className="sd-target-figs"><b><Num v={t.earned} /></b><span>earned of <Num v={t.target} /></span></div>
    <Progress pct={pct} label={`${title}: ${Math.round(pct)}% of target`} tone={met || onPace ? 'good' : 'warn'} />
    <dl className="sd-dl sd-dl-tight">
      <div><dt>Still needed</dt><dd className={met ? 'sd-pos' : ''}>{met ? 'Nothing — ahead by ' + money(t.earned - t.target) : money(t.needed)}</dd></div>
      {!met && <div><dt>{perLabel}</dt><dd>{money(t[unitLeft])}</dd></div>}
      <div><dt>At the current pace</dt><dd className={onPace ? 'sd-pos' : 'sd-neg'}>{money(t.projected)}</dd></div>
    </dl>
    <p className="sd-fineprint">{basisNote}</p>
  </div>;
}

function Chart({ s }: { s: S }) {
  const [metric, setMetric] = useState<'earn' | 'cash'>('earn');
  const [sel, setSel] = useState<string>(''); const [table, setTable] = useState(false);
  const rows: any[] = s.monthly || [];
  const keys = metric === 'earn' ? [['turnover', 'Turnover'], ['ebitda', 'EBITDA']] : [['cash_in', 'Cash in'], ['cash_out', 'Cash out']];
  const peak = niceMax(Math.max(0, ...rows.flatMap((r) => keys.map(([k]) => Number(r[k]) || 0))));
  const ticks = [peak, peak * 0.75, peak * 0.5, peak * 0.25, 0];
  const active = rows.find((r) => r.month === sel) || [...rows].reverse().find((r) => keys.some(([k]) => Number(r[k]) !== 0));
  const empty = rows.every((r) => keys.every(([k]) => !Number(r[k])));
  const canCash = s.position?.cash !== null;
  return <section className="sd-card sd-chart" aria-label="Monthly chart">
    <div className="sd-card-head">
      <div><h3 className="sd-h3">{metric === 'earn' ? 'Turnover & EBITDA' : 'Cash flow'}</h3><p className="sd-sub">{metric === 'earn' ? 'By month, billed basis' : 'Bank & cash by month · own-account transfers excluded'}</p></div>
      <div className="sd-tools">
        <div className="sd-seg" role="group" aria-label="Chart">
          <button type="button" aria-pressed={metric === 'earn'} className={metric === 'earn' ? 'on' : ''} onClick={() => setMetric('earn')}>Earnings</button>
          {canCash && <button type="button" aria-pressed={metric === 'cash'} className={metric === 'cash' ? 'on' : ''} onClick={() => setMetric('cash')}>Cash flow</button>}
        </div>
        <button type="button" className="sd-link" onClick={() => setTable((x) => !x)}>{table ? 'Chart' : 'Table'}</button>
      </div>
    </div>
    <div className="sd-legend"><span><i className="s1" />{keys[0][1]}</span><span><i className="s2" />{keys[1][1]}</span></div>
    {table ? <div className="sd-table-wrap"><table className="sd-table"><thead><tr><th>Month</th><th>{keys[0][1]}</th><th>{keys[1][1]}</th></tr></thead>
      <tbody>{rows.map((r) => <tr key={r.month}><td>{mLabel(r.month, true)}</td><td>{money(r[keys[0][0]])}</td><td className={Number(r[keys[1][0]]) < 0 ? 'sd-neg' : ''}>{money(r[keys[1][0]])}</td></tr>)}</tbody></table></div> :
      <div className="sd-plot">
        <div className="sd-yaxis" aria-hidden="true">{ticks.map((t, i) => <span key={i}>{t === 0 ? '0' : short(t)}</span>)}</div>
        <div className="sd-plot-area">
          <div className="sd-gridlines" aria-hidden="true">{ticks.map((_, i) => <span key={i} />)}</div>
          <div className="sd-bars" key={`${metric}-${s.period?.key}`}>
            {rows.map((r, i) => <button type="button" key={r.month} className={`sd-col ${active?.month === r.month ? 'on' : ''}`} onClick={() => setSel(r.month)} aria-label={`${mLabel(r.month, true)}: ${keys[0][1]} ${money(r[keys[0][0]])}, ${keys[1][1]} ${money(r[keys[1][0]])}`} title={`${mLabel(r.month, true)}\n${keys[0][1]} ${money(r[keys[0][0]])}\n${keys[1][1]} ${money(r[keys[1][0]])}`}>
              <span className="sd-col-bars">{keys.map(([k], j) => { const v = Number(r[k]) || 0; return <span key={k} className={`sd-bar s${j + 1}${v < 0 ? ' neg' : ''}`} style={{ height: `${v !== 0 ? Math.max(2, (Math.abs(v) / peak) * 100) : 0}%`, ['--i' as any]: i }} />; })}</span>
              <span className="sd-col-label">{mLabel(r.month)}</span>
            </button>)}
          </div>
          {empty && <div className="sd-plot-empty">Nothing posted in these months.</div>}
        </div>
      </div>}
    {active && !table && <div className="sd-month">
      <div><span className="sd-label">{mLabel(active.month, true)}</span><small>selected month</small></div>
      <div><span className="sd-label">{keys[0][1]}</span><b>{money(active[keys[0][0]])}</b></div>
      <div><span className="sd-label">{keys[1][1]}</span><b className={Number(active[keys[1][0]]) < 0 ? 'sd-neg' : ''}>{money(active[keys[1][0]])}</b></div>
      <div><span className="sd-label">{metric === 'earn' ? 'Margin' : 'Net'}</span><b>{metric === 'earn' ? pctTxt(active.turnover ? (active.ebitda / active.turnover) * 100 : null) : money(active.cash_in - active.cash_out)}</b></div>
    </div>}
    {metric === 'earn' && <p className="sd-fineprint">A negative EBITDA month is drawn red. Turnover includes sales excluding GST.</p>}
  </section>;
}

type Drill = { detail: string; bucket?: number; title: string; tab: string };
/** v2.14.2 — the rows behind a card ("which bills are overdue?"), from /api/dashboard-summary?detail=… */
function DrillDialog({ api, mode, drill, onClose, onOpenTab }: { api: (p: string, o?: any) => Promise<any>; mode: string; drill: Drill; onClose: () => void; onOpenTab: (k: string) => void }) {
  const [j, setJ] = useState<any>(null); const [err, setErr] = useState(''); const [q, setQ] = useState('');
  useEffect(() => {
    let live = true;
    api(`/dashboard-summary?mode=${mode}&detail=${drill.detail}${drill.bucket !== undefined ? `&bucket=${drill.bucket}` : ''}`).then((x) => { if (live) setJ(x); }).catch((e) => { if (live) setErr(e.message || 'Could not load the list.'); });
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k); return () => { live = false; window.removeEventListener('keydown', k); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drill.detail, drill.bucket, mode]);
  const rows: any[] = (j?.rows || []).filter((r: any) => !q || `${r.ref} ${r.party}`.toLowerCase().includes(q.toLowerCase()));
  const lateTxt = (n: number) => n > 0 ? `${n} day${n === 1 ? '' : 's'} late` : n === 0 ? 'Due today' : `Due in ${-n} day${n === -1 ? '' : 's'}`;
  return <div className="sd-drill-back" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="sd-drill" role="dialog" aria-modal="true" aria-label={drill.title}>
      <div className="sd-drill-head"><div><h3 className="sd-h3">{drill.title}</h3><p className="sd-sub">{j ? `${j.count} item${j.count === 1 ? '' : 's'} · ${money(j.total)} · as of ${j.as_of}` : err ? '' : 'Loading…'}</p></div>
        <button type="button" className="sd-icon-btn" aria-label="Close" onClick={onClose}><FiX aria-hidden="true" /></button></div>
      {err ? <p className="sd-muted-note">{err}</p> : <>
        {(j?.rows || []).length > 8 && <input className="input sd-drill-search" placeholder="Search bill no. or party" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the list" />}
        <div className="sd-drill-body">{j && !rows.length ? <p className="sd-muted-note">Nothing to show.</p> : <table className="sd-drill-table"><thead><tr><th>Bill / ref</th><th>Party</th><th>Date</th><th>Due</th><th className="num">Outstanding</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={`${r.kind}-${r.id}`}><td data-l="Bill"><b>{r.ref || '—'}</b><small>{r.kind}</small></td><td data-l="Party">{r.party}</td><td data-l="Date">{r.date}</td>
            <td data-l="Due">{r.due}<small className={r.days_late > 0 ? 'sd-neg' : ''}>{lateTxt(Number(r.days_late))}</small></td><td data-l="Outstanding" className="num"><b>{money(r.outstanding)}</b>{Number(r.amount) !== Number(r.outstanding) && <small>of {money(r.amount)}</small>}</td></tr>)}</tbody></table>}
          {j && j.count > (j.rows || []).length && <p className="sd-muted-note">Showing the first {(j.rows || []).length}.</p>}</div>
        <div className="sd-drill-foot"><button type="button" className="sd-btn-dark" onClick={() => { onClose(); onOpenTab(drill.tab); }}>Open {drill.tab === 'payments' ? 'payments' : drill.tab === 'funding' ? 'funding' : 'receivables'} →</button></div></>}
    </div></div>;
}

export default function FinanceDashboard({ api, mode, companyId, onOpenTab }: { api: (p: string, o?: any) => Promise<any>; mode: string; companyId: number; onOpenTab: (k: string) => void }) {
  const [period, setPeriod] = useState(() => { try { return localStorage.getItem('solivy-dash-period') || 'fy'; } catch { return 'fy'; } });
  const [s, setS] = useState<S | null>(null); const [err, setErr] = useState(''); const [loading, setLoading] = useState(true); const [tick, setTick] = useState(0);
  const [who, setWho] = useState<'customers' | 'vendors'>('customers');
  const [drill, setDrill] = useState<Drill | null>(null);
  useEffect(() => {
    let live = true; setLoading(true); setErr('');
    api(`/dashboard-summary?period=${period}&mode=${mode}`).then((j) => { if (live) setS(j); }).catch((e) => { if (live) setErr(e.message || 'Could not load the dashboard.'); }).finally(() => { if (live) setLoading(false); });
    try { localStorage.setItem('solivy-dash-period', period); } catch { /* private window */ }
    return () => { live = false; };
    // `api` is recreated on every render of the page, so it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period, mode, companyId, tick]);
  const p = s?.pnl, pos = s?.position, tg = s?.targets;
  const attention = useMemo(() => {
    if (!pos) return [];
    const out: Array<{ text: string; tab: string; tone: 'bad' | 'warn'; drill?: Drill }> = [];
    if (pos.overdue > 0) out.push({ text: `${money(pos.overdue)} of receivables is overdue`, tab: 'receivables', tone: 'bad', drill: { detail: 'overdue', title: 'Overdue receivables', tab: 'receivables' } });
    if (pos.payables_due_7d > 0) out.push({ text: `${pos.payables_due_7d_count} vendor bill${pos.payables_due_7d_count === 1 ? '' : 's'} overdue or due within 7 days · ${money(pos.payables_due_7d)}`, tab: 'payments', tone: 'warn', drill: { detail: 'payables_due', title: 'Vendor bills due within 7 days', tab: 'payments' } });
    if (pos.interest_due_7d > 0) out.push({ text: `Interest of ${money(pos.interest_due_7d)} on borrowings overdue or due within 7 days`, tab: 'funding', tone: 'warn', drill: { detail: 'interest', title: 'Interest due on borrowings', tab: 'funding' } });
    if (pos.free_cash !== null && pos.free_cash < 0) out.push({ text: `Vendor dues exceed bank & cash by ${money(-pos.free_cash)}`, tab: 'accounts', tone: 'bad' });
    if (p?.sales_without_cost > 0) out.push({ text: `${p.sales_without_cost} sales invoice${p.sales_without_cost === 1 ? ' has' : 's have'} no cost recorded (${money(p.sales_without_cost_value)}) — left out of margin`, tab: 'receivables', tone: 'warn' });
    return out;
  }, [pos, p]);
  const parties: any[] = (who === 'customers' ? s?.top_customers : s?.top_vendors) || [];
  const partyMax = Math.max(1, ...parties.map((x) => Number(x.value)));
  const ageMax = Math.max(1, ...((s?.ageing || []) as any[]).map((a) => Number(a.amount)));
  const basis = tg?.basis === 'last-fy' ? `Year target: last FY's earnings (${money(tg.year.last_fy)})${tg.growth_pct !== null ? ` ${tg.growth_pct >= 0 ? '+' : ''}${tg.growth_pct}% trend growth` : ''}.` : `Based on your ${tg?.pace_basis === '12m' ? 'last 12 months' : 'last 3 months'}' average earnings (${money(tg?.pace)}/month)${tg?.growth_pct !== null && tg?.growth_pct !== undefined ? `, ${tg.growth_pct >= 0 ? '+' : ''}${tg.growth_pct}% trend` : ''}.`;

  return <div className="sd">
    <div className="sd-top">
      <div><h2 className="sd-greet">{greeting()}</h2><p className="sd-lede">{s?.period?.label || 'Loading…'}{s?.as_of ? ` · as of ${s.as_of}` : ''}</p></div>
      <div className="sd-top-right">
        <nav className="sd-pills" aria-label="Period">{PERIODS.map(([k, l]) => <button key={k} type="button" aria-pressed={period === k} className={period === k ? 'on' : ''} onClick={() => setPeriod(k)}>{l}</button>)}</nav>
        <button type="button" className="sd-icon-btn" aria-label="Refresh dashboard" title="Refresh" onClick={() => setTick((t) => t + 1)} disabled={loading}><FiRefreshCw className={loading ? 'sd-spin' : ''} aria-hidden="true" /></button>
      </div>
    </div>
    {err && <div className="sd-alert" role="alert"><span>{err}</span><button type="button" onClick={() => setTick((t) => t + 1)}>Retry</button></div>}

    <div className="sd-grid">
      <section className="sd-card sd-balance-card" aria-label="Available funds" title="Balance of all active bank and cash accounts today.">
        <div className="sd-label">Available funds <span className="sd-tag">Bank + cash</span></div>
        <div className="sd-balance">{pos?.cash === null ? 'Not tracked' : <Num v={pos?.cash} />}</div>
        <div className="sd-change-wrap">{pos?.cash === null ? <span className="sd-muted-note">Bank tracking is off in Company Settings</span> : <>
          <span className={`sd-chip ${(pos?.free_cash ?? 0) >= 0 ? 'sd-chip-good' : 'sd-chip-bad'}`}>{money(pos?.free_cash ?? 0)}</span><span className="sd-muted-note">after vendor dues</span></>}</div>
        <div className="sd-btn-row">
          <button type="button" className="sd-btn-dark" onClick={() => onOpenTab('payments')}><FiArrowUpRight aria-hidden="true" /> Record payment</button>
          <button type="button" className="sd-btn-light" onClick={() => onOpenTab('money-in')}><FiArrowDownLeft aria-hidden="true" /> Record receipt</button>
        </div>
        {(s?.accounts || []).length > 0 && <div className="sd-wallets"><div className="sd-wallets-head"><span>Accounts</span><button type="button" className="sd-link" onClick={() => onOpenTab('accounts')}>All →</button></div>
          <div className="sd-wallet-grid">{s.accounts.slice(0, 3).map((a: any) => <button type="button" key={a.id} className="sd-wallet" onClick={() => onOpenTab('accounts')} title={`${a.name}${a.bank ? ' · ' + a.bank : ''}`}>
            <span className="sd-wallet-type">{String(a.type || 'BANK').toLowerCase()}</span><span className="sd-wallet-name">{a.name}</span><b>{short(a.balance)}</b></button>)}</div></div>}
      </section>

      <section className="sd-kpis" aria-label="Performance">
        <button type="button" className="sd-kpi sd-kpi-accent" onClick={() => onOpenTab('reports')} title="Gross margin minus operating expenses (Money Out → Other payments). No depreciation or tax is recorded in SOLIVY, so this is operating profit before interest.">
          <span className="sd-kpi-top"><span>EBITDA</span><FiBarChart2 aria-hidden="true" /></span>
          <b>{p ? <Num v={p.ebitda} /> : '—'}</b><small>{p ? `${pctTxt(p.ebitda_pct)} margin · expenses ${short(p.opex)}` : ''}</small>
        </button>
        <button type="button" className="sd-kpi sd-has-tip" onClick={() => onOpenTab('receivables')} aria-describedby="sd-turnover-formula">
          <span className="sd-kpi-top"><span className="sd-kpi-label">Turnover <span className="sd-info" aria-hidden="true"><FiInfo /></span></span><FiTrendingUp aria-hidden="true" /></span>
          <span className="sd-tip" role="tooltip" id="sd-turnover-formula"><b>How it is calculated</b>
            <code>Turnover = Σ financing bills (receivable amount) + Σ sales invoices (taxable value, ex-GST)</code>
            <span>Bills by bill date, sales by invoice date, inside the selected period. Reversed entries excluded. Billed basis — not cash received.</span>
            {p && <span className="sd-tip-sum">{money(p.turnover_financing ?? (p.turnover - (p.turnover_sales || 0)))} bills + {money(p.turnover_sales || 0)} sales = {money(p.turnover)}</span>}</span>
          <b>{p ? <Num v={p.turnover} /> : '—'}</b><small>{p ? `${p.bills} bills${p.turnover_sales > 0 ? ` · sales ${short(p.turnover_sales)}` : ''}` : ''}</small>
        </button>
        <button type="button" className="sd-kpi" onClick={() => onOpenTab('reports')} title="Turnover minus the purchase cost of those bills and the recorded cost of those sales.">
          <span className="sd-kpi-top"><span>Gross margin</span><FiPercent aria-hidden="true" /></span>
          <b>{p ? <Num v={p.gross_margin} /> : '—'}</b><small>{p ? `${pctTxt(p.gross_margin_pct)} of turnover` : ''}</small>
        </button>
        <button type="button" className="sd-kpi" onClick={() => onOpenTab('interest')} title="EBITDA plus interest received on loans given, minus interest paid on borrowings. Before income tax.">
          <span className="sd-kpi-top"><span>Net profit</span>{(p?.net_profit ?? 0) >= 0 ? <FiTrendingUp aria-hidden="true" /> : <FiTrendingDown aria-hidden="true" />}</span>
          <b className={(p?.net_profit ?? 0) < 0 ? 'sd-neg' : ''}>{p ? <Num v={p.net_profit} /> : '—'}</b><small>{p ? `after interest ${short(p.interest_paid)} · pre-tax` : ''}</small>
        </button>
      </section>

      {tg && <section className="sd-card sd-targets" aria-label="Earnings target">
        <div className="sd-card-head"><div><h3 className="sd-h3"><FiTarget aria-hidden="true" /> Earnings target</h3><p className="sd-sub">What you need to earn (EBITDA), based on your trend</p></div></div>
        <TargetBlock title={`This month · ${tg.month.label}`} t={tg.month} unitLeft="per_day" perLabel={`Per day (${tg.month.days_left} days left)`} basisNote={tg.basis === 'none' ? '' : `Based on your ${tg.pace_basis === '12m' ? 'last 12 months' : 'last 3 months'}' average earnings (${money(tg.pace)}/month)${tg.growth_pct !== null ? `, ${tg.growth_pct >= 0 ? '+' : ''}${tg.growth_pct}% trend` : ''}.`} />
        <TargetBlock title={`This year · ${tg.year.label}`} t={tg.year} unitLeft="per_month" perLabel={`Per month (${tg.year.months_left} months left)`} basisNote={tg.basis === 'none' ? '' : basis} />
      </section>}
    </div>

    {s && <div className="sd-chart-row"><Chart s={s} /></div>}

    {s && <div className="sd-grid sd-grid-lower">
      <section className="sd-card" aria-label="Funding and interest">
        <div className="sd-card-head"><div><h3 className="sd-h3">Funding &amp; interest</h3><p className="sd-sub">Money borrowed, lent and outstanding</p></div><button type="button" className="sd-link" onClick={() => onOpenTab('funding')}>Funding →</button></div>
        <div className="sd-dl">
          <div title="Principal outstanding on active funding loans."><span className="sd-dt">Borrowed</span><span className="sd-dd"><Num v={pos.borrowings} /></span></div>
          <div title="Principal outstanding on loans given."><span className="sd-dt">Lent</span><span className="sd-dd"><Num v={pos.loans_given} /></span></div>
          <button type="button" className="sd-dl-btn" title="Still to collect on financing bills and sales (after TDS). Click to see the bills." onClick={() => setDrill({ detail: 'receivables', title: 'Receivables outstanding', tab: 'receivables' })}><span className="sd-dt">Receivables</span><span className="sd-dd"><Num v={pos.receivables} />{pos.dso_days !== null && <small> · {pos.dso_days} days</small>}</span></button>
          <button type="button" className="sd-dl-btn" title="Unpaid balance of posted purchase bills. Click to see the bills." onClick={() => setDrill({ detail: 'payables', title: 'Vendor bills unpaid', tab: 'payments' })}><span className="sd-dt">Vendor payables</span><span className="sd-dd"><Num v={pos.payables} /></span></button>
        </div>
        <h4 className="sd-h4"><button type="button" className="sd-link" onClick={() => setDrill({ detail: 'interest', title: 'Interest due on borrowings', tab: 'funding' })}>Interest due ›</button></h4>
        <ul className="sd-list">{(s.interest_due || []).map((x: any, i: number) => <li key={`${x.loan_no}-${x.date}-${i}`}>
          <span className={`sd-date-badge${x.overdue ? ' late' : ''}`}><b>{new Date(`${x.date}T00:00:00`).getDate()}</b><small>{new Date(`${x.date}T00:00:00`).toLocaleString('en-IN', { month: 'short' })}</small></span>
          <span className="sd-list-main"><b>{x.lender}</b><small>{x.loan_no}{x.overdue ? ' · overdue' : ''}</small></span><span className={`sd-strong${x.overdue ? ' sd-neg' : ''}`}>{money(x.amount)}</span></li>)}
          {!(s.interest_due || []).length && <li className="sd-empty-li">No interest scheduled.</li>}</ul>
      </section>

      <section className="sd-card" aria-label="Top parties">
        <div className="sd-card-head"><div><h3 className="sd-h3">Top parties</h3><p className="sd-sub">{who === 'customers' ? 'By billing in the period' : 'By purchases in the period'}</p></div>
          <div className="sd-seg" role="group" aria-label="Party type"><button type="button" aria-pressed={who === 'customers'} className={who === 'customers' ? 'on' : ''} onClick={() => setWho('customers')}>Customers</button><button type="button" aria-pressed={who === 'vendors'} className={who === 'vendors' ? 'on' : ''} onClick={() => setWho('vendors')}>Vendors</button></div></div>
        <ul className="sd-list" key={who}>{parties.map((x, i) => <li key={x.name}>
          <span className="sd-avatar">{String(x.name || '?').charAt(0).toUpperCase()}</span>
          <span className="sd-list-main"><b>{x.name}</b><small>Outstanding {money(x.outstanding)}</small><span className="sd-mini"><i style={{ width: `${(Number(x.value) / partyMax) * 100}%`, ['--i' as any]: i }} /></span></span>
          <span className="sd-strong">{short(x.value)}</span></li>)}
          {!parties.length && <li className="sd-empty-li">No {who === 'customers' ? 'billing' : 'purchases'} in this period.</li>}</ul>
      </section>

      <section className="sd-card" aria-label="Receivables ageing">
        <div className="sd-card-head"><div><h3 className="sd-h3">Receivables ageing</h3><p className="sd-sub">By days past due · {money(pos.receivables)}</p></div><button type="button" className="sd-link" onClick={() => onOpenTab('receivables')}>Collect →</button></div>
        {pos.receivables > 0 ? <ul className="sd-age">{s.ageing.map((a: any, i: number) => <li key={a.bucket}><button type="button" className="sd-age-btn" disabled={!(Number(a.amount) > 0)} title={`Show the bills in ${a.bucket}`} onClick={() => setDrill({ detail: 'bucket', bucket: i, title: `Receivables · ${a.bucket}`, tab: 'receivables' })}><span>{a.bucket}</span>
          <span className="sd-age-track"><i className={i >= 3 ? 'late' : i >= 1 ? 'due' : ''} style={{ width: `${(Number(a.amount) / ageMax) * 100}%`, ['--i' as any]: i }} /></span><b>{short(a.amount)}</b></button></li>)}</ul> : <p className="sd-muted-note">Nothing outstanding.</p>}
        <button type="button" className="sd-progress-row sd-progress-btn" disabled={!(pos.overdue > 0)} onClick={() => setDrill({ detail: 'overdue', title: 'Overdue receivables', tab: 'receivables' })}><b>{pctTxt(pos.overdue_pct ?? 0)}</b><span>of receivables overdue{pos.overdue > 0 ? ` · ${money(pos.overdue)} — view ›` : ''}</span></button>
      </section>

      <section className="sd-card" aria-label="Needs attention">
        <div className="sd-card-head"><div><h3 className="sd-h3">Needs attention</h3><p className="sd-sub">Due, late or incomplete</p></div></div>
        {attention.length ? <ul className="sd-alerts">{attention.map((a) => <li key={a.text}><button type="button" className={`sd-alert-row ${a.tone}`} onClick={() => a.drill ? setDrill(a.drill) : onOpenTab(a.tab)}><span aria-hidden="true">{a.tone === 'bad' ? '!' : '•'}</span>{a.text}<span className="sd-go" aria-hidden="true">›</span></button></li>)}</ul>
          : <p className="sd-allclear">All clear — nothing overdue or due this week.</p>}
      </section>
    </div>}
    {drill && <DrillDialog api={api} mode={mode} drill={drill} onClose={() => setDrill(null)} onOpenTab={onOpenTab} />}
  </div>;
}
