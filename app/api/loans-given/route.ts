import { withPostgresSQLiteBridge } from '../../../lib/postgres-sqlite-bridge';
import { tracksBank, recordAccount, balanceAllows, fillAccounts } from '../../../lib/bank-tracking';
import { sessionMode, adminDb, db } from '../../../lib/db';
import { NextResponse } from 'next/server';
import { n } from '../../../lib/utils';

/**
 * v2.13.0 — money this organization LENDS (a loan receivable).
 *
 * `funding_loans` records money borrowed. This records money lent: to a party, or to another
 * organization of the same client (which then receives a matching Money In, exactly as an
 * inter-company Money Out does). A transfer between this organization's own accounts is not a
 * loan and stays an account movement.
 *
 * Posting: lending DEBITs the paying bank/cash account; a repayment CREDITs the receiving account,
 * principal and interest as separate postings. Outstanding = principal − posted principal repaid.
 * The vendor ledger is deliberately NOT touched — a loan to a vendor is not a payment against
 * their bills and must not reduce what they are owed. Posted rows are never edited or deleted;
 * they are reversed with compensating postings.
 */
const clean = (v: any) => String(v ?? '').trim();
const user = (req: Request) => String(req.headers.get('x-aksh-user') || 'unknown');
const audit = (d: any, req: Request, action: string, entity: string, id: number, details: any) => {
  try { d.prepare('INSERT INTO audit_logs(username,action,entity,entity_id,details) VALUES(?,?,?,?,?)').run(user(req), action, entity, id, JSON.stringify(details)); } catch { /* audit table missing on an old database */ }
};
const tx = (d: any, accountId: number, date: string, type: 'DEBIT' | 'CREDIT', amount: number, refType: string, refId: number, refNo: string, narration: string) =>
  d.prepare('INSERT INTO account_transactions(account_id,transaction_date,transaction_type,amount,reference_type,reference_id,reference_no,narration) VALUES(?,?,?,?,?,?,?,?)').run(accountId, date, type, amount, refType, refId, refNo, narration);

function balance(d: any, id: number): number | null {
  const r = d.prepare(`SELECT a.opening_balance + COALESCE((SELECT SUM(CASE WHEN transaction_type='CREDIT' THEN amount ELSE -amount END) FROM account_transactions t WHERE t.account_id=a.id),0) b FROM company_accounts a WHERE a.id=? AND a.active=1`).get(id) as any;
  return r ? Number(r.b || 0) : null;
}
const repaid = (d: any, loanId: number) => Number((d.prepare("SELECT COALESCE(SUM(principal_amount),0) s FROM loan_given_repayments WHERE loan_given_id=? AND status='POSTED'").get(loanId) as any).s || 0);
const nextNo = (d: any, table: string, col: string, dateCol: string, prefix: string, date: string) =>
  `${prefix}-${date.replaceAll('-', '')}-${String(Number((d.prepare(`SELECT COUNT(*) c FROM ${table} WHERE ${dateCol}=?`).get(date) as any).c) + 1).padStart(4, '0')}`;
const isoDate = (v: any) => /^\d{4}-\d{2}-\d{2}$/.test(clean(v));

/** The destination organization for an inter-company loan, authorised exactly as Money Out does. */
function destination(req: Request, mode: 'LIVE' | 'TEST', companyId: number, destId: number) {
  if (!Number.isSafeInteger(destId) || destId <= 0) throw Error('Select the organization the money is lent to.');
  if (destId === companyId) throw Error('Choose a different organization. Money moved between your own accounts is a Transfer, not a loan.');
  const a = adminDb(), role = String(req.headers.get('x-aksh-role') || '');
  const company = a.prepare('SELECT id,name FROM companies WHERE id=? AND active=1').get(destId) as any;
  if (!company) throw Error('The destination organization is not active.');
  let allowed = role === 'ADMIN';
  if (!allowed) { const u = a.prepare('SELECT id FROM admin_users WHERE username=? AND active=1').get(user(req)) as any; if (u) allowed = !!a.prepare(`SELECT 1 FROM user_companies WHERE user_id=? AND company_id=? AND ${mode === 'TEST' ? 'can_test=1' : 'can_live=1'}`).get(u.id, destId); }
  if (!allowed) throw Error('You are not mapped to the destination organization in this environment.');
  return { ddb: db(mode, destId), name: String(company.name) };
}

async function __bridge_GET(req: Request) {
  try {
    const d = db(sessionMode(req), Number(req.headers.get('x-aksh-company-id') || 1));
    const loans = d.prepare(`SELECT l.*, a.account_name, p.name party_name,
        COALESCE((SELECT SUM(r.principal_amount) FROM loan_given_repayments r WHERE r.loan_given_id=l.id AND r.status='POSTED'),0) principal_repaid,
        COALESCE((SELECT SUM(r.interest_amount) FROM loan_given_repayments r WHERE r.loan_given_id=l.id AND r.status='POSTED'),0) interest_received
      FROM loans_given l JOIN company_accounts a ON a.id=l.account_id LEFT JOIN parties p ON p.id=l.party_id
      ORDER BY l.loan_date DESC, l.id DESC LIMIT 500`).all() as any[];
    for (const l of loans) l.outstanding_principal = l.status === 'POSTED' ? Math.max(0, Math.round((Number(l.principal_amount) - Number(l.principal_repaid)) * 100) / 100) : 0;
    const repayments = d.prepare(`SELECT r.*, l.loan_no, l.borrower_name, a.account_name FROM loan_given_repayments r JOIN loans_given l ON l.id=r.loan_given_id JOIN company_accounts a ON a.id=r.account_id ORDER BY r.repayment_date DESC, r.id DESC LIMIT 500`).all();
    return NextResponse.json({ loans, repayments });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}

async function __bridge_POST(req: Request) {
  try {
    const x = await req.json();
    const mode = sessionMode(req) as 'LIVE' | 'TEST';
    const companyId = Number(req.headers.get('x-aksh-company-id') || 1);
    const d = db(mode, companyId);
    const action = clean(x.action || 'create');
    if (action === 'create' || action === 'repay') fillAccounts(d, x, ['account_id']);

    if (action === 'create') {
      const type = clean(x.borrower_type).toUpperCase();
      const date = clean(x.loan_date), amount = Math.round(n(x.principal_amount) * 100) / 100, accountId = Number(x.account_id || 0);
      if (!['PARTY', 'INTERCOMPANY'].includes(type)) throw Error('Choose who the money is lent to: a party or another organization.');
      if (!isoDate(date)) throw Error('Loan date is required.');
      if (!(amount > 0)) throw Error('Loan amount must be greater than zero.');
      const rate = n(x.interest_rate); if (rate < 0 || rate > 100) throw Error('Interest rate must be between 0 and 100 % a year.');
      if (x.due_date && !isoDate(x.due_date)) throw Error('Due date is not a valid date.');
      if (!accountId || !d.prepare('SELECT id FROM company_accounts WHERE id=? AND active=1').get(accountId)) throw Error('Select the bank/cash account the money is paid from.');
      const bal = balance(d, accountId);
      if (bal === null || !balanceAllows(d, bal, amount)) throw Error(`Insufficient balance in the selected account. Available ₹${Number(bal || 0).toLocaleString('en-IN')}`);
      let partyId: number | null = null, borrower = '', dest: { ddb: any; name: string } | null = null, destId = 0, destAccount = 0;
      if (type === 'PARTY') {
        partyId = Number(x.party_id || 0);
        const p = d.prepare('SELECT id,name FROM parties WHERE id=? AND active=1').get(partyId) as any;
        if (!p) throw Error('Select the party the money is lent to.');
        borrower = String(p.name);
      } else {
        destId = Number(x.destination_company_id || 0); destAccount = Number(x.destination_account_id || 0);
        dest = destination(req, mode, companyId, destId); borrower = dest.name;
        if (!destAccount || !dest.ddb.prepare('SELECT id FROM company_accounts WHERE id=? AND active=1').get(destAccount)) throw Error('Select the bank/cash account in the destination organization that receives the money.');
      }
      const no = clean(x.loan_no) || nextNo(d, 'loans_given', 'loan_no', 'loan_date', 'LGV', date);
      if (d.prepare('SELECT 1 FROM loans_given WHERE loan_no=?').get(no)) throw Error(`Loan number ${no} already exists.`);
      const narration = clean(x.narration) || `Loan given to ${borrower}`;
      const id = d.transaction(() => {
        const r = d.prepare(`INSERT INTO loans_given(loan_no,loan_date,borrower_type,party_id,destination_company_id,destination_account_id,borrower_name,account_id,principal_amount,interest_rate,due_date,reference_no,narration,created_by) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
          .run(no, date, type, partyId, destId || null, destAccount || null, borrower, accountId, amount, rate, clean(x.due_date), clean(x.reference_no), narration, user(req));
        const lid = Number(r.lastInsertRowid);
        tx(d, accountId, date, 'DEBIT', amount, 'LOAN_GIVEN', lid, no, narration);
        audit(d, req, 'CREATE', 'LOAN_GIVEN', lid, { loanNo: no, type, partyId, destinationCompanyId: destId || null, amount, accountId, rate });
        return lid;
      })();
      if (!dest) return NextResponse.json({ ok: true, id, loan_no: no, message: `Loan ${no} of ₹${amount.toLocaleString('en-IN')} given to ${borrower}.` });
      // The other organization receives the money, as an inter-company Money Out already does.
      let receiptId = 0;
      try {
        const receiptNo = `ICL-${no}`;
        const source = String((adminDb().prepare('SELECT name FROM companies WHERE id=?').get(companyId) as any)?.name || `Organization ${companyId}`);
        receiptId = dest.ddb.transaction(() => {
          const rec = dest!.ddb.prepare('INSERT INTO money_in(receipt_no,receipt_date,account_id,amount,receipt_type,party_id,reference_no,narration) VALUES(?,?,?,?,?,?,?,?)').run(receiptNo, date, destAccount, amount, 'INTERCOMPANY_LOAN_RECEIVED', null, no, `Inter-company loan received from ${source} · ${no}`);
          const rid = Number(rec.lastInsertRowid);
          tx(dest!.ddb, destAccount, date, 'CREDIT', amount, 'MONEY_IN', rid, receiptNo, `Inter-company loan received from ${source} · ${no}`);
          audit(dest!.ddb, req, 'CREATE', 'INTERCOMPANY_LOAN_RECEIVED', rid, { sourceCompanyId: companyId, sourceLoanGivenId: id, amount });
          return rid;
        })();
        d.prepare('UPDATE loans_given SET destination_receipt_id=? WHERE id=?').run(receiptId, id);
        return NextResponse.json({ ok: true, id, loan_no: no, destination_receipt_id: receiptId, message: `Loan ${no} posted and matching Money In created in ${dest.name}.` });
      } catch (e: any) {
        // Never leave money lent on one side and not received on the other: undo the source posting.
        d.transaction(() => {
          d.prepare("UPDATE loans_given SET status='REVERSED' WHERE id=?").run(id);
          tx(d, accountId, date, 'CREDIT', amount, 'REVERSAL', id, no, `Automatic reversal: destination receipt could not be created (${clean(e?.message).slice(0, 120)})`);
        })();
        throw Error(`The loan could not be received in ${dest.name}, so it was reversed here and nothing is outstanding: ${e?.message || e}`);
      }
    }

    if (action === 'repay') {
      const loanId = Number(x.loan_given_id || 0), date = clean(x.repayment_date), accountId = Number(x.account_id || 0);
      const principal = Math.round(n(x.principal_amount) * 100) / 100, interest = Math.round(n(x.interest_amount) * 100) / 100;
      const loan = d.prepare("SELECT * FROM loans_given WHERE id=? AND status='POSTED'").get(loanId) as any;
      if (!loan) throw Error('Posted loan not found.');
      if (!isoDate(date)) throw Error('Repayment date is required.');
      if (date < String(loan.loan_date)) throw Error('A repayment cannot be dated before the loan.');
      if (principal < 0 || interest < 0 || principal + interest <= 0) throw Error('Enter the principal and/or interest received.');
      const outstanding = Math.round((Number(loan.principal_amount) - repaid(d, loanId)) * 100) / 100;
      if (principal > outstanding + 0.001) throw Error(`Principal received exceeds the outstanding ₹${outstanding.toLocaleString('en-IN')}.`);
      if (!accountId || !d.prepare('SELECT id FROM company_accounts WHERE id=? AND active=1').get(accountId)) throw Error('Select the bank/cash account the money is received into.');
      const no = clean(x.repayment_no) || nextNo(d, 'loan_given_repayments', 'repayment_no', 'repayment_date', 'LGR', date);
      if (d.prepare('SELECT 1 FROM loan_given_repayments WHERE repayment_no=?').get(no)) throw Error(`Repayment number ${no} already exists.`);
      const id = d.transaction(() => {
        const r = d.prepare('INSERT INTO loan_given_repayments(repayment_no,loan_given_id,repayment_date,account_id,principal_amount,interest_amount,reference_no,narration,created_by) VALUES(?,?,?,?,?,?,?,?,?)')
          .run(no, loanId, date, accountId, principal, interest, clean(x.reference_no), clean(x.narration), user(req));
        const rid = Number(r.lastInsertRowid);
        if (principal > 0) tx(d, accountId, date, 'CREDIT', principal, 'LOAN_GIVEN_REPAYMENT', rid, no, `Loan principal received · ${loan.loan_no} · ${loan.borrower_name}`);
        if (interest > 0) tx(d, accountId, date, 'CREDIT', interest, 'LOAN_GIVEN_INTEREST', rid, no, `Loan interest received · ${loan.loan_no} · ${loan.borrower_name}`);
        audit(d, req, 'CREATE', 'LOAN_GIVEN_REPAYMENT', rid, { loanGivenId: loanId, principal, interest, accountId });
        return rid;
      })();
      return NextResponse.json({ ok: true, id, repayment_no: no, outstanding_principal: Math.max(0, Math.round((outstanding - principal) * 100) / 100) });
    }

    if (action === 'reverse-repayment') {
      const id = Number(x.id || 0), reason = clean(x.reason);
      const r = d.prepare("SELECT * FROM loan_given_repayments WHERE id=? AND status='POSTED'").get(id) as any;
      if (!r) throw Error('Posted repayment not found.');
      if (!reason) throw Error('A reason is required to reverse a repayment.');
      d.transaction(() => {
        d.prepare("UPDATE loan_given_repayments SET status='REVERSED' WHERE id=?").run(id);
        const total = Number(r.principal_amount) + Number(r.interest_amount);
        tx(d, Number(r.account_id), r.repayment_date, 'DEBIT', total, 'REVERSAL', id, r.repayment_no, `Reversal of loan repayment ${r.repayment_no}: ${reason}`);
        audit(d, req, 'REVERSE', 'LOAN_GIVEN_REPAYMENT', id, { reason, amount: total });
      })();
      return NextResponse.json({ ok: true, id, status: 'REVERSED' });
    }

    if (action === 'reverse') {
      const id = Number(x.id || 0), reason = clean(x.reason);
      const loan = d.prepare("SELECT * FROM loans_given WHERE id=? AND status='POSTED'").get(id) as any;
      if (!loan) throw Error('Posted loan not found.');
      if (!reason) throw Error('A reason is required to reverse a loan.');
      if (d.prepare("SELECT 1 FROM loan_given_repayments WHERE loan_given_id=? AND status='POSTED'").get(id)) throw Error('Reverse the posted repayments on this loan first.');
      // The other organization's receipt is reversed first; if that fails nothing here changes.
      if (loan.borrower_type === 'INTERCOMPANY' && Number(loan.destination_receipt_id) > 0) {
        // The request names the destination so only that one file is loaded online; it must match.
        if (Number(x.destination_company_id || 0) !== Number(loan.destination_company_id)) throw Error('This is an inter-company loan: reverse it with its destination organization.');
        const { ddb } = destination(req, mode, companyId, Number(loan.destination_company_id));
        const rec = ddb.prepare("SELECT * FROM money_in WHERE id=? AND status='POSTED'").get(Number(loan.destination_receipt_id)) as any;
        if (rec) ddb.transaction(() => {
          ddb.prepare("UPDATE money_in SET status='REVERSED' WHERE id=?").run(rec.id);
          tx(ddb, Number(rec.account_id), rec.receipt_date, 'DEBIT', Number(rec.amount), 'REVERSAL', Number(rec.id), String(rec.receipt_no), `Reversal: source loan ${loan.loan_no} reversed — ${reason}`);
          audit(ddb, req, 'REVERSE', 'INTERCOMPANY_LOAN_RECEIVED', Number(rec.id), { sourceLoanGivenId: id, reason });
        })();
      }
      d.transaction(() => {
        d.prepare("UPDATE loans_given SET status='REVERSED' WHERE id=?").run(id);
        tx(d, Number(loan.account_id), loan.loan_date, 'CREDIT', Number(loan.principal_amount), 'REVERSAL', id, loan.loan_no, `Reversal of loan ${loan.loan_no}: ${reason}`);
        audit(d, req, 'REVERSE', 'LOAN_GIVEN', id, { reason });
      })();
      return NextResponse.json({ ok: true, id, status: 'REVERSED' });
    }
    throw Error('Unknown action.');
  } catch (e: any) { return NextResponse.json({ error: e?.message || 'Could not post the loan.' }, { status: 400 }); }
}

export const runtime = 'nodejs';
/** An inter-company loan touches one other organization's file: declare just that one. */
const destinationFile = async (req: Request) => {
  if (req.method !== 'POST') return [];
  try {
    const b = await req.clone().json(); const v = Number(b?.destination_company_id || 0);
    const m = req.headers.get('x-aksh-mode') === 'TEST' ? 'TEST' : 'LIVE';
    return Number.isSafeInteger(v) && v > 0 ? [{ id: v, mode: m as 'LIVE' | 'TEST' }] : [];
  } catch { return []; }
};
const __wrapped_GET = withPostgresSQLiteBridge(__bridge_GET);
export async function GET(req: Request) { return __wrapped_GET(req); }
const __wrapped_POST = withPostgresSQLiteBridge(__bridge_POST, { extraFiles: destinationFile });
export async function POST(req: Request) { return __wrapped_POST(req); }
