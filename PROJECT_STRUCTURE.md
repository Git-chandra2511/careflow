# CareFlow Project Structure

Sequenced overview of the application folders and responsibilities:

## 1. `app/` — Next.js App Router & Server Actions
- `app/layout.tsx` — Root HTML layout and theme bootstrap
- `app/globals.css` — Theme tokens, desktop/tablet/mobile responsive layout, and Beacon Mode styles
- `app/page.tsx` — Entry route rendering `CareFlowApp`
- `app/careflow-app.tsx` — Main role-aware shell, sidebar/mobile drawer, topbar, and view router
- `app/login/page.tsx` — 3-portal login screen (Patient, Staff, Admin) + New Arrival Check-In
- `app/actions/queue-actions.ts` — Server Actions for visits, queue transitions, counter controls, doctors, and simulation

## 2. `components/` — Modular UI Components
- `components/careflow/index.ts` — Sequenced barrel exports
- **Role Views:** `AdminView.tsx`, `RegistrationView.tsx`, `StaffView.tsx`, `PatientView.tsx`, `WaitingHallTvView.tsx`
- **Patient Accessibility:** `PatientJourney.tsx`, `BeaconOverlay.tsx`
- **Shell & Status:** `TopCommandStrip.tsx`, `DemoControlsDrawer.tsx`, `StatusBadge.tsx`
- `components/ui/button.tsx` — Base UI primitive

## 3. `lib/` — Queue Engine, State & Supabase Clients
- `lib/index.ts` — Sequenced barrel exports
- `lib/careflow-types.ts` — Core domain types (`Token`, `Counter`, `Doctor`, `WaitEstimate`, `SimulationResult`)
- `lib/careflow-engine.ts` — Priority sorting, wait estimation, Family-Sync, surge detection, and counterfactual simulation
- `lib/careflow-store.ts` — Local demo-mode state persistence & passcode generator
- `lib/careflow-media.ts` — SpeechSynthesis & Quiet-Zone haptic helpers
- `lib/beacon-helpers.ts` — High-Contrast Beacon Mode phase, deduplication, and placard formatting
- `lib/hooks/use-careflow-realtime.ts` — Live Supabase Realtime subscription & state sync
- `lib/supabase/` — `client.ts`, `server.ts`, `admin.ts`, `adapters.ts`, `types.ts`

## 4. `supabase/` — Sequenced Database Migrations & Seeds
- `supabase/migrations/001_initial_schema.sql` — Core tables, RPCs, RLS policies, and Realtime publication
- `supabase/migrations/002_doctors.sql` — Doctor table and visit doctor assignment columns
- `supabase/seeds/001_facility_and_departments.sql` → `005_demo_doctors.sql` — Ordered deterministic seed scripts

## 5. `tests/` — Automated Unit Tests
- `tests/careflow-engine.test.ts` — Queue sorting, wait estimation, surge detection, and simulation tests
- `tests/beacon-helpers.test.ts` — Beacon Mode phase transitions, privacy, and vibration fallback tests

## 6. `public/` — Static Assets
- App icons, hospital banner (`careflow-hospital-banner.jpg`), and placeholders
