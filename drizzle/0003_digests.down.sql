-- What waits for a digest would be lost to whoever goes by this next, which
-- knows nothing of digests: so with any of it this stops, and changes nothing.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "delivery_deliveries" WHERE "phase" = 'Held') THEN
    RAISE EXCEPTION 'Something waits for somebody''s digest, and going back would lose it. Let it go or cancel it first.';
  END IF;
END $$;
--> statement-breakpoint
-- They would rather not have had it: it was not sent, and that is all there is to say of it.
UPDATE "delivery_attempts" SET "reason" = NULL WHERE "reason" = 'Unwanted';
--> statement-breakpoint
UPDATE "delivery_deliveries" SET "reason" = NULL WHERE "reason" = 'Unwanted';
--> statement-breakpoint
DELETE FROM "delivery_events" WHERE "act" IN ('held', 'gathered', 'on_paper');
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP CONSTRAINT "delivery_mailings_category";
--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_phase_is";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_category";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_phase";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_digest";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_held";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_account";
--> statement-breakpoint
ALTER TABLE "delivery_settings" DROP COLUMN "paper_digests";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "read_by";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "in_short";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "category";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "digest_id";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "held_until";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "read_by";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "in_short";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "category";
--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again'));
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable'));
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_phase_is" CHECK ("delivery_deliveries"."phase" in ('Waiting', 'Sending', 'Sent', 'Delivered', 'Failed', 'Cancelled'));
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable'));
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_phase" CHECK ("delivery_attempts"."phase" in ('Waiting', 'Sending', 'Sent', 'Delivered', 'Failed', 'Cancelled'));
--> statement-breakpoint
DROP TABLE "delivery_preferences";
