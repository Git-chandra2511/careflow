-- CareFlow Additive Migration: Patient Profiles for Experimental Face-Access Demo
-- Non-destructive: preserves all existing tables, visits, and public_queue_snapshot privacy.

CREATE TABLE IF NOT EXISTS patient_profiles (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  facility_id         UUID NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
  patient_code        TEXT NOT NULL UNIQUE,
  full_name           TEXT NOT NULL,
  date_of_birth       DATE NOT NULL CHECK (date_of_birth <= CURRENT_DATE),
  is_synthetic_demo   BOOLEAN NOT NULL DEFAULT true,
  consent_recorded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_patient_profiles_facility
  ON patient_profiles(facility_id, patient_code);

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS patient_profile_id UUID REFERENCES patient_profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_visits_patient_profile
  ON visits(patient_profile_id)
  WHERE status IN ('Registered', 'Waiting', 'Called', 'In Service', 'Skipped');

-- Strictly protect patient_profiles via RLS (never expose to anon/public)
ALTER TABLE patient_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON patient_profiles FROM anon;
GRANT SELECT, INSERT, UPDATE ON patient_profiles TO authenticated;
GRANT ALL ON patient_profiles TO service_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'patient_profiles' AND policyname = 'staff_read_facility_patient_profiles'
  ) THEN
    CREATE POLICY staff_read_facility_patient_profiles
      ON patient_profiles FOR SELECT TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM staff_profiles sp
          WHERE sp.id = auth.uid() AND sp.facility_id = patient_profiles.facility_id
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE tablename = 'patient_profiles' AND policyname = 'staff_write_facility_patient_profiles'
  ) THEN
    CREATE POLICY staff_write_facility_patient_profiles
      ON patient_profiles FOR INSERT TO authenticated
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM staff_profiles sp
          WHERE sp.id = auth.uid() AND sp.facility_id = patient_profiles.facility_id
        )
      );
  END IF;
END $$;
