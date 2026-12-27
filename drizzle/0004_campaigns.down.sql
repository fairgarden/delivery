DROP INDEX "delivery_deliveries_tags";
--> statement-breakpoint
DROP INDEX "delivery_deliveries_campaign";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "tags";
--> statement-breakpoint
ALTER TABLE "delivery_mailings" DROP COLUMN "campaign";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "tags";
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP COLUMN "campaign";
