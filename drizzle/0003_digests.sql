CREATE TABLE "delivery_preferences" (
	"tenant" text NOT NULL,
	"account" text NOT NULL,
	"often" text DEFAULT 'Weekly' NOT NULL,
	"method" text DEFAULT 'Email' NOT NULL,
	"groups" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"changed_by" text,
	"changed_at" timestamp with time zone,
	"opened_by" text,
	"opened_at" timestamp with time zone,
	CONSTRAINT "delivery_preferences_tenant_account_pk" PRIMARY KEY("tenant","account"),
	CONSTRAINT "delivery_preferences_often" CHECK ("delivery_preferences"."often" in ('AsItComes', 'Weekly', 'Monthly', 'Never')),
	CONSTRAINT "delivery_preferences_method" CHECK ("delivery_preferences"."method" in ('Email', 'Mail'))
);
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_phase";--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_phase_is";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "category" text DEFAULT 'AtOnce' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "in_short" jsonb;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "read_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "held_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "digest_id" text;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "category" text DEFAULT 'AtOnce' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "in_short" jsonb;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "read_by" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_settings" ADD COLUMN "paper_digests" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_account" ON "delivery_deliveries" USING btree ("tenant","account","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "delivery_deliveries_held" ON "delivery_deliveries" USING btree ("held_until") WHERE "delivery_deliveries"."held_until" is not null;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_digest" ON "delivery_deliveries" USING btree ("tenant","digest_id") WHERE "delivery_deliveries"."digest_id" is not null;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_phase" CHECK ("delivery_attempts"."phase" in ('Waiting', 'Sending', 'Held', 'Sent', 'Delivered', 'Failed', 'Cancelled'));--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'Unwanted'));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_category" CHECK ("delivery_deliveries"."category" in ('AtOnce', 'CanWait', 'Required', 'Digest'));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_phase_is" CHECK ("delivery_deliveries"."phase" in ('Waiting', 'Sending', 'Held', 'Sent', 'Delivered', 'Failed', 'Cancelled'));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'Unwanted'));--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper'));--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD CONSTRAINT "delivery_mailings_category" CHECK ("delivery_mailings"."category" in ('AtOnce', 'CanWait', 'Required', 'Digest'));