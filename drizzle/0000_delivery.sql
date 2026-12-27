CREATE TABLE "delivery_attempts" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"delivery_id" text NOT NULL,
	"method" text NOT NULL,
	"phase" text NOT NULL,
	"reason" text,
	"email" text,
	"address" jsonb,
	"provider" text,
	"provider_id" text,
	"tries" bigint DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone,
	"sent_on" date,
	"tracking" text,
	"carried_by" text,
	"received_by" text,
	"received_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_attempts_tenant_id_pk" PRIMARY KEY("tenant","id"),
	CONSTRAINT "delivery_attempts_method" CHECK ("delivery_attempts"."method" in ('Email', 'Mail', 'CertifiedMail', 'InPerson')),
	CONSTRAINT "delivery_attempts_phase" CHECK ("delivery_attempts"."phase" in ('Waiting', 'Sending', 'Sent', 'Delivered', 'Failed', 'Cancelled')),
	CONSTRAINT "delivery_attempts_reason" CHECK ("delivery_attempts"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable'))
);
--> statement-breakpoint
CREATE TABLE "delivery_client_keys" (
	"tenant" text NOT NULL,
	"kid" text NOT NULL,
	"sealed" text NOT NULL,
	"sealed_with" text NOT NULL,
	"due" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_client_keys_tenant_kid_pk" PRIMARY KEY("tenant","kid")
);
--> statement-breakpoint
CREATE TABLE "delivery_delivered_policies" (
	"tenant" text NOT NULL,
	"base" text NOT NULL,
	"version" integer NOT NULL,
	"adopted_at" timestamp with time zone NOT NULL,
	"revision" text NOT NULL,
	"minified" "bytea",
	"whole" "bytea",
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_delivered_policies_pk" PRIMARY KEY("tenant","base")
);
--> statement-breakpoint
CREATE TABLE "delivery_deliveries" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"service" text NOT NULL,
	"idempotency_key" text,
	"digest" text NOT NULL,
	"account" text,
	"recipient_name" text,
	"from_name" text,
	"mailbox" text,
	"subject" text NOT NULL,
	"html" text NOT NULL,
	"text" text,
	"censored" boolean DEFAULT false NOT NULL,
	"sealed" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"method" text NOT NULL,
	"phase" text NOT NULL,
	"reason" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_deliveries_tenant_id_pk" PRIMARY KEY("tenant","id"),
	CONSTRAINT "delivery_deliveries_method" CHECK ("delivery_deliveries"."method" in ('Email', 'Mail', 'CertifiedMail', 'InPerson')),
	CONSTRAINT "delivery_deliveries_phase_is" CHECK ("delivery_deliveries"."phase" in ('Waiting', 'Sending', 'Sent', 'Delivered', 'Failed', 'Cancelled')),
	CONSTRAINT "delivery_deliveries_reason" CHECK ("delivery_deliveries"."reason" in ('NoAddress', 'NoAccount', 'NotReached', 'Refused', 'Bounced', 'Complained', 'Returned', 'NotFound', 'Expired', 'Unreadable')),
	CONSTRAINT "delivery_deliveries_sealed" CHECK ("delivery_deliveries"."sealed" is null or "delivery_deliveries"."censored")
);
--> statement-breakpoint
CREATE TABLE "delivery_events" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"delivery_id" text NOT NULL,
	"act" text NOT NULL,
	"method" text,
	"by" text,
	"done_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_events_tenant_id_pk" PRIMARY KEY("tenant","id"),
	CONSTRAINT "delivery_events_act" CHECK ("delivery_events"."act" in ('received', 'sent', 'delivered', 'failed', 'returned', 'cancelled', 'read', 'printed', 'envelope', 'another_way', 'tried_again'))
);
--> statement-breakpoint
CREATE TABLE "delivery_incoming" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"object_key" text,
	"delivery_id" text,
	"account" text,
	"from_name" text,
	"from_address" text,
	"mailbox" text,
	"to_addresses" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"subject" text,
	"html" text,
	"text" text,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"junk" boolean DEFAULT false NOT NULL,
	"forged" boolean DEFAULT false NOT NULL,
	"infected" boolean DEFAULT false NOT NULL,
	"automatic" boolean DEFAULT false NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"service" text,
	"handoff" text,
	"tries" bigint DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"opened_by" text,
	CONSTRAINT "delivery_incoming_tenant_id_pk" PRIMARY KEY("tenant","id"),
	CONSTRAINT "delivery_incoming_handoff_is" CHECK ("delivery_incoming"."handoff" is null or "delivery_incoming"."handoff" in ('Waiting', 'Taken', 'NotTaken', 'Failed')),
	CONSTRAINT "delivery_incoming_source_is" CHECK ("delivery_incoming"."source" in ('ses', 'resend', 'smtp'))
);
--> statement-breakpoint
CREATE TABLE "delivery_mock_messages" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"from" text NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"html" text NOT NULL,
	"text" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_mock_messages_tenant_id_pk" PRIMARY KEY("tenant","id")
);
--> statement-breakpoint
CREATE TABLE "delivery_operations" (
	"token" text PRIMARY KEY NOT NULL,
	"operation" text NOT NULL,
	"performed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_people" (
	"tenant" text NOT NULL,
	"sub" text NOT NULL,
	"email" text,
	"name" text,
	"member" boolean DEFAULT false NOT NULL,
	"roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"sessions_ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_people_tenant_sub_pk" PRIMARY KEY("tenant","sub")
);
--> statement-breakpoint
CREATE TABLE "delivery_policy_decisions" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"path" text NOT NULL,
	"subject" text,
	"input" jsonb,
	"result" jsonb,
	"error" text,
	"labels" jsonb NOT NULL,
	"erased" jsonb,
	"evaluation_ns" bigint NOT NULL,
	"decided_at" timestamp with time zone NOT NULL,
	CONSTRAINT "delivery_policy_decisions_tenant_id_pk" PRIMARY KEY("tenant","id")
);
--> statement-breakpoint
CREATE TABLE "delivery_policy_revisions" (
	"revision" text PRIMARY KEY NOT NULL,
	"disclosure" jsonb NOT NULL,
	"first_used_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_read_messages" (
	"source" text NOT NULL,
	"source_id" text NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_read_messages_source_source_id_pk" PRIMARY KEY("source","source_id")
);
--> statement-breakpoint
CREATE TABLE "delivery_replays" (
	"tenant" text NOT NULL,
	"id" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "delivery_replays_tenant_id_pk" PRIMARY KEY("tenant","id")
);
--> statement-breakpoint
CREATE TABLE "delivery_settings" (
	"tenant" text PRIMARY KEY NOT NULL,
	"return_name" text,
	"return_address" jsonb,
	"updated_by" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "delivery_attempts" ADD CONSTRAINT "delivery_attempts_delivery_fk" FOREIGN KEY ("tenant","delivery_id") REFERENCES "public"."delivery_deliveries"("tenant","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_events" ADD CONSTRAINT "delivery_events_delivery_fk" FOREIGN KEY ("tenant","delivery_id") REFERENCES "public"."delivery_deliveries"("tenant","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "delivery_attempts_delivery" ON "delivery_attempts" USING btree ("tenant","delivery_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_attempts_provider" ON "delivery_attempts" USING btree ("provider","provider_id");--> statement-breakpoint
CREATE INDEX "delivery_attempts_due" ON "delivery_attempts" USING btree ("next_try_at") WHERE "delivery_attempts"."next_try_at" is not null;--> statement-breakpoint
CREATE INDEX "delivery_client_keys_sealed_with" ON "delivery_client_keys" USING btree ("sealed_with");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_deliveries_key" ON "delivery_deliveries" USING btree ("tenant","service","idempotency_key");--> statement-breakpoint
CREATE INDEX "delivery_deliveries_latest" ON "delivery_deliveries" USING btree ("tenant","created_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "delivery_deliveries_phase" ON "delivery_deliveries" USING btree ("tenant","phase","created_at");--> statement-breakpoint
CREATE INDEX "delivery_deliveries_updated_at" ON "delivery_deliveries" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "delivery_deliveries_from" ON "delivery_deliveries" USING btree ("tenant",lower("from_name"));--> statement-breakpoint
CREATE INDEX "delivery_events_delivery" ON "delivery_events" USING btree ("tenant","delivery_id","done_at");--> statement-breakpoint
CREATE UNIQUE INDEX "delivery_incoming_source" ON "delivery_incoming" USING btree ("tenant","source","source_id");--> statement-breakpoint
CREATE INDEX "delivery_incoming_latest" ON "delivery_incoming" USING btree ("tenant","received_at" DESC NULLS LAST,"id");--> statement-breakpoint
CREATE INDEX "delivery_incoming_delivery" ON "delivery_incoming" USING btree ("tenant","delivery_id");--> statement-breakpoint
CREATE INDEX "delivery_incoming_received_at" ON "delivery_incoming" USING btree ("received_at");--> statement-breakpoint
CREATE INDEX "delivery_incoming_service" ON "delivery_incoming" USING btree ("tenant","service","received_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "delivery_incoming_due" ON "delivery_incoming" USING btree ("next_try_at") WHERE "delivery_incoming"."next_try_at" is not null;--> statement-breakpoint
CREATE INDEX "delivery_mock_messages_latest" ON "delivery_mock_messages" USING btree ("tenant","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "delivery_policy_decisions_subject" ON "delivery_policy_decisions" USING btree ("tenant","subject","decided_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "delivery_policy_decisions_decided_at" ON "delivery_policy_decisions" USING btree ("decided_at");--> statement-breakpoint
CREATE INDEX "delivery_read_messages_read_at" ON "delivery_read_messages" USING btree ("read_at");--> statement-breakpoint
CREATE INDEX "delivery_replays_expires_at" ON "delivery_replays" USING btree ("expires_at");