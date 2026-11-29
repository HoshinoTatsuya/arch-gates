CREATE TABLE "users" (
	"id" integer PRIMARY KEY,
	"name" text NOT NULL
);
--> statement-breakpoint
CREATE INDEX "users_name_idx" ON "users" ("name");