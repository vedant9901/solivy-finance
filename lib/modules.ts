/**
 * v2.12.4 — the licensable modules, in one place.
 *
 * There were two lists and they had drifted. `middleware.ts` maps each API path to the feature key
 * a license must carry (`requiredFeatureForPath`), and `app/api/license/status/route.ts` held its
 * own catalogue for the Licence Management screen and for `license-tool.cjs` to be given on the
 * command line. Six keys the middleware enforces were **absent** from that catalogue:
 *
 *     party-aliases, money-out, tally-export, bank-statement-import, secondary-backup,
 *     intercompany-transfers
 *
 * A license issued from the catalogue's own list therefore looked complete and silently refused
 * Money Out, Inter-Company Transfers, Tally Export, Bank Statement Import, Secondary Backup and
 * Party Aliases — and the Licence Management screen did not list them, so neither the customer nor
 * the issuer could see what was missing.
 *
 * This file is now the catalogue. `scripts/check-license-modules.cjs` fails the build if the
 * middleware enforces a key that is not listed here, so the two cannot drift apart again.
 *
 * Adding a module: add it here, map its API path in `middleware.ts`, and re-issue licenses that
 * should include it. Existing licenses are unaffected — a feature absent from a token has always
 * meant "not licensed", and nothing here grants anything by itself.
 */
export type ModuleDefinition = { id: string; name: string; description: string };

export const MODULES: ModuleDefinition[] = [
  { id: 'core', name: 'Core access', description: 'Application access and core APIs' },
  { id: 'dashboard', name: 'Dashboard', description: 'KPIs and finance overview' },
  { id: 'accounts', name: 'Bank / Cash Accounts', description: 'Accounts and balances' },
  { id: 'account-movements', name: 'Withdrawals / Transfers', description: 'Account movements' },
  { id: 'parties', name: 'Parties', description: 'Vendors, customers and brokers' },
  { id: 'party-aliases', name: 'Party Aliases', description: 'Alternate names used to match parties on import' },
  { id: 'purchase', name: 'Purchase / Sample', description: 'Purchases and payable calculations' },
  { id: 'payments', name: 'Payments', description: 'Vendor payments, payment advice, reversals and TDS' },
  { id: 'money-in', name: 'Money In', description: 'Receipts and cash inflows' },
  { id: 'money-out', name: 'Money Out', description: 'Cash outflows and inter-company targets' },
  { id: 'interest', name: 'Interest Paid', description: 'Interest payment records' },
  { id: 'funding', name: 'Funding / Loans', description: 'Loans and interest schedules' },
  { id: 'import', name: 'CSV Import', description: 'Validated finance imports' },
  { id: 'ledger', name: 'Vendor Ledger', description: 'Vendor balances and history' },
  { id: 'receivables', name: 'Receivables', description: 'Customer receivables, sales and collections' },
  { id: 'reports', name: 'Reports', description: 'Finance summaries, budgets and exports' },
  { id: 'bank', name: 'Bank Matching', description: 'Bank statement reconciliation' },
  { id: 'bank-statement-import', name: 'Bank Statement Import', description: 'Importing bank statement files' },
  { id: 'backup', name: 'Backup / Restore', description: 'Company data backups and TEST-to-LIVE promotion' },
  { id: 'secondary-backup', name: 'Secondary Backup', description: 'Off-site or secondary backup destination' },
  { id: 'gst', name: 'GST Filing', description: 'GST data and exports' },
  { id: 'tally-export', name: 'Tally Export', description: 'Tally export and ledger mapping' },
  { id: 'commercial-bills', name: 'Commercial Bills', description: 'Commercial bill workflows' },
  { id: 'intercompany-transfers', name: 'Inter-Company Transfers', description: 'Sending records between organizations' },
  { id: 'document-settings', name: 'Document Settings', description: 'Document layout and business details' },
  { id: 'settings', name: 'Company / TDS Settings', description: 'Company and tax settings' },
];

/** Every module id, in catalogue order — what `--features all` issues. */
export const MODULE_IDS: string[] = MODULES.map((m) => m.id);
