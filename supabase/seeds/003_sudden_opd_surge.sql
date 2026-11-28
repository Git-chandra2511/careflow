-- CareFlow Seed: Sudden OPD Surge (matches buildSeedState('Sudden OPD Surge'))
-- Synthetic demo data only.

DO $$
DECLARE
  v_fac_id UUID := '00000000-0000-0000-0000-000000000001';
  v_201_id UUID;
  v_202_id UUID;
BEGIN
  DELETE FROM queue_entries;
  DELETE FROM token_events;
  DELETE FROM counter_availability_events;
  UPDATE counters SET current_visit_id = NULL;
  DELETE FROM visits;
  DELETE FROM audit_log;

  UPDATE counters SET status = 'Active', completed_durations = ARRAY[5,6,5] WHERE id = 'REG-1';
  UPDATE counters SET status = 'Paused', completed_durations = ARRAY[6] WHERE id = 'REG-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[12,14,11] WHERE id = 'CON-1';
  UPDATE counters SET status = 'Unavailable', completed_durations = ARRAY[13,15] WHERE id = 'CON-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[9,10] WHERE id = 'DIA-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[11] WHERE id = 'DIA-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[6,7] WHERE id = 'PHA-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[6] WHERE id = 'PHA-2';

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, service_started_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-201', 'CF-71A2', 'General Consultation', 'Staff-flagged urgent', '', 'In Service', FALSE, now() - interval '34 minutes', now() - interval '4 minutes', now() - interval '6 minutes', now() - interval '4 minutes', 'CON-1', ARRAY['Registration'])
  RETURNING id INTO v_201_id;

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-202', 'CF-88B4', 'Diagnostics', 'Normal', '', 'Called', FALSE, now() - interval '30 minutes', now() - interval '1 minute', now() - interval '1 minute', 'DIA-1', ARRAY['Registration','General Consultation'])
  RETURNING id INTO v_202_id;

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES (v_fac_id, 'OPD-203', 'CF-39C1', 'General Consultation', 'Senior / Assisted', 'FAM-12', 'Waiting', FALSE, now() - interval '28 minutes', now() - interval '28 minutes', ARRAY['Registration']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, stepping_out_at, created_at, updated_at, family_offset_min, completed_departments)
  VALUES (v_fac_id, 'OPD-204', 'CF-52D8', 'General Consultation', 'Normal', 'FAM-12', 'Waiting', TRUE, now() - interval '5 minutes', now() - interval '25 minutes', now() - interval '5 minutes', 12, ARRAY['Registration']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES
    (v_fac_id, 'OPD-205', 'CF-14E6', 'General Consultation', 'Normal', '', 'Waiting', FALSE, now() - interval '22 minutes', now() - interval '22 minutes', ARRAY[]::text[]),
    (v_fac_id, 'OPD-206', 'CF-63F9', 'General Consultation', 'Normal', '', 'Waiting', FALSE, now() - interval '18 minutes', now() - interval '18 minutes', ARRAY[]::text[]),
    (v_fac_id, 'OPD-207', 'CF-95G2', 'General Consultation', 'Normal', '', 'Waiting', FALSE, now() - interval '14 minutes', now() - interval '14 minutes', ARRAY[]::text[]),
    (v_fac_id, 'OPD-208', 'CF-27H5', 'General Consultation', 'Normal', '', 'Waiting', FALSE, now() - interval '9 minutes', now() - interval '9 minutes', ARRAY[]::text[]),
    (v_fac_id, 'OPD-209', 'CF-41J7', 'Pharmacy', 'Normal', '', 'Waiting', FALSE, now() - interval '7 minutes', now() - interval '7 minutes', ARRAY['Registration','General Consultation']);

  UPDATE counters SET current_visit_id = v_201_id WHERE id = 'CON-1';
  UPDATE counters SET current_visit_id = v_202_id WHERE id = 'DIA-1';

  INSERT INTO audit_log (facility_id, actor, action, detail, kind, created_at) VALUES
    (v_fac_id, 'System', 'Surge Alert', 'General Consultation reached 6 waiting across 1 active counter', 'alert', now() - interval '1 minute'),
    (v_fac_id, 'OPD-204', 'Safe-Roam', 'Patient activated Stepping Out break window', 'warn', now() - interval '5 minutes'),
    (v_fac_id, 'Staff', 'Counter Unavailable', 'CON-2 marked Unavailable due to sudden surge', 'warn', now() - interval '12 minutes'),
    (v_fac_id, 'Desk', 'Seed Loaded', 'Sudden OPD Surge scenario initialized deterministically', 'info', now() - interval '34 minutes');

  PERFORM setval('token_id_seq', 210, false);
END $$;
