# CareFlow — AI-Powered Hospital Queue & Patient Flow Optimization (HD-01)

**Team:** Pookie Coder (Team Leader: Chandra Kumar Choubey)  
**Problem Statement:** Tech4Society HD-01  
**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS · Supabase PostgreSQL · Supabase Realtime

---

## Overview

CareFlow synchronizes 5 OPD views in real time across multiple browser windows/devices:
1. **Registration Desk** — Idempotent visit registration, server-generated Token ID (`OPD-XXX`) & 6-char Caregiver Pass-Code (`CF-XXXX`), Family-Sync group buffering.
2. **Patient Token View** — Live queue position, ±20% rolling-duration wait estimate, Safe-Roam break window with 3-away return alert, Quiet-Zone mode, Visit Path Preview, and Caregiver Pass-Code lookup.
3. **Staff Queue Console** — Priority-ordered queue, strict state transitions (`Registered → Waiting → Called → In Service → Completed`), Grace-Window Recall, atomic cross-department routing, and counter availability controls (`Active / Paused / Unavailable`).
4. **Administrator Dashboard** — Live congestion overview, counterfactual What-If counter allocation simulator with Approve/Reject workflow, and deterministic seed replay.
5. **Waiting Hall TV Display** — Privacy-safe public board showing Token IDs and counters only (zero patient names or medical data).

> **Note:** Uses synthetic demo data only. CareFlow never diagnoses patients or assigns clinical urgency automatically.

---

## Setup Instructions

### 1. Install Dependencies
```bash
pnpm install
```

### 2. Configure Supabase (Multi-Device Realtime Mode)
1. Create a free project at [supabase.com](https://supabase.com).
2. In the Supabase SQL Editor, run:
   - `supabase/migrations/001_initial_schema.sql` (creates all 11 tables, sequences, state-machine functions, RLS policies, and Realtime publications)
   - `supabase/seeds/001_facility_and_departments.sql` (creates Northstar Medical Center, 4 departments, and 8 counters)
   - `supabase/seeds/002_normal_flow.sql` (loads the default Normal Flow scenario)
3. Copy `.env.example` to `.env.local` and fill in your project credentials:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   NEXT_PUBLIC_DEMO_MODE=false
   ```

### 3. Run the App
```bash
pnpm dev
```
Open [http://localhost:3000](http://localhost:3000) across multiple browser tabs or devices.

### Optional: Offline Demo Mode
If `.env.local` is not configured (or `NEXT_PUBLIC_DEMO_MODE=true`), CareFlow automatically runs in **Demo Mode** using `localStorage` and cross-tab `storage` events so judges can always test the full flow without external credentials.

---

## Database Schema (11 Tables)
- `facilities`, `departments`, `service_points`, `counters`
- `staff_profiles` (roles: `registration_staff`, `counter_staff`, `administrator`)
- `visits`, `queue_entries`, `token_events`
- `counter_availability_events`, `audit_log`, `simulation_runs`
