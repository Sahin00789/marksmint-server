-- Migration 0016: Store per-student co-curricular results separately from marks.
CREATE TABLE "student_co_scholastic_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "school_id" uuid NOT NULL REFERENCES "schools"("id") ON DELETE restrict,
  "academic_year_id" uuid NOT NULL,
  "class_id" uuid NOT NULL,
  "student_id" uuid NOT NULL,
  "activity_id" uuid NOT NULL,
  "grade" text NOT NULL,
  "created_by" uuid,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT "student_co_scholastic_records_school_id_id_uq" UNIQUE ("school_id", "id"),
  CONSTRAINT "student_co_records_grade_abcd" CHECK ("grade" in ('A', 'B', 'C', 'D')),
  CONSTRAINT "student_co_records_academic_year_fk" FOREIGN KEY ("school_id", "academic_year_id") REFERENCES "academic_years"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "student_co_records_class_fk" FOREIGN KEY ("school_id", "class_id") REFERENCES "classes"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "student_co_records_student_fk" FOREIGN KEY ("school_id", "student_id") REFERENCES "students"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "student_co_records_activity_fk" FOREIGN KEY ("school_id", "activity_id") REFERENCES "co_scholastic_activities"("school_id", "id") ON DELETE restrict,
  CONSTRAINT "student_co_records_created_by_fk" FOREIGN KEY ("school_id", "created_by") REFERENCES "users"("school_id", "id") ON DELETE restrict
);--> statement-breakpoint
CREATE UNIQUE INDEX "student_co_records_student_activity_uq" ON "student_co_scholastic_records" ("school_id", "academic_year_id", "class_id", "student_id", "activity_id");--> statement-breakpoint
CREATE INDEX "student_co_records_school_year_class_idx" ON "student_co_scholastic_records" ("school_id", "academic_year_id", "class_id");--> statement-breakpoint
