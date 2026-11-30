CREATE TYPE "hall_gender_policy" AS ENUM ('BOYS', 'GIRLS', 'BOTH');
--> statement-breakpoint
CREATE TABLE "exam_hall_rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"school_id" uuid NOT NULL,
	"examination_id" uuid NOT NULL,
	"name" text NOT NULL,
	"column_count" integer DEFAULT 1 NOT NULL,
	"benches_per_column" integer DEFAULT 1 NOT NULL,
	"allowed_class_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"gender_policy" "hall_gender_policy" DEFAULT 'BOTH' NOT NULL,
	"seats_per_bench" integer DEFAULT 2 NOT NULL,
	"avoid_same_class_adjacent" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_hall_rooms_school_id_id_uq" UNIQUE("school_id","id"),
	CONSTRAINT "exam_hall_rooms_name_uq" UNIQUE("school_id","examination_id","name"),
	CONSTRAINT "exam_hall_rooms_layout_positive" CHECK ("column_count" > 0 and "benches_per_column" > 0),
	CONSTRAINT "exam_hall_rooms_seats_positive" CHECK ("seats_per_bench" > 0),
	CONSTRAINT "exam_hall_rooms_exam_fk" FOREIGN KEY ("school_id","examination_id") REFERENCES "examinations"("school_id","id") ON DELETE restrict,
	CONSTRAINT "exam_hall_rooms_created_by_fk" FOREIGN KEY ("school_id","created_by") REFERENCES "users"("school_id","id") ON DELETE restrict
);
--> statement-breakpoint
CREATE INDEX "exam_hall_rooms_exam_idx" ON "exam_hall_rooms" USING btree ("school_id","examination_id");
