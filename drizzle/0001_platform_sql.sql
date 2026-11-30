-- Hand-authored platform SQL that Drizzle cannot express declaratively:
-- extensions, trigger functions, the immutable audit guard, the grading-band
-- overlap constraint, and the remaining tenant foreign key.

CREATE EXTENSION IF NOT EXISTS btree_gist;

-- Maintain updated_at server-side. Clients never set it.
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER schools_set_updated_at
  BEFORE UPDATE ON schools
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER school_settings_set_updated_at
  BEFORE UPDATE ON school_settings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER users_set_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER academic_years_set_updated_at
  BEFORE UPDATE ON academic_years
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER grading_schemes_set_updated_at
  BEFORE UPDATE ON grading_schemes
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER result_policies_set_updated_at
  BEFORE UPDATE ON result_policies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Audit trail is append-only.
CREATE OR REPLACE FUNCTION prevent_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$;

CREATE TRIGGER audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- school_settings.updated_by must point at a user in the same school.
ALTER TABLE school_settings
  ADD CONSTRAINT school_settings_updated_by_fk
  FOREIGN KEY (school_id, updated_by)
  REFERENCES users (school_id, id)
  ON DELETE RESTRICT;

-- Grading bands for a scheme may not overlap.
ALTER TABLE grading_scheme_bands
  ADD CONSTRAINT grading_scheme_bands_no_overlap
  EXCLUDE USING gist (
    grading_scheme_id WITH =,
    numrange(min_percentage, max_percentage, '[)') WITH &&
  );
