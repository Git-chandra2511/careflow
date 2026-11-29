-- CareFlow Demo Seed: Fictional Consultation Doctors (Separate from operational visits)
-- Safe to run on top of existing data; uses deterministic IDs.

INSERT INTO doctors (id, facility_id, department_name, name, specialty, availability, assigned_counter_id)
VALUES
  ('10000000-0000-0000-0000-000000000101', '00000000-0000-0000-0000-000000000001', 'General Consultation', 'Dr. Divyanshi Sharma (Demo)', 'General Medicine', 'Active', 'CON-1'),
  ('10000000-0000-0000-0000-000000000102', '00000000-0000-0000-0000-000000000001', 'General Consultation', 'Dr. Vikram Rao (Demo)',  'Internal Medicine', 'Active',      'CON-2'),
  ('10000000-0000-0000-0000-000000000103', '00000000-0000-0000-0000-000000000001', 'General Consultation', 'Dr. Meera Sen (Demo)',   'Family Practice',   'Unavailable', NULL)
ON CONFLICT (id) DO NOTHING;
