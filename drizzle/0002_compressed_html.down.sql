-- Postgres cannot open what the service compressed. The plain text takes its
-- place, in what was sent and in what is still to go; of mail that came in the
-- original is kept, and has the HTML. An email still to go with no plain text
-- would arrive empty, so with one of those this stops, and changes nothing.
DO $$ BEGIN
  IF EXISTS (
    SELECT 1 FROM "delivery_deliveries"
    WHERE "phase" IN ('Waiting', 'Sending') AND "text" IS NULL AND substring("html" FROM 1 FOR 2) = '\x1f8b'::bytea
  ) THEN
    RAISE EXCEPTION 'An email or letter with no plain text is still to go, and going back would empty it. Let it go or cancel it first.';
  END IF;
END $$;
--> statement-breakpoint
ALTER TABLE "delivery_mailings" ALTER COLUMN "html" SET DATA TYPE text USING CASE
  WHEN substring("html" FROM 1 FOR 2) = '\x1f8b'::bytea THEN '<pre style="white-space:pre-wrap">' || replace(replace("text", '&', '&amp;'), '<', '&lt;') || '</pre>'
  ELSE convert_from("html", 'UTF8') END;
--> statement-breakpoint
ALTER TABLE "delivery_incoming" ALTER COLUMN "html" SET DATA TYPE text USING CASE
  WHEN substring("html" FROM 1 FOR 2) = '\x1f8b'::bytea THEN NULL
  ELSE convert_from("html", 'UTF8') END;
--> statement-breakpoint
ALTER TABLE "delivery_deliveries" ALTER COLUMN "html" SET DATA TYPE text USING CASE
  WHEN substring("html" FROM 1 FOR 2) = '\x1f8b'::bytea THEN '<pre style="white-space:pre-wrap">' || replace(replace(coalesce("text", ''), '&', '&amp;'), '<', '&lt;') || '</pre>'
  ELSE convert_from("html", 'UTF8') END;
