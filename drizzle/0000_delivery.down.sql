-- Undoes 0000_delivery.sql. Written by hand: drizzle-kit only generates forward
-- migrations. What was done with a delivery goes before the delivery.
DROP TABLE "delivery_events";
--> statement-breakpoint
DROP TABLE "delivery_attempts";
--> statement-breakpoint
DROP TABLE "delivery_deliveries";
--> statement-breakpoint
DROP TABLE "delivery_incoming";
--> statement-breakpoint
DROP TABLE "delivery_read_messages";
--> statement-breakpoint
DROP TABLE "delivery_people";
--> statement-breakpoint
DROP TABLE "delivery_settings";
--> statement-breakpoint
DROP TABLE "delivery_replays";
--> statement-breakpoint
DROP TABLE "delivery_mock_messages";
--> statement-breakpoint
DROP TABLE "delivery_client_keys";
--> statement-breakpoint
DROP TABLE "delivery_operations";
--> statement-breakpoint
DROP TABLE "delivery_policy_decisions";
--> statement-breakpoint
DROP TABLE "delivery_policy_revisions";
--> statement-breakpoint
DROP TABLE "delivery_delivered_policies";
