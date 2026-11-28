-- CareFlow Seed: Counter Outage (matches buildSeedState('Counter Outage'))
-- Synthetic demo data only.

DO $$
DECLARE
  v_fac_id UUID := '00000000-0000-0000-0000-000000000001';
  v_301_id UUID;
  v_305_id UUID;
BEGIN
  DELETE FROM queue_entries;
  DELETE FROM token_events;
  DELETE FROM counter_availability_events;
  UPDATE counters SET current_visit_id = NULL;
  DELETE FROM visits;
  DELETE FROM audit_log;

  UPDATE counters SET status = 'Active', completed_durations = ARRAY[4,5] WHERE id = 'REG-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[5] WHERE id = 'REG-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[10,12] WHERE id = 'CON-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[11] WHERE id = 'CON-2';
  UPDATE counters SET status = 'Unavailable', completed_durations = ARRAY[14,16] WHERE id = 'DIA-1';
  UPDATE counters SET status = 'Unavailable', completed_durations = ARRAY[15] WHERE id = 'DIA-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[6,5] WHERE id = 'PHA-1';
  UPDATE counters SET status = 'Paused', completed_durations = ARRAY[]::double precision[] WHERE id = 'PHA-2';

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, service_started_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-301', 'CF-11K3', 'General Consultation', 'Normal', '', 'In Service', FALSE, now() - interval '26 minutes', now() - interval '3 minutes', now() - interval '5 minutes', now() - interval '3 minutes', 'CON-1', ARRAY['Registration'])
  RETURNING id INTO v_301_id;

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES
    (v_fac_id, 'OPD-302', 'CF-22M7', 'Diagnostics', 'Senior / Assisted', '', 'Waiting', FALSE, now() - interval '21 minutes', now() - interval '21 minutes', ARRAY['Registration','General Consultation']),
    (v_fac_id, 'OPD-303', 'CF-33N9', 'Diagnostics', 'Normal', '', 'Waiting', FALSE, now() - interval '17 minutes', now() - interval '17 minutes', ARRAY['Registration']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, grace_remaining, created_at, updated_at, called_at, completed_departments)
  VALUES (v_fac_id, 'OPD-304', 'CF-44P2', 'Diagnostics', 'Normal', '', 'Skipped', FALSE, 2, now() - interval '29 minutes', now() - interval '4 minutes', now() - interval '8 minutes', ARRAY['Registration']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-305', 'CF-55Q6', 'Pharmacy', 'Normal', '', 'Called', FALSE, now() - interval '14 minutes', now() - interval '1 minute', now() - interval '1 minute', 'PHA-1', ARRAY['Registration','General Consultation'])
  RETURNING id INTO v_305_id;

  UPDATE counters SET current_visit_id = v_301_id WHERE id = 'CON-1';
  UPDATE counters SET current_visit_id = v_305_id WHERE id = 'PHA-1';

  INSERT INTO audit_log (facility_id, actor, action, detail, kind, created_at) VALUES
    (v_fac_id, 'System', 'Outage Alert', 'Diagnostics has 0 active counters with 2 waiting tokens', 'alert', now() - interval '2 minutes'),
    (v_fac_id, 'Staff', 'Grace Window', 'OPD-304 skipped with 2-slot Grace-Window Recall', 'warn', now() - interval '4 minutes'),
    (v_fac_id, 'Staff', 'Counter Outage', 'DIA-1 and DIA-2 marked Unavailable for calibration', 'alert', now() - interval '10 minutes'),
    (v_fac_id, 'Desk', 'Seed Loaded', 'Counter Outage scenario initialized deterministically', 'info', now() - interval '26 minutes');

  PERFORM setval('token_id_seq', 306, false);
END $$;
