# SOLIVY Finance v2.12.4 — the licence module list was incomplete

Baseline: v2.12.3. No schema change, no new API route, no new network call, no sync change, no
change to any financial calculation. The licence gate itself is unchanged and is not weakened.

## 1. What was wrong

The `--features` list on the Licence Management screen — the one copied into `license-tool.cjs` —
named **20** modules. The application enforces **26**. Six modules the middleware gates were absent
from the catalogue entirely:

| Module | Gated route | What a licence from the old list did |
|---|---|---|
| `money-out` | `/api/money-out`, `/api/intercompany-targets` | Money Out refused |
| `intercompany-transfers` | `/api/transfers` | Inter-company transfers refused |
| `tally-export` | `/api/tally-export`, `/api/tally-mapping` | Tally export refused |
| `bank-statement-import` | `/api/bank-statement-import` | Statement import refused |
| `secondary-backup` | `/api/secondary-backup` | Secondary backup refused |
| `party-aliases` | `/api/party-aliases` | Party aliases refused |

So a licence issued with that list looked complete and silently refused six modules with
`403 LICENSE_FEATURE_LOCKED` — and because the catalogue drove the Licence Management screen too,
those modules were not even listed there, so neither the customer nor the issuer could see what was
missing. A test reproduces exactly that: the old 20-module list locks all six.

The cause was two hand-maintained lists: `requiredFeatureForPath` in `middleware.ts` and a private
`MODULES` array in `app/api/license/status/route.ts`. They drifted as modules were added.

## 2. What it does now

**One catalogue.** `lib/modules.ts` holds the 26 licensable modules with their names and
descriptions. The Licence Management screen and `license-tool.cjs` both read it.

**`--features all`.** The tool expands it to every module id and writes them out, so the token lists
each one by name and the screen shows exactly what was granted:

```
node scripts/license-tool.cjs issue --private-key "C:\SOLIVY-Keys\private.pem" ^
  --customer "Customer Legal Name" --company-ids 6 --perpetual --edition professional ^
  --features all --out .\customer-perpetual-license.txt
```

`node scripts/license-tool.cjs modules` prints the list. `--features '*'` remains a wildcard that
also covers modules added in a later version. A comma-separated subset still works for a limited
plan.

**An unknown module id is refused.** `--features core,moneyout` used to be written into the token
and silently disabled Money Out; it now exits with the known list instead of issuing a bad licence.

**The tool says what it left out.** Every issue prints the modules included and, when not a
wildcard, the ones that are not.

**They cannot drift again.** `scripts/check-license-modules.cjs` (13 invariants, wired into the
check scripts) fails the build if the middleware enforces a key the catalogue does not list, or the
catalogue lists something neither gated nor navigable.

### Not changed

- **The gate is not weakened.** A module left out of a licence is still refused — asserted.
- **No module is granted by this release.** Existing tokens are unaffected; a feature absent from a
  token has always meant "not licensed". Customers who should have the six modules need a re-issued
  token.
- `sauda`, `godowns`, `profile`, `sync` and `license` are navigation screens with no licence gate of
  their own (their routes fall back to `core`). They are deliberately **not** listed as licensable
  modules, because listing a module that enforces nothing would misrepresent what was sold.
- One small addition: the licence **status** route now honours the test-only public key override
  that `middleware.ts` already had, guarded identically by `NODE_ENV === 'test'`, so the module list
  the screen reports can be verified against a synthetic licence. Production trusts only the
  production key, and a source check holds that in both files. This route is read-only and grants
  nothing; middleware remains the gate.

## 3. Verification

Evidence: `docs/verification/test-run-2026-11-13-v2.12.4.txt`.

| | Result |
|---|---|
| Typecheck | **PASS** — 0 errors |
| Offline suite (SQLite) | **PASS** — 200/200 run, 0 failures, 15 skipped (below) |
| Online suite (real PostgreSQL 16.15) | **PASS** — 59/59 |
| Browser suite (Chromium) | **PASS** — 22/22 |
| Source invariants | **PASS** — 23 scripts, including `check-license-modules.cjs` 13/13 |
| Licence tool self-test | **PASS** — Ed25519 time-limited and perpetual sign/verify |
| The six omitted modules are now listed, named and described | **PASS** |
| A licence carrying every module opens all six routes | **PASS** — against the real middleware, with a real signed token |
| **The reported defect reproduced**: the old 20-module list locks all six | **PASS** |
| A module left out of a licence is still locked | **PASS** — `/api/transfers` 403 `LICENSE_FEATURE_LOCKED` while the rest of the licence works |
| The screen reports all 26 and marks exclusions rather than hiding them | **PASS** |
| A wildcard licence includes everything | **PASS** |
| `--features all` issues 26 of 26 | **PASS** — token decoded and counted |
| An unknown module id is refused, not issued | **PASS** — exit 2, known list printed |
| The test-key override is test-only in both verifiers | **PASS** — source check |
| `next build`, `next lint` | **NOT VERIFIED** — the npm registry is unreachable here, so Next.js 15.5.27 is not installed |
| Neon | **NOT VERIFIED** — the online suite runs on a local PostgreSQL 16.15 |
| Windows client activation (`client-config.json`, launcher restart) | **NOT VERIFIED** — no Windows machine |
| Whether each customer's existing token should be re-issued | **YOUR DECISION** — nothing was re-issued; tokens are yours to sign |

## 4. Changed files

- `lib/modules.ts` — **new**: the 26-module catalogue.
- `app/api/license/status/route.ts` — uses the shared catalogue; test-only key override matching
  the middleware's.
- `scripts/license-tool.cjs` — reads the catalogue; `modules` command; `--features all`; unknown ids
  refused; reports what was and was not included.
- `app/components/LicenseManagement.tsx` — both example commands use `--features all`, with a note
  on `all`, `*`, subsets and the `modules` command.
- `scripts/check-license-modules.cjs` — **new**, 13 invariants.
- `tests/integration/license-modules.test.ts` — **new**, 6 tests.
- `package.json` (version, `check:license-modules`), `CHANGELOG.md`, `WORKLOG.md`,
  `ARCHITECTURE.md`, `RELEASE-STATUS.md`, this file.

## 5. What to do for existing customers

Any customer who should have Money Out, inter-company transfers, Tally export, bank-statement
import, secondary backup or party aliases needs a **re-issued token** — the modules were never in
their licence. Re-issue with `--features all` (or the subset they bought), install the new token,
restart, and confirm on the Licence Management screen that all 26 modules show as included.
