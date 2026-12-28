ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "sent_to" text;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD COLUMN "abroad" boolean;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "proof" text;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "proof_expires_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_proof" ON "delivery_deliveries" USING btree ("proof_expires_at") WHERE "delivery_deliveries"."proof" is not null;--> statement-breakpoint
-- Where people are is kept nowhere any more, which goes for what was sent before too.
UPDATE "delivery_attempts" SET "email" = NULL;--> statement-breakpoint
ALTER TABLE "delivery_attempts" DROP COLUMN "address";--> statement-breakpoint
ALTER TABLE "delivery_people" DROP COLUMN "email";--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted'));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_proof_is" CHECK (("delivery_deliveries"."proof" is null) = ("delivery_deliveries"."proof_expires_at" is null));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted'));