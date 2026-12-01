/**
 * v2.13.1 — "Track bank & cash balances" (Company Settings), on by default.
 *
 * Some clients keep SOLIVY as a record of transactions only and do not maintain bank balances in
 * it. With tracking off:
 *  - no balance check blocks a payment, money out, interest payment, transfer or loan;
 *  - a bank/cash account becomes optional; when none is chosen the transaction is posted to one
 *    system account, "Records (bank not tracked)", so every posting still has its counterpart and
 *    turning tracking back on later loses nothing;
 *  - the screens hide account pickers, balances and bank reconciliation.
 * Nothing about amounts, deductions, TDS or the ledger changes.
 */
export const RECORD_ACCOUNT_NAME = 'Records (bank not tracked)';

export function tracksBank(d: any): boolean {
  try { const r = d.prepare('SELECT track_bank_balances v FROM company_settings WHERE id=1').get() as any; return !r || r.v === null || r.v === undefined || Number(r.v) !== 0; }
  catch { return true; }
}

/** The system account record-only transactions post to, created on first use. */
export function recordAccount(d: any): number {
  const r = d.prepare('SELECT id, active FROM company_accounts WHERE account_name=? ORDER BY id LIMIT 1').get(RECORD_ACCOUNT_NAME) as any;
  if (r) { if (Number(r.active) !== 1) d.prepare('UPDATE company_accounts SET active=1 WHERE id=?').run(r.id); return Number(r.id); }
  return Number(d.prepare("INSERT INTO company_accounts(account_name,bank_name,account_type,opening_balance,opening_date,active) VALUES(?,?,'CASH',0,'2000-01-01',1)").run(RECORD_ACCOUNT_NAME, 'Not tracked').lastInsertRowid);
}

/** With tracking off, fill each missing account field with the record account. Mutates `body`. */
export function fillAccounts(d: any, body: any, keys: string[]) {
  if (!body || tracksBank(d)) return;
  for (const k of keys) if (!Number(body[k])) body[k] = recordAccount(d);
}

/** A balance check passes when tracking is off. */
export const balanceAllows = (d: any, available: number, amount: number) => !tracksBank(d) || available >= amount;
