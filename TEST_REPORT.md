# CareFlow QA & Test Report (Tech4Society HD-01)

**Team:** Pookie Coder  
**Prototype Mode:** Frontend-only Next.js application (`localStorage` + in-browser deterministic engine, zero backend)  
**Test Date:** 2026-11-28

---

## 1. Architecture & Code Inspection Summary

- **Main Files:**
  - `app/careflow-app.tsx` — 5 synchronized views (`Registration Desk`, `Patient Token`, `Staff Console`, `Admin Dashboard`, `Waiting Hall TV`), Split-Screen Demo mode, Judge Demo Controls bar.
  - `lib/careflow-types.ts` — Type definitions for tokens, counters, audit entries, wait estimates, simulation results, and seeds.
  - `lib/careflow-engine.ts` — Deterministic queue ordering, rolling-duration wait estimator, state-transition validator, Family-Sync conflict detector, Surge evaluator, counterfactual What-If simulator, and 3 preset seeds.
  - `lib/careflow-store.ts` — `localStorage` persistence (`careflow_state_v1`), cross-tab `storage` event sync, and unique `CF-XXXX` pass-code generator.
  - `lib/careflow-media.ts` — `window.speechSynthesis` TV callouts (triggered only on user interaction) and `navigator.vibrate` pulse fallback for Quiet-Zone alerts.
  - `app/globals.css` — Responsive clinical teal/slate styling, print slip styles, Quiet-Zone animations, and mobile media queries.

---

## 2. Features Tested & Verified

### A. Automated Engine & TypeScript Verification (Passed)
Executed via `node --experimental-strip-types verify-engine.mts` and `pnpm exec tsc --noEmit`:
- **Token State Machine (`isValidTransition`):**
  - Verified valid transitions: `Registered → Waiting`, `Waiting → Called`, `Called → In Service`, `In Service → Completed`, `Called → Skipped`, `Skipped → Waiting`.
  - Verified invalid transitions are rejected: `Completed → Called`, `Cancelled → Waiting`, `No-Show → In Service`.
- **Deterministic Demo Scenarios (`buildSeedState`):**
  - Verified `Normal Flow`, `Sudden OPD Surge`, and `Counter Outage` produce identical, repeatable state snapshots for a given anchor timestamp.
- **Waiting-Time Estimation (`estimateWaitForToken`):**
  - Verified `< 2` completed samples (`OPD-106` at Pharmacy) triggers `"Insufficient data — wide estimate (20–40 mins)"`.
  - Verified `>= 2` completed samples (`OPD-104` at General Consultation) produces valid non-negative, non-`NaN` min–max ranges.
  - Verified pausing a counter (`CON-2`) increases the estimated wait time.
- **Priority, Grace-Window Recall & Family-Sync (`sortServiceQueue`, `getFamilySyncConflict`):**
  - Verified `Senior / Assisted` orders ahead of `Normal`.
  - Verified a recalled `Skipped` token (`OPD-304` with `graceRemaining: 2`) slots ahead of regular `Normal` FIFO tokens (`OPD-303`).
  - Verified linked family tokens (`FAM-08`) cannot be called simultaneously when another family member is `Called` or within the 10-minute call buffer.
- **Surge Alerts (`evaluateSurgeStatus`):**
  - Verified `Sudden OPD Surge` and `Counter Outage` both trigger active surge status.
- **Counterfactual What-If Simulator (`runCounterfactualSimulation`):**
  - Verified adding `CON-2` during `Sudden OPD Surge` reduces projected average wait (`deltaAvgMins < 0`).
  - Verified infeasible shifts (setting `0` counters on a service with active demand, or exceeding available physical counters) are rejected with `feasible: false`.
- **Unified Queue Display Sort (`sortActiveQueueDisplay`):**
  - Verified `In Service` / `Called` tokens appear first, followed by exact `sortServiceQueue` order.

### B. Live Dev Server Check (Passed)
- `http://localhost:3000` returned HTTP `200` (`Invoke-WebRequest`).

### C. Live Browser Click-Through & Responsive Viewport Check (Not Executed)
- **Status:** Blocked in this environment because the `chrome_devtools` MCP server could not connect to Chrome (`DevToolsActivePort` not found).
- **Impact:** Visual layout on `390x844` mobile, keyboard focus traversal, and live DOM click-through could not be executed in an automated Chrome session and should be spot-checked manually in your local browser before presenting.

---

## 3. Bugs Found & Fixed

1. **Grace-Window Recall Lost Priority on Recall (`app/careflow-app.tsx`):**
   - *Bug:* When staff clicked `Recall (Grace)` (`Skipped → Waiting`), `graceRemaining` was cleared to `null`, causing `sortServiceQueue` to place the recalled patient at the back of the FIFO queue instead of inside the 2-token grace window.
   - *Fix:* Preserved `graceRemaining` when transitioning `Skipped → Waiting`, and cleared `graceRemaining` only when the token is `Called`.
2. **What-If Simulator Allowed Unbuilt/Incompatible Counters (`app/careflow-app.tsx` & `lib/careflow-engine.ts`):**
   - *Bug:* Simulator sliders allowed `0–3` counters even though each service only has `2` compatible counters, causing a mismatch between simulated `3 ctr` and `Approve Change` (which could only activate 2).
   - *Fix:* Capped simulator sliders to `maxCompatible` (`state.counters.filter(c => c.service === svc).length`) and added a compatibility guard in `runCounterfactualSimulation`.
3. **Dead `#home` Brand Anchor (`app/careflow-app.tsx`):**
   - *Bug:* Clicking the top-left `careflow` logo jumped to `#home` without switching back to the `Registration Desk` tab.
   - *Fix:* Wired `onClick` to switch to `'desk'` cleanly.

---

## 4. Remaining Known Limitations & What Not to Show Judges

- **CareFlow Kiosk (Memory Pass + Birth Year):** Not implemented as a separate Kiosk tab with birth-year verification. **Caregiver Pass-Code Lookup** (`CF-XXXX`) in `Patient Token` View is the implemented private lookup; do not pitch a birth-year Kiosk screen to judges.
- **Cross-Device Sync:** Sync works across tabs on the *same* browser via `localStorage`, not across separate physical devices (frontend-only scope).
- **Browser QA Pending:** Automated Chrome click-through was blocked by missing `DevToolsActivePort`; do one quick manual pass on `http://localhost:3000` before stepping on stage.

---

## 5. Exact Pre-Demo Reset Instructions

1. Open `http://localhost:3000` in Chrome.
2. Click **Reset** in the **Judge Demo Controls** bar (or top bar).
3. Confirm the privacy banner reads `Seed: Normal Flow` and you are on `Registration Desk`.

---

## 6. Exact Three-Minute Judge Demo Steps

1. **0:00–0:35 — Registration & Duplicate Protection (`Registration Desk`):**
   - Select `General Consultation`, priority `Senior / Assisted`, Family-Sync `FAM-08`, and click **Register visit**.
   - Show the issued `OPD-XXX` token + `CF-XXXX` Caregiver Pass-Code. Click **Register visit** again immediately to show duplicate-submit protection.
2. **0:35–1:15 — Synchronized Call & Cross-Department Routing (`Split: Staff + TV`):**
   - Click **Split: Staff + TV** in the Judge Demo bar.
   - In **Staff Console**, click **Call** on the new token → point out **Waiting Hall TV** updating `NOW SERVING` (zero patient names/medical data) and voice callout.
   - Click **Start Service**, select `Route → Diagnostics`, and click **Complete**.
3. **1:15–1:55 — Visit Path Preview & Safe-Roam (`Patient Token`):**
   - Switch to **Patient Token** for that token → show **Visit Path Preview** (`Completed: General Consultation` → `Confirmed Next: Diagnostics`).
   - Click **Patient Surge** in the Judge Demo bar, view `OPD-204`, and show the `"3 tokens away — return now!"` Safe-Roam alert + **Quiet-Zone Mode**.
4. **1:55–2:35 — Counter Outage & What-If Simulator (`Admin Dashboard`):**
   - Click **Counter Unavailable**, open **Admin Dashboard**, and show the `OPD Surge Alert` and `DIA-1/DIA-2: Unavailable` pills.
   - Slide `Diagnostics` to `2/2 ctr`, click **Run Deterministic Simulation**, show Baseline vs. Candidate Avg/P90 wait, and click **Approve Change**.
5. **2:35–3:00 — Audit & Privacy Wrap-Up:**
   - Point out the chronological **Audit Trail** and remind judges that all data is 100% synthetic and client-side.

---

## 7. Supabase Multi-Device Upgrade Verification (2026-11-28)

### Implemented Components
- **PostgreSQL Schema (`supabase/migrations/001_initial_schema.sql`):** 11 tables (`facilities`, `departments`, `service_points`, `counters`, `staff_profiles`, `visits`, `queue_entries`, `token_events`, `counter_availability_events`, `audit_log`, `simulation_runs`), server-side `generate_token_id()` and `generate_passcode()` functions, `transition_visit_status()` state-machine guard, RLS policies, and `supabase_realtime` publication.
- **Seed Scripts (`supabase/seeds/`):** `001_facility_and_departments.sql`, `002_normal_flow.sql`, `003_sudden_opd_surge.sql`, `004_counter_outage.sql`.
- **Server Actions (`app/actions/queue-actions.ts`):** Idempotent registration (`idempotency_key`), server-enforced state transitions, Family-Sync conflict checks, atomic cross-department routing (`queue_entries`), counter availability updates, simulation persistence, deterministic seed replay, and privacy-safe caregiver pass-code lookup.
- **Realtime Hook (`lib/hooks/use-careflow-realtime.ts`):** Live Postgres Changes subscription on `visits`, `counters`, and `audit_log` with automatic offline **Demo Mode** (`localStorage`) fallback when `.env.local` is unconfigured.
- **Staff Auth (`app/login/page.tsx`):** Supabase email/password sign-in supporting `registration_staff`, `counter_staff`, and `administrator` roles.

### Build & Typecheck Verification (Passed)
- `pnpm exec tsc --noEmit` — **0 errors**
- `pnpm run build` — **Passed** (Next.js 16.4.6 Turbopack; routes `/`, `/_not-found`, `/login`)
- **Live Supabase Multi-Tab Test:** Pending user's Supabase project credentials in `.env.local` (not present in workspace).

---

## 8. Live Supabase Integration Test Results (2026-11-28)

Executed against the live development Supabase project (`verify-supabase-live.mts`, exit code 0):

1. **Schema, Grants & Initial Seed:** Verified `Northstar Medical Center`, 8 counters, and `Normal Flow` visits (`OPD-104`–`OPD-109`) in PostgreSQL. Fixed fresh-project `42501` permissions by adding explicit `GRANT` statements to `001_initial_schema.sql`.
  2. **Staff Accounts & Roles:** Created and verified 3 synthetic test accounts in `auth.users` and `staff_profiles`:
    - `reg@careflow.test` (`registration_staff`)
    - `staff@careflow.test` (`counter_staff`)
    - `admin@careflow.test` (`administrator`)
3. **Authorization & Privacy (RLS):** Confirmed `anon` key receives `0` rows from `visits` and `audit_log`, and `anon` `INSERT` into `visits` is rejected by RLS. Confirmed `public_queue_snapshot` exposes zero `passcode` or `family_group` columns, and `lookup_visit_by_passcode('CF-892K')` safely returns `OPD-104`.
4. **Realtime Multi-Session Sync:** Independent `anonB` client subscribed to `public_queue_snapshot` and `counters` received both `counterUpdate=true` and `INSERT` for `OPD-111` (`CF-ZQ4C`) without polling or `localStorage`.
5. **Duplicate & Concurrency Protection:** Duplicate `idempotency_key` registration was rejected; two simultaneous `atomic_call_visit` calls on `OPD-111` serialized cleanly (1 succeeded, 1 blocked with concurrency conflict).
6. **Lifecycle Verification:** Verified `Waiting → Called → Skipped (grace_remaining=2) → Waiting (Recall) → Called` against live PostgreSQL, then cleaned up test rows so `Normal Flow` remains intact.
7. **Remaining Limitations:**
   - Automated browser click-through across two physical devices (e.g. laptop + phone) was not executed by this headless environment; `anonA` vs `anonB` independent Supabase Realtime clients verified cross-session sync programmatically.
   - `Next.js` Server Action role guards (`requireStaffRole`) were verified via TypeScript & production build; interactive `/login` sign-in in your local browser should be spot-checked before presenting.
