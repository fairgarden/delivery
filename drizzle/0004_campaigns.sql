ALTER TABLE "delivery_deliveries" ADD COLUMN "campaign" text;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "tags" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "campaign" text;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "tags" text[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_campaign" ON "delivery_deliveries" USING btree ("tenant","campaign") WHERE "delivery_deliveries"."campaign" is not null;--> statement-breakpoint
CREATE INDEX "delivery_deliveries_tags" ON "delivery_deliveries" USING gin ("tags");