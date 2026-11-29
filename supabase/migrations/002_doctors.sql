-- CareFlow Additive Migration: Department-Wise Doctor Selection
-- Preserves all existing visits, counters, and tables (zero drops/resets).

-- 1. DOCTORS TABLE
CREATE TABLE IF NOT EXISTS doctors (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  department_name     TEXT NOT NULL,
  name                TEXT NOT NULL,
  specialty           TEXT NOT NULL DEFAULT 'General Medicine',
  availability        counter_status NOT NULL DEFAULT 'Active',
  assigned_counter_id TEXT REFERENCES counters(id) ON DELETE SET NULL,
  staff_profile_id    UUID REFERENCES staff_profiles(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_doctors_facility_dept
  ON doctors(facility_id, department_name, availability);

-- 2. ADDITIVE COLUMNS ON VISITS & PUBLIC_QUEUE_SNAPSHOT
ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS preferred_doctor_id       UUID REFERENCES doctors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_doctor_id        UUID REFERENCES doctors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reassignment_requested_to UUID REFERENCES doctors(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_visits_preferred_doctor
  ON visits(preferred_doctor_id) WHERE status IN ('Registered', 'Waiting', 'Called', 'In Service');

ALTER TABLE public_queue_snapshot
  ADD COLUMN IF NOT EXISTS preferred_doctor_id       UUID,
  ADD COLUMN IF NOT EXISTS assigned_doctor_id        UUID,
  ADD COLUMN IF NOT EXISTS reassignment_requested_to UUID;

-- 3. UPDATE PUBLIC SNAPSHOT TRIGGER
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
    confirmed_next_department, preferred_doctor_id, assigned_doctor_id, reassignment_requested_to
  ) VALUES (
    NEW.id, NEW.token_id, NEW.department_name, NEW.priority, NEW.status, NEW.stepping_out,
    NEW.grace_remaining, NEW.created_at, NEW.updated_at, NEW.called_at, NEW.service_started_at,
    NEW.completed_at, NEW.counter_id, NEW.family_offset_min, NEW.completed_departments,
    NEW.confirmed_next_department, NEW.preferred_doctor_id, NEW.assigned_doctor_id, NEW.reassignment_requested_to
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
    confirmed_next_department = EXCLUDED.confirmed_next_department,
    preferred_doctor_id = EXCLUDED.preferred_doctor_id,
    assigned_doctor_id = EXCLUDED.assigned_doctor_id,
    reassignment_requested_to = EXCLUDED.reassignment_requested_to;

  RETURN NEW;
END;
$$;

-- 4. UPDATE ATOMIC CALL FUNCTION WITH DOCTOR PREFERENCE & COMPATIBILITY CHECKS
CREATE OR REPLACE FUNCTION atomic_call_visit(
  p_token_id TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_doctor_id UUID DEFAULT NULL
)
RETURNS TABLE (
  visit_uuid UUID,
  assigned_counter_id TEXT,
  assigned_counter_name TEXT,
  department_name TEXT,
  assigned_doctor_id UUID
)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v visits;
  c counters;
  d doctors;
  effective_doc_id UUID;
BEGIN
  SELECT * INTO v FROM visits WHERE token_id = p_token_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Token % not found', p_token_id;
  END IF;

  IF v.status NOT IN ('Registered', 'Waiting') THEN
    RAISE EXCEPTION 'Concurrency conflict: % is already %', p_token_id, v.status;
  END IF;

  effective_doc_id := COALESCE(p_doctor_id, v.preferred_doctor_id);

  -- Enforce specific-doctor preference unless patient agreed to reassignment
  IF v.preferred_doctor_id IS NOT NULL AND p_doctor_id IS NOT NULL AND v.preferred_doctor_id <> p_doctor_id THEN
    RAISE EXCEPTION 'Patient % requested a specific doctor; explicit patient agreement is required before reassignment', p_token_id;
  END IF;

  IF effective_doc_id IS NOT NULL THEN
    SELECT * INTO d FROM doctors WHERE id = effective_doc_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Selected doctor not found';
    END IF;
    IF d.facility_id <> v.facility_id OR d.department_name <> v.department_name THEN
      RAISE EXCEPTION 'Doctor % does not belong to % in this facility', d.name, v.department_name;
    END IF;
    IF d.availability <> 'Active' THEN
      RAISE EXCEPTION 'Doctor % is currently % and cannot call patients', d.name, d.availability;
    END IF;

    IF d.assigned_counter_id IS NOT NULL THEN
      SELECT * INTO c FROM counters
      WHERE id = d.assigned_counter_id AND counters.department_name = v.department_name AND counters.status = 'Active'
      FOR UPDATE;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Assigned room/counter % for % is not Active', d.assigned_counter_id, d.name;
      END IF;
    END IF;
  END IF;

  IF c.id IS NULL THEN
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
    counter_id = c.id,
    assigned_doctor_id = effective_doc_id
  WHERE id = v.id;

  INSERT INTO token_events (visit_id, from_status, to_status, actor_id, counter_id, detail)
  VALUES (
    v.id, v.status, 'Called', p_actor_id, c.id,
    v.token_id || ' called to ' || c.name || COALESCE(' (' || d.name || ')', '')
  );

  RETURN QUERY SELECT v.id, c.id, c.name, v.department_name, effective_doc_id;
END;
$$;

-- 5. UPDATE PASSCODE LOOKUP RPC TO INCLUDE DOCTOR FIELDS
DROP FUNCTION IF EXISTS lookup_visit_by_passcode(TEXT);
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
  confirmed_next_department TEXT,
  preferred_doctor_id UUID,
  assigned_doctor_id UUID,
  reassignment_requested_to UUID
)
LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  SELECT
    v.token_id, v.passcode, v.department_name, v.priority, v.status,
    v.stepping_out, v.grace_remaining, v.created_at, v.updated_at,
    v.called_at, v.counter_id, v.completed_departments, v.confirmed_next_department,
    v.preferred_doctor_id, v.assigned_doctor_id, v.reassignment_requested_to
  FROM visits v
  WHERE upper(trim(p_query)) IN (upper(v.passcode), upper(v.token_id))
  LIMIT 1;
$$;

GRANT EXECUTE ON FUNCTION lookup_visit_by_passcode(TEXT) TO anon, authenticated;

-- 6. RLS, GRANTS & REALTIME FOR DOCTORS
ALTER TABLE doctors ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_doctors" ON doctors;
CREATE POLICY "public_read_doctors" ON doctors
  FOR SELECT TO anon, authenticated USING (true);

GRANT SELECT ON doctors TO anon, authenticated;
GRANT ALL ON doctors TO service_role;

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE doctors; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
