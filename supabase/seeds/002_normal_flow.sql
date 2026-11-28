-- CareFlow Seed: Normal Flow (matches buildSeedState('Normal Flow'))
-- Synthetic demo data only.

DO $$
DECLARE
  v_fac_id UUID := '00000000-0000-0000-0000-000000000001';
  v_105_id UUID;
  v_107_id UUID;
BEGIN
  DELETE FROM queue_entries;
  DELETE FROM token_events;
  DELETE FROM counter_availability_events;
  UPDATE counters SET current_visit_id = NULL;
  DELETE FROM visits;
  DELETE FROM audit_log;

  -- Reset counter statuses & durations for Normal Flow
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[4,5,4] WHERE id = 'REG-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[5] WHERE id = 'REG-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[10,12,11] WHERE id = 'CON-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[11,13] WHERE id = 'CON-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[8,9] WHERE id = 'DIA-1';
  UPDATE counters SET status = 'Paused', completed_durations = ARRAY[10] WHERE id = 'DIA-2';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[]::double precision[] WHERE id = 'PHA-1';
  UPDATE counters SET status = 'Active', completed_durations = ARRAY[]::double precision[] WHERE id = 'PHA-2';

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES (v_fac_id, 'OPD-104', 'CF-892K', 'General Consultation', 'Senior / Assisted', '', 'Waiting', FALSE, now() - interval '24 minutes', now() - interval '3 minutes', ARRAY['Registration']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-105', 'CF-4J7Q', 'Diagnostics', 'Normal', '', 'Called', FALSE, now() - interval '19 minutes', now() - interval '1 minute', now() - interval '1 minute', 'DIA-1', ARRAY['Registration','General Consultation'])
  RETURNING id INTO v_105_id;

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES (v_fac_id, 'OPD-106', 'CF-1R8M', 'Pharmacy', 'Normal', 'FAM-08', 'Waiting', FALSE, now() - interval '14 minutes', now() - interval '4 minutes', ARRAY['Registration','General Consultation']);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, called_at, service_started_at, counter_id, completed_departments)
  VALUES (v_fac_id, 'OPD-107', 'CF-6T2P', 'General Consultation', 'Staff-flagged urgent', '', 'In Service', FALSE, now() - interval '11 minutes', now() - interval '2 minutes', now() - interval '4 minutes', now() - interval '2 minutes', 'CON-1', ARRAY['Registration'])
  RETURNING id INTO v_107_id;

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, completed_departments)
  VALUES (v_fac_id, 'OPD-108', 'CF-3N5W', 'Registration', 'Normal', '', 'Waiting', FALSE, now() - interval '8 minutes', now() - interval '1 minute', ARRAY[]::text[]);

  INSERT INTO visits (facility_id, token_id, passcode, department_name, priority, family_group, status, stepping_out, created_at, updated_at, family_offset_min, completed_departments)
  VALUES (v_fac_id, 'OPD-109', 'CF-9K2D', 'General Consultation', 'Normal', 'FAM-08', 'Waiting', FALSE, now() - interval '6 minutes', now() - interval '1 minute', 12, ARRAY['Registration']);

  UPDATE counters SET current_visit_id = v_105_id WHERE id = 'DIA-1';
  UPDATE counters SET current_visit_id = v_107_id WHERE id = 'CON-1';

  INSERT INTO audit_log (facility_id, actor, action, detail, kind, created_at) VALUES
    (v_fac_id, 'DIA-1', 'Called', 'OPD-105 called to Diagnostics Bay 1', 'info', now() - interval '1 minute'),
    (v_fac_id, 'CON-1', 'In Service', 'OPD-107 started service at Consult Room 1', 'info', now() - interval '2 minutes'),
    (v_fac_id, 'Desk', 'Family-Sync', 'OPD-109 linked to FAM-08 with 12m non-overlap offset', 'info', now() - interval '6 minutes'),
    (v_fac_id, 'Desk', 'Registered', 'OPD-104 registered (Senior / Assisted)', 'info', now() - interval '24 minutes');

  PERFORM setval('token_id_seq', 110, false);
END $$;
