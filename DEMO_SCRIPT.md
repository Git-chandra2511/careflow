# CareFlow — Three-Minute Judge Demo Script (HD-01)

**Team:** Pookie Coder · **Leader:** Chandra Kumar Choubey

---

## Setup Before Presenting (15 seconds)
1. Open **two browser windows** side-by-side (or use **Split Demo** in the top bar):
   - Window A: **Registration Desk / Staff Console**
   - Window B: **Waiting Hall TV / Patient Token View**
2. Click **Reset** in the Judge Demo Bar to load the deterministic **Normal Flow** seed.

---

## Minute 1 — Registration & Multi-Device Sync (0:00 – 1:00)
1. On **Registration Desk**, select **General Consultation**, Priority **Normal**, Family-Sync Group `FAM-08`.
2. Click **Register visit**.
   - Point out the server-generated Token ID (`OPD-110`) and 6-char Caregiver Pass-Code (`CF-XXXX`).
   - Point out that **Window B (Waiting Hall TV & Staff Console)** updates immediately without refreshing.
3. Switch Window B to **Patient Token** and enter the Pass-Code in **Caregiver Pass-Code Lookup**.
   - Highlight: zero patient names or medical details exposed.

---

## Minute 2 — Staff Call, Safe-Roam & Atomic Routing (1:00 – 2:00)
1. On **Staff Console**, show `OPD-110` in the General Consultation queue.
2. Click **Call** → **Start Service**.
   - Point out the **Waiting Hall TV** updating `NOW SERVING` + voice announcement.
3. Select **Route → Diagnostics** in the dropdown and click **Complete**.
   - Switch to **Patient Token** → **Visit Path Preview** now shows:
     - `General Consultation` (Completed)
     - `Diagnostics` (Current · Waiting)
     - Next department (`Pending staff confirmation`) — proving single-active-queue enforcement and staff-confirmed routing.

---

## Minute 3 — Surge, Counter Outage & What-If Simulator (2:00 – 3:00)
1. Click **Patient Surge** in the **Judge Demo Controls** bar.
   - Show the Surge Alert banner and **OPD-204** with the **Safe-Roam** amber badge.
2. Open **Admin Dashboard** → **What-If Counter Allocation**:
   - Move `General Consultation` slider from `1` to `2` counters.
   - Click **Run Deterministic Simulation** → compare Baseline vs. Candidate Avg/P90 wait.
   - Click **Approve Change** → `CON-2` turns Active everywhere and downstream wait estimates drop immediately across all views.
3. Close with: *"CareFlow synchronizes all 5 OPD views in real time on Supabase PostgreSQL + Realtime, with zero clinical diagnosis automation and privacy-safe public screens."*
