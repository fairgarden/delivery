-- What a mailing says is in delivery_mailings alone: one of its deliveries
-- cannot be kept without it. With one that is still to go this stops, and
-- changes nothing: it would never go.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "delivery_deliveries" WHERE "mailing_id" IS NOT NULL AND "phase" IN ('Waiting', 'Sending')) THEN
    RAISE EXCEPTION 'A mailing is still going out, and going back would lose the rest of it. Let it go or cancel it first.';
  END IF;
END $$;
--> statement-breakpoint
DELETE FROM "delivery_deliveries" WHERE "mailing_id" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_says";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_mailing_fk";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_mailing";
--> statement-breakpoint
DROP INDEX "delivery_attempts_queue";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "track_opens";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "unsubscribe";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "values";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "mailing_id";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP COLUMN "opened_at";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP COLUMN "bulk";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ALTER COLUMN "html" SET NOT NULL;
--> statement-breakpoint
CREATE INDEX "delivery_attempts_due" ON "delivery_attempts" USING btree ("next_try_at") WHERE "delivery_attempts"."next_try_at" is not null;
--> statement-breakpoint
DROP TABLE "delivery_mailings";
--> statement-breakpoint
DROP TABLE "delivery_gates";
