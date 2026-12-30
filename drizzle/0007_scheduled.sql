ALTER TABLE "delivery_attempts" DROP CONSTRAINT "delivery_attempts_reason";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" DROP CONSTRAINT "delivery_deliveries_reason";--> statement-breakpoint
ALTER TABLE "delivery_events" DROP CONSTRAINT "delivery_events_act";--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "send_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "send_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "delivery_mailings" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted', 'TakenBack'));--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ADD CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable', 'NotAllowed', 'Unwanted', 'TakenBack'));--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again', 'held', 'gathered', 'on_paper', 'by_itself', 'another_time', 'at_once', 'taken_back'));