ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";--> statement-breakpoint
DROP INDEX "delivery_deliveries_key";--> statement-breakpoint
DROP INDEX "delivery_mailings_key";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "preview" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "preview" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_preferences" ADD COLUMN "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_late" ON "delivery_deliveries" USING btree ("read_by") WHERE "delivery_deliveries"."category" = 'Required' and "delivery_deliveries"."phase" = 'Held' and "delivery_deliveries"."digest_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_deliveries_key" ON "delivery_deliveries" USING btree ("tenant","service","idempotency_key","preview");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_mailings_key" ON "delivery_mailings" USING btree ("tenant","service","idempotency_key","preview");--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper', 'by_itself'));