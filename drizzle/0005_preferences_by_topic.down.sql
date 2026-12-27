-- Whoever goes by this next would not know a preview's from the site's own, and
-- would send it: so whatever a preview has not sent is not sent at all.
UPDATE "delivery_attempts" SET "phase" = 'Cancelled', "next_try_at" = NULL
  FROM "delivery_deliveries"
  WHERE "delivery_deliveries"."tenant" = "delivery_attempts"."tenant" AND "delivery_deliveries"."id" = "delivery_attempts"."delivery_id"
    AND "delivery_deliveries"."preview" AND "delivery_attempts"."phase" IN ('Waiting', 'Sending', 'Held');
--> statement-breakpoint
UPDATE "delivery_deliveries" SET "phase" = 'Cancelled', "held_until" = NULL WHERE "preview" AND "phase" IN ('Waiting', 'Sending', 'Held');
--> statement-breakpoint
DROP INDEX "delivery_deliveries_key";
--> statement-breakpoint
DROP INDEX "delivery_mailings_key";
--> statement-breakpoint
-- An app may have used one for the site and for a preview.
UPDATE "delivery_deliveries" SET "idempotency_key" = NULL WHERE "preview";
--> statement-breakpoint
UPDATE "delivery_mailings" SET "idempotency_key" = NULL WHERE "preview";
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_deliveries_key" ON "delivery_deliveries" USING btree ("tenant","service","idempotency_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_mailings_key" ON "delivery_mailings" USING btree ("tenant","service","idempotency_key");
--> statement-breakpoint
DELETE FROM "delivery_events" WHERE "act" = 'by_itself';
--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";
--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper'));
--> statement-breakpoint
DROP INDEX "delivery_deliveries_late";
--> statement-breakpoint
-- What somebody chose for a topic goes with it.
ALTER TABLE "delivery_preferences" DROP COLUMN "tags";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "preview";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "preview";
