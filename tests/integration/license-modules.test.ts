/**
 * v2.12.4 — the licence module catalogue must cover every module the middleware enforces.
 *
 * The defect: `middleware.ts` gates `/api/transfers` on `intercompany-transfers`, `/api/money-out`
 * on `money-out`, and likewise `tally-export`, `bank-statement-import`, `secondary-backup` and
 * `party-aliases` — but none of those six appeared in the licence catalogue the Licence Management
 * screen showed and the issuer copied into `--features`. A licence issued from that list looked
 * complete and silently refused those modules, with nothing on screen to say why.
 *
 * These tests use real signed tokens against the real middleware: a licence carrying every
 * catalogue module opens them, and one missing a module still locks it — the gate is not weakened.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import * as app from '../helpers/app';
import { MODULE_IDS, MODULES } from '../../lib/modules';

/** Sign a licence for this organization carrying exactly the given features. */
function licence(companyId: number, features: string[]) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  process.env.SOLIVY_TEST_LICENSE_PUBLIC_KEY = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const payload = { product: 'SOLIVY_FINANCE', licenseId: 'modules-test', customer: 'Test', companyIds: [companyId], edition: 'professional', features, issuedAt: new Date(Date.now() - 1000).toISOString(), perpetual: true, expiresAt: null };
  const part = Buffer.from(JSON.stringify(payload)).toString('base64url');
  process.env.SOLIVY_LICENSE_ENFORCEMENT = 'required';
  process.env.SOLIVY_LICENSE_TOKEN = `${part}.${crypto.sign(null, Buffer.from(part), privateKey).toString('base64url')}`;
}
const clearLicence = () => { delete process.env.SOLIVY_LICENSE_ENFORCEMENT; delete process.env.SOLIVY_LICENSE_TOKEN; };

/** The six that were missing, with a route each so the gate is exercised, not just the list. */
const PREVIOUSLY_MISSING: Array<[string, string]> = [
  ['intercompany-transfers', '/api/transfers'],
  ['money-out', '/api/money-out'],
  ['tally-export', '/api/tally-export'],
  ['bank-statement-import', '/api/bank-statement-import'],
  ['secondary-backup', '/api/secondary-backup'],
  ['party-aliases', '/api/party-aliases'],
];

test('the six modules the middleware enforced but the catalogue omitted are now listed', () => {
  for (const [id] of PREVIOUSLY_MISSING) {
    assert.ok(MODULE_IDS.includes(id), `${id} is a licensable module`);
    const m = MODULES.find((x) => x.id === id)!;
    assert.ok(m.name && m.description, `${id} is described for the Licence Management screen`);
  }
  assert.equal(new Set(MODULE_IDS).size, MODULE_IDS.length, 'no duplicates');
});

test('a licence carrying every catalogue module opens the routes that were silently locked', async () => {
  const s = await app.adminSession('LIVE');
  licence(s.companyId, [...MODULE_IDS]);
  try {
    for (const [id, route] of PREVIOUSLY_MISSING) {
      const r = await app.call(route, { cookie: s.cookie, method: 'GET' });
      assert.notEqual(r.status, 403, `${route} must not be locked when ${id} is licensed: ${r.text.slice(0, 160)}`);
      assert.notEqual(r.json?.code, 'LICENSE_FEATURE_LOCKED', `${route} reported a locked module while ${id} was licensed`);
    }
  } finally { clearLicence(); }
});

test('the licence issued from the old 20-module list locked six modules — the reported defect', async () => {
  const s = await app.adminSession('LIVE');
  // Exactly what the Licence Management screen used to print.
  licence(s.companyId, ['core', 'dashboard', 'accounts', 'account-movements', 'parties', 'purchase', 'payments', 'money-in', 'interest', 'funding', 'import', 'ledger', 'receivables', 'reports', 'bank', 'backup', 'gst', 'commercial-bills', 'document-settings', 'settings']);
  try {
    const locked: string[] = [];
    for (const [id, route] of PREVIOUSLY_MISSING) {
      const r = await app.call(route, { cookie: s.cookie, method: 'GET' });
      if (r.status === 403 && r.json?.code === 'LICENSE_FEATURE_LOCKED') locked.push(id);
    }
    assert.deepEqual(locked.sort(), PREVIOUSLY_MISSING.map(([id]) => id).sort(), 'all six were refused by that licence');
  } finally { clearLicence(); }
});

test('the gate is not weakened: a module left out of a licence is still locked', async () => {
  const s = await app.adminSession('LIVE');
  licence(s.companyId, MODULE_IDS.filter((m) => m !== 'intercompany-transfers'));
  try {
    const r = await app.call('/api/transfers', { cookie: s.cookie, method: 'GET' });
    assert.equal(r.status, 403, 'an unlicensed module stays locked');
    assert.equal(r.json.code, 'LICENSE_FEATURE_LOCKED');
    // And everything else on the licence still works.
    assert.notEqual((await app.call('/api/money-out', { cookie: s.cookie, method: 'GET' })).status, 403);
  } finally { clearLicence(); }
});

test('the licence status screen reports every module, and which are included', async () => {
  const s = await app.adminSession('LIVE');
  licence(s.companyId, ['core', 'dashboard']);
  try {
    const r = app.expectOk(await app.call('/api/license/status', { cookie: s.cookie, method: 'GET' }));
    assert.equal(r.moduleCatalog.length, MODULE_IDS.length, 'the catalogue the screen renders lists every module');
    const org = r.organizations.find((o: any) => Number(o.companyId) === s.companyId);
    assert.ok(org, 'this organization is reported');
    assert.equal(org.modules.length, MODULE_IDS.length, 'every module is listed, included or not');
    const byId = Object.fromEntries(org.modules.map((m: any) => [m.id, m.included]));
    assert.equal(byId['core'], true);
    assert.equal(byId['intercompany-transfers'], false, 'and an excluded module is shown as excluded, not hidden');
    assert.equal(byId['money-out'], false);
  } finally { clearLicence(); }
});

test('a wildcard licence still includes everything, including modules added later', async () => {
  const s = await app.adminSession('LIVE');
  licence(s.companyId, ['*']);
  try {
    const r = app.expectOk(await app.call('/api/license/status', { cookie: s.cookie, method: 'GET' }));
    const org = r.organizations.find((o: any) => Number(o.companyId) === s.companyId);
    assert.ok(org.modules.every((m: any) => m.included), 'every module is included under a wildcard');
    assert.notEqual((await app.call('/api/transfers', { cookie: s.cookie, method: 'GET' })).status, 403);
  } finally { clearLicence(); }
});
