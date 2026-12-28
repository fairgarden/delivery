-- Undoes 0006_proofs.sql. Where something went before is not known any more: a
-- letter that waits has its address looked up again as its envelope is opened.
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";
--> statement-breakpoint
UPDATE "delivery_deliveries" SET "reason" = 'NoAddress' WHERE "reason" = 'NotAllowed';
--> statement-breakpoint
UPDATE "delivery_attempts" SET "reason" = 'NoAddress' WHERE "reason" = 'NotAllowed';
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'Unwanted'));
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'Unwanted'));
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_proof_is";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_proof";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "proof_expires_at";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "proof";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP COLUMN "abroad";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP COLUMN "sent_to";
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "address" jsonb;
--> statement-breakpoint
ALTER TABLE "delivery_people" ADD COLUMN "email" text;
