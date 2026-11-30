-- Track pending submissions per evaluation so a combined marksheet can keep
-- accepting other evaluations while one submission awaits School Admin approval.
ALTER TABLE marks_sheets
  ADD COLUMN IF NOT EXISTS submitted_evaluations jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Existing submitted sheets have no persisted evaluation list. An empty array
-- is intentional: the service falls back to the submitted owner's resolved
-- draft evaluations for these legacy rows.
