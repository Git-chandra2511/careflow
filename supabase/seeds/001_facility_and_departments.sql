-- CareFlow Seed: Facility, Departments, and Counters
-- Matches the existing 8-counter layout from careflow-engine.ts

INSERT INTO facilities (id, name, address) VALUES
  ('00000000-0000-0000-0000-000000000001', 'Northstar Medical Center', '42 Health Avenue, Tech City');

INSERT INTO departments (id, facility_id, name, display_order) VALUES
  ('d0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Registration', 1),
  ('d0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'General Consultation', 2),
  ('d0000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'Diagnostics', 3),
  ('d0000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'Pharmacy', 4);

INSERT INTO counters (id, department_name, name, status, completed_durations) VALUES
  ('REG-1', 'Registration',          'Reg Desk 1',          'Active',      ARRAY[4,5,4]),
  ('REG-2', 'Registration',          'Reg Desk 2',          'Active',      ARRAY[5]),
  ('CON-1', 'General Consultation',  'Consult Room 1',      'Active',      ARRAY[10,12,11]),
  ('CON-2', 'General Consultation',  'Consult Room 2',      'Active',      ARRAY[11,13]),
  ('DIA-1', 'Diagnostics',           'Diagnostics Bay 1',   'Active',      ARRAY[8,9]),
  ('DIA-2', 'Diagnostics',           'Diagnostics Bay 2',   'Paused',      ARRAY[10]),
  ('PHA-1', 'Pharmacy',              'Pharmacy Window 1',   'Active',      ARRAY[]::double precision[]),
  ('PHA-2', 'Pharmacy',              'Pharmacy Window 2',   'Active',      ARRAY[]::double precision[]);
