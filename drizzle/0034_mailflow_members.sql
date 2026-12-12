CREATE TABLE IF NOT EXISTS "mailflow_members" (
	"team_id" text PRIMARY KEY NOT NULL,
	"added_by" text NOT NULL,
	"added_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mailflow_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO "mailflow_members" ("team_id", "added_by") VALUES ('na', 'mm'), ('rl', 'mm') ON CONFLICT ("team_id") DO NOTHING;
