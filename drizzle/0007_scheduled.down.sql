-- Undoes 0007_scheduled.sql. Whatever waits for its time still goes then, as it
-- is due in the queue by that alone; whoever asks for paper until then has a
-- letter to be printed only on that day, and not before.
UPDATE "delivery_attempts" SET "phase" = 'Waiting', "next_try_at" = "delivery_deliveries"."send_at"
  FROM "delivery_deliveries"
  WHERE "delivery_deliveries"."tenant" = "delivery_attempts"."tenant" AND "delivery_deliveries"."id" = "delivery_attempts"."delivery_id"
    AND "delivery_deliveries"."send_at" > now() AND "delivery_attempts"."method" = 'Email' AND "delivery_attempts"."phase" IN ('Waiting', 'Sending');
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";
--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";
--> statement-breakpoint
-- What was taken back was set aside.
UPDATE "delivery_attempts" SET "reason" = NULL WHERE "reason" = 'TakenBack';
--> statement-breakpoint
UPDATE "delivery_deliveries" SET "reason" = NULL WHERE "reason" = 'TakenBack';
--> statement-breakpoint
UPDATE "delivery_events" SET "act" = 'cancelled' WHERE "act" = 'taken_back';
--> statement-breakpoint
DELETE FROM "delivery_events" WHERE "act" IN ('another_time', 'at_once');
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted'));
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted'));
--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper', 'by_itself'));
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "time_zone";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "send_at";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "time_zone";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "send_at";
