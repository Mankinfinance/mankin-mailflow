ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approval_status" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approval_requested_by" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approval_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approval_note" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approved_by" text;--> statement-breakpoint
ALTER TABLE "automations" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approval_status" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approval_requested_by" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approval_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approval_note" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approved_by" text;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "approval_scheduled_for" timestamp with time zone;