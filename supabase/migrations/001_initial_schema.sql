-- CareFlow: Complete Fresh-Project Database Schema
-- HD-01 — AI-Powered Hospital Queue and Patient Flow Optimization
-- Team Pookie Coder (Leader: Chandra Kumar Choubey)

-- ============================================================
-- 1. FACILITIES
-- ============================================================
CREATE TABLE IF NOT EXISTS facilities (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT NOT NULL,
  address     TEXT DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 2. DEPARTMENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS departments (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id     UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  display_order   INT NOT NULL DEFAULT 0,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (facility_id, name)
);

-- ============================================================
-- 3. SERVICE_POINTS
-- ============================================================
CREATE TABLE IF NOT EXISTS service_points (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  department_id   UUID NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name            TEXT NOT NULL,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 4. COUNTERS
-- ============================================================
DO $$ BEGIN
  CREATE TYPE counter_status AS ENUM ('Active', 'Paused', 'Unavailable');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS counters (
  id                  TEXT PRIMARY KEY,
  service_point_id    UUID REFERENCES service_points(id) ON DELETE SET NULL,
  department_name     TEXT NOT NULL,
  name                TEXT NOT NULL,
  status              counter_status NOT NULL DEFAULT 'Active',
  current_visit_id    UUID,
  completed_durations DOUBLE PRECISION[] NOT NULL DEFAULT '{}',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 5. STAFF_PROFILES
-- ============================================================
DO $$ BEGIN
  CREATE TYPE staff_role AS ENUM ('registration_staff', 'counter_staff', 'administrator');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS staff_profiles (
  id                  UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  facility_id         UUID NOT NULL DEFAULT '00000000-0000-0000-0000-000000000001' REFERENCES facilities(id) ON DELETE CASCADE,
  role                staff_role NOT NULL DEFAULT 'counter_staff',
  display_name        TEXT NOT NULL DEFAULT 'Staff',
  assigned_counter_id TEXT REFERENCES counters(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 6. VISITS (tokens — private operational table)
-- ============================================================
DO $$ BEGIN
  CREATE TYPE token_status AS ENUM (
    'Registered', 'Waiting', 'Called', 'In Service',
    'Completed', 'Skipped', 'No-Show', 'Cancelled'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE priority_tier AS ENUM ('Normal', 'Senior / Assisted', 'Staff-flagged urgent');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS visits (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id               UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  token_id                  TEXT NOT NULL UNIQUE,
  passcode                  TEXT NOT NULL UNIQUE,
  department_name           TEXT NOT NULL,
  priority                  priority_tier NOT NULL DEFAULT 'Normal',
  family_group              TEXT DEFAULT '',
  status                    token_status NOT NULL DEFAULT 'Registered',
  stepping_out              BOOLEAN NOT NULL DEFAULT FALSE,
  stepping_out_at           TIMESTAMPTZ,
  grace_remaining           INT,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  called_at                 TIMESTAMPTZ,
  service_started_at        TIMESTAMPTZ,
  completed_at              TIMESTAMPTZ,
  counter_id                TEXT REFERENCES counters(id) ON DELETE SET NULL,
  family_offset_min         INT NOT NULL DEFAULT 0,
  completed_departments     TEXT[] NOT NULL DEFAULT '{}',
  confirmed_next_department TEXT,
  idempotency_key           TEXT UNIQUE
);

DO $$ BEGIN
  ALTER TABLE counters
    ADD CONSTRAINT fk_counters_current_visit
    FOREIGN KEY (current_visit_id) REFERENCES visits(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ============================================================
-- 7. PUBLIC_QUEUE_SNAPSHOT (privacy-safe Realtime table for TV & Kiosk)
-- Excludes passcode, family_group, and idempotency_key.
-- Maintained automatically by trigger on visits.
-- ============================================================
CREATE TABLE IF NOT EXISTS public_queue_snapshot (
  id                        UUID PRIMARY KEY,
  token_id                  TEXT NOT NULL UNIQUE,
  department_name           TEXT NOT NULL,
  priority                  priority_tier NOT NULL,
  status                    token_status NOT NULL,
  stepping_out              BOOLEAN NOT NULL DEFAULT FALSE,
  grace_remaining           INT,
  created_at                TIMESTAMPTZ NOT NULL,
  updated_at                TIMESTAMPTZ NOT NULL,
  called_at                 TIMESTAMPTZ,
  service_started_at        TIMESTAMPTZ,
  completed_at              TIMESTAMPTZ,
  counter_id                TEXT,
  family_offset_min         INT NOT NULL DEFAULT 0,
  completed_departments     TEXT[] NOT NULL DEFAULT '{}',
  confirmed_next_department TEXT
);

CREATE OR REPLACE FUNCTION sync_public_queue_snapshot()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (TG_OP = 'DELETE') THEN
    DELETE FROM public_queue_snapshot WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  INSERT INTO public_queue_snapshot (
    id, token_id, department_name, priority, status, stepping_out,
    grace_remaining, created_at, updated_at, called_at, service_started_at,
    completed_at, counter_id, family_offset_min, completed_departments,
    confirmed_next_department
  ) VALUES (
    NEW.id, NEW.token_id, NEW.department_name, NEW.priority, NEW.status, NEW.stepping_out,
    NEW.grace_remaining, NEW.created_at, NEW.updated_at, NEW.called_at, NEW.service_started_at,
    NEW.completed_at, NEW.counter_id, NEW.family_offset_min, NEW.completed_departments,
    NEW.confirmed_next_department
  )
  ON CONFLICT (id) DO UPDATE SET
    token_id = EXCLUDED.token_id,
    department_name = EXCLUDED.department_name,
    priority = EXCLUDED.priority,
    status = EXCLUDED.status,
    stepping_out = EXCLUDED.stepping_out,
    grace_remaining = EXCLUDED.grace_remaining,
    updated_at = EXCLUDED.updated_at,
    called_at = EXCLUDED.called_at,
    service_started_at = EXCLUDED.service_started_at,
    completed_at = EXCLUDED.completed_at,
    counter_id = EXCLUDED.counter_id,
    family_offset_min = EXCLUDED.family_offset_min,
    completed_departments = EXCLUDED.completed_departments,
    confirmed_next_department = EXCLUDED.confirmed_next_department;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_public_queue_snapshot ON visits;
CREATE TRIGGER trg_sync_public_queue_snapshot
  AFTER INSERT OR UPDATE OR DELETE ON visits
  FOR EACH ROW EXECUTE FUNCTION sync_public_queue_snapshot();

-- ============================================================
-- 8. QUEUE_ENTRIES
-- ============================================================
CREATE TABLE IF NOT EXISTS queue_entries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id        UUID NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  department_name TEXT NOT NULL,
  position        INT NOT NULL DEFAULT 0,
  entered_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_queue_entries_active
  ON queue_entries(department_name) WHERE left_at IS NULL;

-- ============================================================
-- 9. TOKEN_EVENTS (immutable append-only audit of status changes)
-- ============================================================
CREATE TABLE IF NOT EXISTS token_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  visit_id    UUID NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  from_status token_status,
  to_status   token_status NOT NULL,
  actor_id    UUID,
  counter_id  TEXT,
  detail      TEXT DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_token_events_visit ON token_events(visit_id, created_at);

-- ============================================================
-- 10. COUNTER_AVAILABILITY_EVENTS
-- ============================================================
CREATE TABLE IF NOT EXISTS counter_availability_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  counter_id      TEXT NOT NULL REFERENCES counters(id) ON DELETE CASCADE,
  from_status     counter_status,
  to_status       counter_status NOT NULL,
  actor_id        UUID,
  reason          TEXT DEFAULT '',
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- 11. AUDIT_LOG
-- ============================================================
CREATE TABLE IF NOT EXISTS audit_log (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id UUID REFERENCES facilities(id) ON DELETE SET NULL,
  actor       TEXT NOT NULL DEFAULT 'System',
  action      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  kind        TEXT NOT NULL DEFAULT 'info',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_created ON audit_log(created_at DESC);

-- ============================================================
-- 12. SIMULATION_RUNS
-- ============================================================
CREATE TABLE IF NOT EXISTS simulation_runs (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id       UUID REFERENCES facilities(id) ON DELETE SET NULL,
  actor_id          UUID,
  baseline_metrics  JSONB NOT NULL DEFAULT '{}',
  candidate_metrics JSONB NOT NULL DEFAULT '{}',
  candidate_counts  JSONB NOT NULL DEFAULT '{}',
  feasible          BOOLEAN NOT NULL DEFAULT FALSE,
  approved          BOOLEAN,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- SEQUENCES & HELPER FUNCTIONS
-- ============================================================
CREATE SEQUENCE IF NOT EXISTS token_id_seq START 110;

CREATE OR REPLACE FUNCTION generate_token_id()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  next_val INT;
BEGIN
  next_val := nextval('token_id_seq');
  RETURN 'OPD-' || next_val;
END;
$$;

CREATE OR REPLACE FUNCTION generate_passcode()
RETURNS TEXT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result TEXT;
  i INT;
  attempt INT := 0;
BEGIN
  LOOP
    result := 'CF-';
    FOR i IN 1..4 LOOP
      result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM visits WHERE passcode = result) THEN
      RETURN result;
    END IF;
    attempt := attempt + 1;
    IF attempt > 50 THEN
      RETURN 'CF-' || upper(substr(md5(random()::text), 1, 4));
    END IF;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION is_valid_transition(from_st token_status, to_st token_status)
RETURNS BOOLEAN LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RETURN CASE from_st
    WHEN 'Registered' THEN to_st IN ('Waiting', 'Called', 'Cancelled')
    WHEN 'Waiting'    THEN to_st IN ('Called', 'Skipped', 'Cancelled')
    WHEN 'Called'     THEN to_st IN ('In Service', 'Skipped', 'No-Show', 'Cancelled')
    WHEN 'In Service' THEN to_st IN ('Completed', 'Cancelled')
    WHEN 'Skipped'    THEN to_st IN ('Waiting', 'No-Show', 'Cancelled')
    ELSE FALSE
  END;
END;
$$;

-- Atomic concurrency-safe Call function (prevents double-assignment or lost updates)
CREATE OR REPLACE FUNCTION atomic_call_visit(
  p_token_id TEXT,
  p_actor_id UUID DEFAULT NULL
)
RETURNS TABLE (
  visit_uuid UUID,
  assigned_counter_id TEXT,
  assigned_counter_name TEXT,
  department_name TEXT
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v visits;
  c counters;
BEGIN
  SELECT * INTO v FROM visits WHERE token_id = p_token_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Token % not found', p_token_id;
  END IF;

  IF v.status NOT IN ('Registered', 'Waiting') THEN
    RAISE EXCEPTION 'Concurrency conflict: % is already %', p_token_id, v.status;
  END IF;

  SELECT * INTO c FROM counters
  WHERE counters.department_name = v.department_name
    AND counters.status = 'Active'
    AND counters.current_visit_id IS NULL
  ORDER BY counters.id
  LIMIT 1
  FOR UPDATE SKIP LOCKED;

  IF NOT FOUND THEN
    SELECT * INTO c FROM counters
    WHERE counters.department_name = v.department_name
      AND counters.status = 'Active'
    ORDER BY counters.id
    LIMIT 1
    FOR UPDATE;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No Active counter available at %', v.department_name;
  END IF;

  UPDATE counters
  SET current_visit_id = v.id, updated_at = now()
  WHERE id = c.id;

  UPDATE visits
  SET
    status = 'Called',
    stepping_out = FALSE,
    grace_remaining = NULL,
    updated_at = now(),
    called_at = now(),
    counter_id = c.id
  WHERE id = v.id;

  INSERT INTO token_events (visit_id, from_status, to_status, actor_id, counter_id, detail)
  VALUES (v.id, v.status, 'Called', p_actor_id, c.id, v.token_id || ' called to ' || c.name);

  RETURN QUERY SELECT v.id, c.id, c.name, v.department_name;
END;
$$;

-- Privacy-safe Caregiver Pass-Code lookup RPC
CREATE OR REPLACE FUNCTION lookup_visit_by_passcode(p_query TEXT)
RETURNS TABLE (
  token_id TEXT,
  passcode TEXT,
  department_name TEXT,
  priority priority_tier,
  status token_status,
  stepping_out BOOLEAN,
  grace_remaining INT,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  called_at TIMESTAMPTZ,
  counter_id TEXT,
  completed_departments TEXT[],
  confirmed_next_department TEXT
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT
    v.token_id, v.passcode, v.department_name, v.priority, v.status,
    v.stepping_out, v.grace_remaining, v.created_at, v.updated_at,
    v.called_at, v.counter_id, v.completed_departments, v.confirmed_next_department
  FROM visits v
  WHERE upper(trim(p_query)) IN (upper(v.passcode), upper(v.token_id))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION lookup_visit_by_passcode(TEXT) TO anon, authenticated;

-- ============================================================
-- ROW LEVEL SECURITY POLICIES (Strict Privacy + Role Scoping)
-- ============================================================
ALTER TABLE facilities ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE service_points ENABLE ROW LEVEL SECURITY;
ALTER TABLE staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE visits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public_queue_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE queue_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE token_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE counter_availability_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE simulation_runs ENABLE ROW LEVEL SECURITY;

-- Public read-only access to non-PII tables needed for TV & Patient views
DROP POLICY IF EXISTS "public_read_facilities" ON facilities;
CREATE POLICY "public_read_facilities" ON facilities FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public_read_departments" ON departments;
CREATE POLICY "public_read_departments" ON departments FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public_read_counters" ON counters;
CREATE POLICY "public_read_counters" ON counters FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "public_read_queue_snapshot" ON public_queue_snapshot;
CREATE POLICY "public_read_queue_snapshot" ON public_queue_snapshot FOR SELECT TO anon, authenticated USING (true);

-- Staff profile: users can read their own profile
DROP POLICY IF EXISTS "staff_read_own_profile" ON staff_profiles;
CREATE POLICY "staff_read_own_profile" ON staff_profiles
  FOR SELECT TO authenticated USING (auth.uid() = id);

-- Private operational tables: authenticated staff in matching facility ONLY
DROP POLICY IF EXISTS "staff_select_visits" ON visits;
CREATE POLICY "staff_select_visits" ON visits
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid() AND sp.facility_id = visits.facility_id
  ));

DROP POLICY IF EXISTS "staff_select_audit" ON audit_log;
CREATE POLICY "staff_select_audit" ON audit_log
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid() AND sp.facility_id = audit_log.facility_id
  ));

DROP POLICY IF EXISTS "staff_select_token_events" ON token_events;
CREATE POLICY "staff_select_token_events" ON token_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid()));

DROP POLICY IF EXISTS "staff_select_counter_events" ON counter_availability_events;
CREATE POLICY "staff_select_counter_events" ON counter_availability_events
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid()));

DROP POLICY IF EXISTS "staff_select_simulations" ON simulation_runs;
CREATE POLICY "staff_select_simulations" ON simulation_runs
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid() AND sp.facility_id = simulation_runs.facility_id
  ));

DROP POLICY IF EXISTS "staff_select_queue_entries" ON queue_entries;
CREATE POLICY "staff_select_queue_entries" ON queue_entries
  FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM staff_profiles sp WHERE sp.id = auth.uid()));

-- ============================================================
-- GRANTS (Required for fresh Supabase projects)
-- ============================================================
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL ROUTINES IN SCHEMA public TO service_role;

GRANT SELECT ON facilities, departments, service_points, counters, public_queue_snapshot TO anon, authenticated;
GRANT SELECT ON staff_profiles, visits, queue_entries, token_events, counter_availability_events, audit_log, simulation_runs TO authenticated;

-- ============================================================
-- REALTIME PUBLICATIONS
-- ============================================================
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE visits; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public_queue_snapshot; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE counters; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE audit_log; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
