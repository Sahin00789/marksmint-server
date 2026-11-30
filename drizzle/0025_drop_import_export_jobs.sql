-- Migration 0025: spreadsheets are parsed in the browser; the API accepts
-- validated JSON rows and writes them in one batch. Job staging/queue tables
-- and their enums are no longer used.
DROP TABLE IF EXISTS public.import_jobs;
DROP TABLE IF EXISTS public.export_jobs;
DROP TYPE IF EXISTS public.import_type;
DROP TYPE IF EXISTS public.export_type;
DROP TYPE IF EXISTS public.job_status;
