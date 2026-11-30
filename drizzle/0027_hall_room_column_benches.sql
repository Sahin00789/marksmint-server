ALTER TABLE "exam_hall_rooms" ADD COLUMN IF NOT EXISTS "column_benches" jsonb DEFAULT '[1]'::jsonb NOT NULL;
--> statement-breakpoint
UPDATE "exam_hall_rooms"
SET "column_benches" = to_jsonb(array_fill("benches_per_column", ARRAY[least(greatest("column_count", 1), 20)]));
--> statement-breakpoint
ALTER TABLE "exam_hall_rooms" DROP CONSTRAINT IF EXISTS "exam_hall_rooms_layout_positive";
--> statement-breakpoint
ALTER TABLE "exam_hall_rooms" DROP COLUMN IF EXISTS "column_count";
--> statement-breakpoint
ALTER TABLE "exam_hall_rooms" DROP COLUMN IF EXISTS "benches_per_column";
--> statement-breakpoint
ALTER TABLE "exam_hall_rooms" ADD CONSTRAINT "exam_hall_rooms_columns_positive" CHECK (jsonb_array_length("column_benches") between 1 and 20);
