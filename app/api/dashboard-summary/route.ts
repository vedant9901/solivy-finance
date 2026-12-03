import { NextResponse } from 'next/server';
import { db, sessionMode, tableExists } from '../../../lib/db';
import { withPostgresSQLiteBridge } from '../../../lib/postgres-sqlite-bridge';
import { RECORD_ACCOUNT_NAME } from '../../../lib/bank-tracking';

/**
 * v2.14.0 — the finance dashboard's summary, aggregated on the server in one request.
 *
 * Every figure is a sum of posted records; nothing is estimated. Definitions (also shown on screen):
 *  - Turnover      = financing bills raised (receivable amount) + sales invoices (taxable value, ex-GST)
 *  - Cost          = purchase cost of those bills + recorded cost of those sales
 *  - Gross margin  = Turnover − Cost. A sales invoice with no cost recorded is left out of margin
 *                    (and counted, so the screen can say so) rather than counted as 100 % margin.
 *  - Operating exp = Money Out "Other payment" (inter-company sends excluded)
 *  - EBITDA        = Gross margin − Operating expenses. No depreciation or tax is recorded in the
 *                    application, so EBITDA here equals operating profit before interest.
 *  - Net profit    = EBITDA + interest received on loans given − interest paid  (before tax)
 * Billed basis: a bill counts in the period of its bill date, whether or not it has been collected.
 * Reversed purchases, payments, sales and loans are excluded everywhere.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const r2 = (v: any) => Math.round(Number(v || 0) * 100) / 100;
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (s: string, n: number) => { const d = new Date(`${s}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const monthEnd = (y: number, m0: number) => ymd(new Date(y, m0 + 1, 0));

/** Indian financial year (April–March) containing a date. */
function fyOf(d: Date) { const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1; return { from: `${y}-04-01`, to: `${y + 1}-03-31`, label: `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`, startYear: y }; }

function periodFor(key: string, now = new Date()) {
  const today = ymd(now);
  if (key === 'month') { const from = `${today.slice(0, 7)}-01`; return { key, from, to: today, label: now.toLocaleString('en-IN', { month: 'long', year: 'numeric' }), months: lastMonths(now, 12) }; }
  if (key === 'lastfy') { const p = fyOf(new Date(now.getFullYear() - 1, now.getMonth(), 1)); return { key, from: p.from, to: p.to, label: p.label, months: fyMonths(p.startYear) }; }
  if (key === '12m') { const s = new Date(now.getFullYear(), now.getMonth() - 11, 1); return { key, from: ymd(s), to: today, label: 'Last 12 months', months: lastMonths(now, 12) }; }
  const p = fyOf(now); return { key: 'fy', from: p.from, to: today, label: `${p.label} to date`, months: fyMonths(p.startYear) };
}
function lastMonths(now: Date, n: number) { const out: string[] = []; for (let i = n - 1; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); out.push(ymd(d).slice(0, 7)); } return out; }
function fyMonths(y: number) { const out: string[] = []; for (let i = 0; i < 12; i++) out.push(ymd(new Date(y, 3 + i, 1)).slice(0, 7)); return out; }

async function handler(req: Request) {
  try {
    const u = new URL(req.url); const mode = sessionMode(req);
    const companyId = Number(req.headers.get('x-aksh-company-id') || 0);
    if (!companyId) return NextResponse.json({ error: 'Select an organization first.' }, { status: 400 });
    const isAdmin = req.headers.get('x-aksh-role') === 'ADMIN';
    let menu: string[] = []; try { menu = JSON.parse(req.headers.get('x-aksh-menu') || '[]'); } catch { /* none */ }
    const can = (id: string) => isAdmin || menu.includes(id);
    const d = db(mode, companyId);
    const P = periodFor(String(u.searchParams.get('period') || 'fy'));
    const today = ymd(new Date());
    const firstMonth = P.months[0], lastMonth = P.months[P.months.length - 1];
    const seriesFrom = `${firstMonth}-01`, seriesTo = monthEnd(Number(lastMonth.slice(0, 4)), Number(lastMonth.slice(5, 7)) - 1);
    const has = (t: string) => tableExists(d, t);
    const moneyOutDest = has('money_out') && (d.prepare("SELECT 1 FROM pragma_table_info('money_out') WHERE name='destination_company_id'").get() ? 'AND COALESCE(destination_company_id,0)=0' : '');

    // ---- profit & loss for the period, and the same split by month for the charts ------------------
    const fin = (from: string, to: string) => d.prepare(`SELECT COALESCE(SUM(r.receivable_amount),0) turnover, COALESCE(SUM(r.cost_amount),0) cost, COUNT(*) n FROM financing_receivables r JOIN purchases p ON p.id=r.purchase_id WHERE p.status='POSTED' AND r.bill_date BETWEEN ? AND ?`).get(from, to) as any;
    const sal = (from: string, to: string) => d.prepare(`SELECT COALESCE(SUM(taxable_value),0) turnover, COALESCE(SUM(CASE WHEN cost_amount>0 THEN taxable_value-cost_amount ELSE 0 END),0) margin, COALESCE(SUM(CASE WHEN cost_amount>0 THEN cost_amount ELSE 0 END),0) cost, COALESCE(SUM(CASE WHEN cost_amount>0 THEN 0 ELSE 1 END),0) nocost, COALESCE(SUM(CASE WHEN cost_amount>0 THEN 0 ELSE taxable_value END),0) nocost_value FROM sales WHERE status='POSTED' AND invoice_date BETWEEN ? AND ?`).get(from, to) as any;
    const opex = (from: string, to: string) => has('money_out') ? Number((d.prepare(`SELECT COALESCE(SUM(amount),0) v FROM money_out WHERE status='POSTED' AND out_type='OTHER' ${moneyOutDest} AND payment_date BETWEEN ? AND ?`).get(from, to) as any).v) : 0;
    const intPaid = (from: string, to: string) => Number((d.prepare("SELECT COALESCE(SUM(amount),0) v FROM interest_payments WHERE status='POSTED' AND payment_date BETWEEN ? AND ?").get(from, to) as any).v);
    const intRecv = (from: string, to: string) => has('loan_given_repayments') ? Number((d.prepare("SELECT COALESCE(SUM(interest_amount),0) v FROM loan_given_repayments WHERE status='POSTED' AND repayment_date BETWEEN ? AND ?").get(from, to) as any).v) : 0;
    const pnl = (from: string, to: string) => {
      const f = fin(from, to), s = sal(from, to);
      const turnover = Number(f.turnover) + Number(s.turnover);
      const gross = (Number(f.turnover) - Number(f.cost)) + Number(s.margin);
      const ox = opex(from, to), ip = intPaid(from, to), ir = intRecv(from, to);
      const ebitda = gross - ox;
      return { turnover: r2(turnover), turnover_financing: r2(f.turnover), turnover_sales: r2(s.turnover), cost: r2(Number(f.cost) + Number(s.cost)), gross_margin: r2(gross), opex: r2(ox), ebitda: r2(ebitda), interest_income: r2(ir), interest_paid: r2(ip), net_profit: r2(ebitda + ir - ip), sales_without_cost: Number(s.nocost), sales_without_cost_value: r2(s.nocost_value), bills: Number(f.n) };
    };
    const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : null);
    const cur = pnl(P.from, P.to);
    const showPnl = can('dashboard');

    // Monthly series: grouped in SQL, one query per measure (not one per month).
    const byMonth = (sql: string, ...a: any[]) => Object.fromEntries((d.prepare(sql).all(...a) as any[]).map((x) => [x.m, Number(x.v || 0)]));
    const mTurnF = byMonth(`SELECT substr(r.bill_date,1,7) m, SUM(r.receivable_amount) v FROM financing_receivables r JOIN purchases p ON p.id=r.purchase_id WHERE p.status='POSTED' AND r.bill_date BETWEEN ? AND ? GROUP BY m`, seriesFrom, seriesTo);
    const mGrossF = byMonth(`SELECT substr(r.bill_date,1,7) m, SUM(r.receivable_amount-r.cost_amount) v FROM financing_receivables r JOIN purchases p ON p.id=r.purchase_id WHERE p.status='POSTED' AND r.bill_date BETWEEN ? AND ? GROUP BY m`, seriesFrom, seriesTo);
    const mTurnS = byMonth(`SELECT substr(invoice_date,1,7) m, SUM(taxable_value) v FROM sales WHERE status='POSTED' AND invoice_date BETWEEN ? AND ? GROUP BY m`, seriesFrom, seriesTo);
    const mGrossS = byMonth(`SELECT substr(invoice_date,1,7) m, SUM(CASE WHEN cost_amount>0 THEN taxable_value-cost_amount ELSE 0 END) v FROM sales WHERE status='POSTED' AND invoice_date BETWEEN ? AND ? GROUP BY m`, seriesFrom, seriesTo);
    const mOpex = has('money_out') ? byMonth(`SELECT substr(payment_date,1,7) m, SUM(amount) v FROM money_out WHERE status='POSTED' AND out_type='OTHER' ${moneyOutDest} AND payment_date BETWEEN ? AND ? GROUP BY m`, seriesFrom, seriesTo) : {};
    // Cash in/out from the bank & cash postings, excluding own-account transfers (they net to zero).
    const mCash = d.prepare(`SELECT substr(transaction_date,1,7) m, SUM(CASE WHEN transaction_type='CREDIT' THEN amount ELSE 0 END) cin, SUM(CASE WHEN transaction_type='DEBIT' THEN amount ELSE 0 END) cout FROM account_transactions WHERE transaction_date BETWEEN ? AND ? AND COALESCE(reference_type,'') NOT IN ('TRANSFER','ACCOUNT_TRANSFER') GROUP BY m`).all(seriesFrom, seriesTo) as any[];
    const cashBy = Object.fromEntries(mCash.map((x) => [x.m, x]));
    const monthly = P.months.map((m) => {
      const turnover = (mTurnF[m] || 0) + (mTurnS[m] || 0);
      const ebitda = (mGrossF[m] || 0) + (mGrossS[m] || 0) - (mOpex[m] || 0);
      return { month: m, turnover: r2(turnover), ebitda: r2(ebitda), cash_in: r2(cashBy[m]?.cin), cash_out: r2(cashBy[m]?.cout) };
    });

    // ---- position today ---------------------------------------------------------------------------
    const cash = can('accounts') || can('dashboard') ? Number((d.prepare(`SELECT COALESCE(SUM(a.opening_balance + COALESCE((SELECT SUM(CASE WHEN t.transaction_type='CREDIT' THEN t.amount ELSE -t.amount END) FROM account_transactions t WHERE t.account_id=a.id),0)),0) v FROM company_accounts a WHERE a.active=1 AND a.account_name<>?`).get(RECORD_ACCOUNT_NAME) as any).v) : 0;
    const PAID = `COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments pay ON pay.id=pa.payment_id WHERE pa.purchase_id=p.id AND pay.status='POSTED'),0)`;
    const DUE = `CASE WHEN COALESCE(p.payment_due_date,'')<>'' THEN p.payment_due_date ELSE date(p.purchase_date,'+'||COALESCE(p.payment_due_days,0)||' days') END`;
    const pay = d.prepare(`SELECT COALESCE(SUM(p.net_payable-${PAID}),0) total, COALESCE(SUM(CASE WHEN ${DUE} <= ? THEN p.net_payable-${PAID} ELSE 0 END),0) due7, COALESCE(SUM(CASE WHEN ${DUE} <= ? THEN 1 ELSE 0 END),0) due7n FROM purchases p WHERE p.status='POSTED' AND p.net_payable-${PAID} > 0.009`).get(addDays(today, 7), addDays(today, 7)) as any;
    const RDUE = `CASE WHEN COALESCE(r.due_date,'')<>'' THEN r.due_date ELSE date(r.bill_date,'+'||COALESCE(r.due_days,0)||' days') END`;
    const OUT = `(r.receivable_amount-COALESCE(r.received_amount,0)-COALESCE(r.tds_amount,0))`;
    const recvRows = d.prepare(`SELECT ${OUT} o, julianday(?)-julianday(${RDUE}) late, x.name party FROM financing_receivables r JOIN purchases p ON p.id=r.purchase_id JOIN parties x ON x.id=r.party_id WHERE p.status='POSTED' AND ${OUT} > 0.009`).all(today) as any[];
    const salesOpen = d.prepare(`SELECT (total_value-COALESCE(received_amount,0)) o, julianday(?)-julianday(CASE WHEN COALESCE(due_date,'')<>'' THEN due_date ELSE date(invoice_date,'+'||COALESCE(due_days,0)||' days') END) late, customer_name party FROM sales WHERE status='POSTED' AND COALESCE(received,0)=0 AND total_value-COALESCE(received_amount,0) > 0.009`).all(today) as any[];
    const open = [...recvRows, ...salesOpen];
    const buckets = [['Not yet due', -Infinity, 0], ['1–30 days', 0, 30], ['31–60 days', 30, 60], ['61–90 days', 60, 90], ['90+ days', 90, Infinity]] as const;
    const ageing = buckets.map(([bucket, lo, hi]) => ({ bucket, amount: r2(open.filter((x) => Number(x.late) > lo && Number(x.late) <= hi).reduce((s, x) => s + Number(x.o), 0)) }));
    ageing[0].amount = r2(open.filter((x) => Number(x.late) <= 0).reduce((s, x) => s + Number(x.o), 0));
    const receivables = r2(open.reduce((s, x) => s + Number(x.o), 0));
    const overdue = r2(open.filter((x) => Number(x.late) > 0).reduce((s, x) => s + Number(x.o), 0));
    const byParty = new Map<string, { outstanding: number; overdue: number }>();
    for (const x of open) { const k = String(x.party || '—'); const e = byParty.get(k) || { outstanding: 0, overdue: 0 }; e.outstanding += Number(x.o); if (Number(x.late) > 0) e.overdue += Number(x.o); byParty.set(k, e); }
    const topDebtors = [...byParty.entries()].map(([name, v]) => ({ name, outstanding: r2(v.outstanding), overdue: r2(v.overdue) })).sort((a, b) => b.outstanding - a.outstanding).slice(0, 5);

    const borrowings = Number((d.prepare(`SELECT COALESCE(SUM(CASE WHEN l.status='ACTIVE' THEN MAX(0,l.principal_amount-COALESCE((SELECT SUM(o.amount) FROM money_out o WHERE o.loan_id=l.id AND o.out_type='LOAN_REPAYMENT' AND o.status='POSTED'),0)) ELSE 0 END),0) v FROM funding_loans l`).get() as any).v);
    const lent = has('loans_given') ? Number((d.prepare(`SELECT COALESCE(SUM(l.principal_amount-COALESCE((SELECT SUM(r.principal_amount) FROM loan_given_repayments r WHERE r.loan_given_id=l.id AND r.status='POSTED'),0)),0) v FROM loans_given l WHERE l.status='POSTED'`).get() as any).v) : 0;
    const nextInterest = d.prepare(`SELECT s.due_date, SUM(s.interest_amount-s.paid_amount) amount FROM funding_schedule s JOIN funding_loans l ON l.id=s.loan_id WHERE s.status IN ('DUE','PARTIAL') AND l.status='ACTIVE' GROUP BY s.due_date ORDER BY s.due_date LIMIT 1`).get() as any;
    const interest7 = Number((d.prepare(`SELECT COALESCE(SUM(s.interest_amount-s.paid_amount),0) v FROM funding_schedule s JOIN funding_loans l ON l.id=s.loan_id WHERE s.status IN ('DUE','PARTIAL') AND l.status='ACTIVE' AND s.due_date <= ?`).get(addDays(today, 7)) as any).v);
    const settings = d.prepare('SELECT * FROM company_settings WHERE id=1').get() as any;
    const tracking = settings ? Number(settings.track_bank_balances ?? 1) !== 0 : true;
    const payables = r2(pay.total);
    // Days of turnover tied up in receivables (DSO), on the period's daily billing.
    const days = Math.max(1, Math.round((new Date(`${P.to}T00:00:00`).getTime() - new Date(`${P.from}T00:00:00`).getTime()) / 86400000) + 1);
    const dso = cur.turnover > 0 ? Math.round(receivables / (cur.turnover / days)) : null;

    return NextResponse.json({
      ok: true, as_of: today, bank_tracking: tracking,
      period: { key: P.key, label: P.label, from: P.from, to: P.to },
      pnl: showPnl ? { ...cur, gross_margin_pct: pct(cur.gross_margin, cur.turnover), ebitda_pct: pct(cur.ebitda, cur.turnover), net_margin_pct: pct(cur.net_profit, cur.turnover) } : null,
      position: {
        cash: tracking ? r2(cash) : null,
        payables, payables_due_7d: r2(pay.due7), payables_due_7d_count: Number(pay.due7n),
        free_cash: tracking ? r2(cash - payables) : null,
        receivables, overdue, overdue_pct: pct(overdue, receivables), dso_days: dso,
        loans_given: r2(lent), borrowings: r2(borrowings),
        capital_deployed: r2(receivables + lent),
        interest_due_7d: r2(interest7), next_interest: nextInterest?.due_date ? { date: nextInterest.due_date, amount: r2(nextInterest.amount) } : null,
      },
      monthly: showPnl ? monthly : [],
      ageing, top_debtors: can('receivables') || isAdmin ? topDebtors : [],
    });
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Could not load the dashboard.' }, { status: 500 }); }
}
const __wrapped_GET = withPostgresSQLiteBridge(handler);
export async function GET(req: Request) { return __wrapped_GET(req); }
