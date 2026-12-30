-- Undoes 0008_signed_out.sql. What is over at the id service goes on here until
-- its twelve hours are, as it did before. Of whoever was never a member nothing
-- is kept.
DELETE FROM "delivery_people" WHERE "forget_at" IS NOT NULL AND NOT "member";
--> statement-breakpoint
ALTER TABLE "delivery_people" DROP COLUMN "forget_at";
--> statement-breakpoint
ALTER TABLE "delivery_people" DROP COLUMN "told";
--> statement-breakpoint
ALTER TABLE "delivery_people" DROP COLUMN "ended_sign_ins";
--> statement-breakpoint
ALTER TABLE "delivery_people" DROP COLUMN "signed_out_at";
