-- Print/display order for examinations within an academic year.
ALTER TABLE "examinations" ADD COLUMN IF NOT EXISTS "sequence_number" smallint;

-- Existing examinations keep their relative name order as the starting sequence.
WITH ranked AS (
  SELECT id, row_number() OVER (
    PARTITION BY school_id, academic_year_id
    ORDER BY name, created_at, id
  ) AS sequence_number
  FROM examinations
)
UPDATE examinations e
SET sequence_number = ranked.sequence_number
FROM ranked
WHERE e.id = ranked.id;

ALTER TABLE "examinations" ALTER COLUMN "sequence_number" SET NOT NULL;
ALTER TABLE "examinations" ADD CONSTRAINT "examinations_sequence_number_positive" CHECK (sequence_number >= 1);
CREATE UNIQUE INDEX "examinations_year_sequence_uq" ON "examinations" USING btree ("school_id","academic_year_id","sequence_number");
