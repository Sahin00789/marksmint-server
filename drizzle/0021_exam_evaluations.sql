CREATE TYPE "exam_evaluation_type" AS ENUM ('WRITTEN', 'ORAL');

CREATE TABLE "exam_evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"evaluation_type" "exam_evaluation_type" NOT NULL,
	"full_marks" numeric(7, 2) NOT NULL,
	"exam_date" date NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_evaluations_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "exam_evaluations_exam_type_uq" UNIQUE("school_id","examination_id","evaluation_type"),
	CONSTRAINT "exam_evaluations_full_marks_positive" CHECK ("full_marks" > 0),
	CONSTRAINT "exam_evaluations_time_order" CHECK ("end_time" > "start_time"),
	CONSTRAINT "exam_evaluations_exam_fk" FOREIGN KEY ("school_id","examination_id") REFERENCES "examinations"("school_id","id") ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "exam_evaluations_exam_idx" ON "exam_evaluations" USING btree ("school_id","examination_id");
--> statement-breakpoint
CREATE INDEX "exam_evaluations_date_idx" ON "exam_evaluations" USING btree ("school_id","exam_date");
--> statement-breakpoint
-- Existing examinations get a sensible default so every exam has at least one enabled type.
INSERT INTO "exam_evaluations" ("school_id", "examination_id", "evaluation_type", "full_marks", "exam_date", "start_time", "end_time")
SELECT "school_id", "id", 'WRITTEN', 100, "start_date", '09:00', '12:00' FROM "examinations";
