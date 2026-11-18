#!/usr/bin/env node
/**
 * v2.12.4 — the licence module catalogue must cover every feature the middleware enforces.
 *
 * `middleware.ts` refuses a request when the license token does not carry the feature key its path
 * maps to. `lib/modules.ts` is what the Licence Management screen shows and what `license-tool.cjs`
 * issues from. When a key existed in the first and not the second — as `money-out`,
 * `intercompany-transfers`, `tally-export`, `bank-statement-import`, `secondary-backup` and
 * `party-aliases` did — a licence issued from the catalogue looked complete and silently refused
 * those modules, with nothing on screen to say why.
 *
 * This check fails the build if that gap reappears in either direction.
 */
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const middleware = read('middleware.ts');
const modulesSrc = read('lib/modules.ts');
const tool = read('scripts/license-tool.cjs');
const status = read('app/api/license/status/route.ts');
const users = read('app/api/users/route.ts');

// Navigation modules a user can be granted. A catalogue entry that no API path gates must at least
// be a real screen (commercial bills are rendered from purchase data and have no route of their
// own); `transfers` is the menu id for the `intercompany-transfers` feature.
const menuIds = (users.match(/DEFAULT_MENU_IDS=\[([^\]]*)\]/) || [, ''])[1].split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
const navigable = new Set([...menuIds, 'intercompany-transfers', 'core']);

const catalogue = [...modulesSrc.matchAll(/\{\s*id:\s*'([a-z0-9-]+)'/g)].map((m) => m[1]);

// Every feature key the middleware's path table maps to, plus its fallback.
const rules = middleware.slice(middleware.indexOf('function requiredFeatureForPath'), middleware.indexOf('function licenseFeatureAllowed'));
const enforced = [...new Set([...rules.matchAll(/\['\/api[^']*','([a-z0-9-]+)'\]/g)].map((m) => m[1]).concat(['core']))];

const checks = [
  ['the module catalogue is readable and non-trivial', catalogue.length >= 20],
  ['no duplicate module ids', new Set(catalogue).size === catalogue.length],
  ['every feature the middleware enforces is a licensable module',
    enforced.every((f) => catalogue.includes(f)),
    () => `missing from lib/modules.ts: ${enforced.filter((f) => !catalogue.includes(f)).join(', ')}`],
  ['every licensable module is a real module — gated by an API path or a navigation screen',
    catalogue.every((m) => enforced.includes(m) || navigable.has(m)),
    () => `listed but neither enforced nor navigable: ${catalogue.filter((m) => !enforced.includes(m) && !navigable.has(m)).join(', ')}`],
  ['the navigation ids were read, so the check above is not vacuous', menuIds.length >= 20],
  ['the licence status route uses the shared catalogue, not its own copy',
    /from '\.\.\/\.\.\/\.\.\/\.\.\/lib\/modules'/.test(status) && !/^const MODULES = \[/m.test(status)],
  ['the licence tool reads the shared catalogue', /lib','modules\.ts'/.test(tool)],
  ['the licence tool refuses an unknown module id', /Unknown module id\(s\)/.test(tool)],
  ['--features all issues every module', /asked\[0\]\.toLowerCase\(\)==='all'\?\[\.\.\.MODULE_IDS\]/.test(tool)],
  ['the wildcard is still honoured', /features\.includes\('\*'\)/.test(middleware) && /f!=='\*'/.test(tool)],
  ['a licence tool run reports what it did not include', /NOT included/.test(tool)],
  // The only key override in either verifier must be test-only; production trusts one key.
  ['the licence key override is test-only in the middleware gate',
    /process\.env\.NODE_ENV === 'test' && process\.env\.SOLIVY_TEST_LICENSE_PUBLIC_KEY/.test(middleware)],
  ['the licence key override is test-only in the status route',
    /process\.env\.NODE_ENV === 'test' && process\.env\.SOLIVY_TEST_LICENSE_PUBLIC_KEY/.test(status)
      && (status.match(/SOLIVY_TEST_LICENSE_PUBLIC_KEY/g) || []).length === 1],
];

let failed = 0;
for (const [name, ok, detail] of checks) {
  if (ok) console.log(`PASS ${name}`);
  else { failed++; console.error(`FAIL ${name}${detail ? ` — ${detail()}` : ''}`); }
}
console.log(`License module checks: ${checks.length - failed}/${checks.length} passed (${catalogue.length} modules, ${enforced.length} enforced, ${menuIds.length} navigation ids)`);
process.exit(failed ? 1 : 0);
