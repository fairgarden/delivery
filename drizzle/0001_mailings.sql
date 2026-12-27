CREATE TABLE "delivery_gates" (
	"name" text PRIMARY KEY NOT NULL,
	"next_at" timestamp with time zone DEFAULT now() NOT NULL,
	"held_until" timestamp with time zone,
	"held_for" text,
	"held_since" timestamp with time zone,
	CONSTRAINT "delivery_gates_held_for" CHECK ("delivery_gates"."held_for" is null or "delivery_gates"."held_for" in ('Quota', 'Account', 'Domain', 'Away', 'Contacts'))
);
--> statement-breakpoint
CREATE TABLE "delivery_mailings" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"service" text NOT NULL,
	"idempotency_key" text,
	"digest" text NOT NULL,
	"from_name" text,
	"mailbox" text,
	"subject" text NOT NULL,
	"html" text NOT NULL,
	"text" text NOT NULL,
	"unsubscribe" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"secret_values" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_mailings_tenant_id_pk" PRIMARY KEY("tenant","id")
);
--> statement-breakpoint
DROP INDEX "delivery_attempts_due";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ALTER COLUMN "html" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "bulk" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "opened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "mailing_id" text;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "values" jsonb;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "unsubscribe" text;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "track_opens" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_mailings_key" ON "delivery_mailings" USING btree ("tenant","service","idempotency_key");--> statement-breakpoint
CREATE INDEX "delivery_mailings_latest" ON "delivery_mailings" USING btree ("tenant","created_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "delivery_mailings_created_at" ON "delivery_mailings" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_mailing_fk" FOREIGN KEY ("tenant","mailing_id") REFERENCES "public"."delivery_mailings"("tenant","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_attempts_queue" ON "delivery_attempts" USING btree ("bulk","next_try_at") WHERE "delivery_attempts"."next_try_at" is not null;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_mailing" ON "delivery_deliveries" USING btree ("tenant","mailing_id","id") WHERE "delivery_deliveries"."mailing_id" is not null;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_says" CHECK (("delivery_deliveries"."html" is null) = ("delivery_deliveries"."mailing_id" is not null));