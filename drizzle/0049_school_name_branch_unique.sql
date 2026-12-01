-- A school is identified to the outside world by its name plus its optional
-- branch label:
--   * with a branch name, the name may repeat but (name, branch) must be unique;
--   * without a branch name, the name itself must be unique, because there is
--     nothing else a parent could use to tell two same-named schools apart.
-- Comparison is case-insensitive and whitespace-trimmed.

DO $$
DECLARE
  duplicate_name text;
  duplicate_branch text;
BEGIN
  SELECT lower(btrim(name)), lower(btrim(branch_name))
    INTO duplicate_name, duplicate_branch
    FROM "schools"
   WHERE branch_name IS NOT NULL
     AND btrim(branch_name) <> ''
   GROUP BY 1, 2
  HAVING count(*) > 1
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'Cannot enforce unique school branch: "%" (branch "%") already appears more than once. Rename one of those branches first.',
      duplicate_name, duplicate_branch;
  END IF;

  SELECT lower(btrim(name))
    INTO duplicate_name
    FROM "schools"
   WHERE branch_name IS NULL
      OR btrim(branch_name) = ''
   GROUP BY 1
  HAVING count(*) > 1
   LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION
      'Cannot enforce unique school name: "%" is already used by more than one school with no branch. Add a branch name to one of them first.',
      duplicate_name;
  END IF;
END
$$;

CREATE UNIQUE INDEX IF NOT EXISTS "schools_name_branch_uq"
  ON "schools" (lower(btrim("name")), lower(btrim("branch_name")))
  WHERE "branch_name" IS NOT NULL
    AND btrim("branch_name") <> '';

CREATE UNIQUE INDEX IF NOT EXISTS "schools_name_nobranch_uq"
  ON "schools" (lower(btrim("name")))
  WHERE "branch_name" IS NULL
     OR btrim("branch_name") = '';
