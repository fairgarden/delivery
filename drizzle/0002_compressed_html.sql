-- HTML is compressed from here on, by the service: see `html` in lib/schema.ts.
-- What is here already stays as it is, and is read as it is.
ALTER TABLE "delivery_deliveries" ALTER COLUMN "html" SET DATA TYPE bytea USING convert_to("html", 'UTF8');--> statement-breakpoint
ALTER TABLE "delivery_incoming" ALTER COLUMN "html" SET DATA TYPE bytea USING convert_to("html", 'UTF8');--> statement-breakpoint
ALTER TABLE "delivery_mailings" ALTER COLUMN "html" SET DATA TYPE bytea USING convert_to("html", 'UTF8');
