-- Remove all DB-backed audit/history storage.
-- The append-only guard must be dropped before the table it protects.
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS audit_logs_append_only ON public.audit_logs;
  END IF;
END $$;

DROP FUNCTION IF EXISTS prevent_audit_mutation();
DROP TABLE IF EXISTS public.audit_logs;
DROP TABLE IF EXISTS public.marksheet_audit_logs;
DROP TABLE IF EXISTS public.marks_corrections;
