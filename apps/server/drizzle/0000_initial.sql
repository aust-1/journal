CREATE TABLE `account` (
	`id` integer PRIMARY KEY NOT NULL,
	`identifier` text NOT NULL,
	`salt` text NOT NULL,
	`kdf` text NOT NULL,
	`auth_hash` text NOT NULL,
	`recovery_auth_hash` text NOT NULL,
	`wrapped_password` text NOT NULL,
	`wrapped_recovery` text NOT NULL,
	`totp_secret` text NOT NULL,
	`totp_last_step` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT "account_single" CHECK("account"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `applied_changes` (
	`change_id` text PRIMARY KEY NOT NULL,
	`seq` integer,
	`applied_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `auth_attempts` (
	`key` text PRIMARY KEY NOT NULL,
	`failures` integer NOT NULL,
	`next_allowed_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `conflicts` (
	`record_id` text NOT NULL,
	`type` text NOT NULL,
	`hlc` text NOT NULL,
	`device_id` text NOT NULL,
	`deleted` integer NOT NULL,
	`seq` integer PRIMARY KEY NOT NULL,
	`env` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `counters` (
	`name` text PRIMARY KEY NOT NULL,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`token_hash` text NOT NULL,
	`transport` text NOT NULL,
	`created_at` integer NOT NULL,
	`last_used_at` integer NOT NULL,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_token_hash_unique` ON `devices` (`token_hash`);--> statement-breakpoint
CREATE TABLE `invites` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer
);
--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`hlc` text NOT NULL,
	`base_hlc` text,
	`device_id` text NOT NULL,
	`deleted` integer NOT NULL,
	`seq` integer NOT NULL,
	`env` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `records_seq_unique` ON `records` (`seq`);--> statement-breakpoint
CREATE TABLE `recovery_tokens` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer
);
