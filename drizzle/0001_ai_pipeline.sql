CREATE TYPE "public"."job_status" AS ENUM('none', 'queued', 'processing', 'done', 'failed');--> statement-breakpoint
ALTER TYPE "public"."otp_channel" ADD VALUE 'whatsapp';--> statement-breakpoint
CREATE TABLE "pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"assessment_id" uuid NOT NULL,
	"submission_id" uuid,
	"position" integer NOT NULL,
	"storage_key" text NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "pages_storageKey_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "ai_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teacher_id" uuid,
	"assessment_id" uuid,
	"submission_id" uuid,
	"purpose" text NOT NULL,
	"model" text NOT NULL,
	"outcome" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer NOT NULL,
	"cache_write_tokens" integer NOT NULL,
	"cost_micro_usd" integer,
	"duration_ms" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_counters" (
	"user_id" uuid NOT NULL,
	"month" text NOT NULL,
	"copies" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "usage_counters_user_id_month_pk" PRIMARY KEY("user_id","month")
);
--> statement-breakpoint
ALTER TABLE "assessments" ADD COLUMN "extraction_status" "job_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "assessments" ADD COLUMN "extraction_error" text;--> statement-breakpoint
ALTER TABLE "assessments" ADD COLUMN "extraction_notes" jsonb;--> statement-breakpoint
ALTER TABLE "question_scores" ADD COLUMN "flag_reason" text;--> statement-breakpoint
ALTER TABLE "question_scores" ADD COLUMN "set_by_teacher" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "capture_id" uuid;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "ai_status" "job_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "ai_error" text;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "pages" ADD CONSTRAINT "pages_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_teacher_id_users_id_fk" FOREIGN KEY ("teacher_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_assessment_id_assessments_id_fk" FOREIGN KEY ("assessment_id") REFERENCES "public"."assessments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_counters" ADD CONSTRAINT "usage_counters_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "pages_assessment_id_index" ON "pages" USING btree ("assessment_id");--> statement-breakpoint
CREATE INDEX "pages_submission_id_index" ON "pages" USING btree ("submission_id");--> statement-breakpoint
CREATE INDEX "ai_runs_teacher_id_created_at_index" ON "ai_runs" USING btree ("teacher_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_runs_assessment_id_index" ON "ai_runs" USING btree ("assessment_id");--> statement-breakpoint
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_assessmentId_captureId_unique" UNIQUE("assessment_id","capture_id");