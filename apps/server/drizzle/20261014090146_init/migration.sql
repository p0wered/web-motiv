CREATE TABLE `comments` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`order_id` integer NOT NULL,
	`sub_order_id` integer,
	`author_id` integer NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_comments_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_comments_sub_order_id_sub_orders_id_fk` FOREIGN KEY (`sub_order_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_comments_author_id_users_id_fk` FOREIGN KEY (`author_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `currencies` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`code` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`at` integer NOT NULL,
	`actor_id` integer,
	`action` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text,
	`order_id` integer,
	`ip` text,
	`payload` text,
	CONSTRAINT `fk_events_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_events_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`)
);
--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY,
	`order_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`sub_order_id` integer,
	`order_stage_id` integer,
	`field_id` text,
	`finance_entry_id` integer,
	`original_name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`uploaded_by` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	CONSTRAINT `fk_files_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_files_sub_order_id_sub_orders_id_fk` FOREIGN KEY (`sub_order_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_files_order_stage_id_order_stages_id_fk` FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`),
	CONSTRAINT `fk_files_finance_entry_id_finance_entries_id_fk` FOREIGN KEY (`finance_entry_id`) REFERENCES `finance_entries`(`id`),
	CONSTRAINT `fk_files_uploaded_by_users_id_fk` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`),
	CONSTRAINT "files_owner" CHECK(("finance_entry_id" IS NOT NULL) <> ("sub_order_id" IS NOT NULL AND "order_stage_id" IS NOT NULL AND "field_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `finance_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`order_id` integer NOT NULL,
	`sub_order_id` integer,
	`kind` text NOT NULL,
	`amount` integer NOT NULL,
	`currency_id` integer NOT NULL,
	`date` text NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_finance_entries_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_finance_entries_sub_order_id_sub_orders_id_fk` FOREIGN KEY (`sub_order_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_finance_entries_currency_id_currencies_id_fk` FOREIGN KEY (`currency_id`) REFERENCES `currencies`(`id`),
	CONSTRAINT `fk_finance_entries_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `order_stages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`order_id` integer NOT NULL,
	`position` integer NOT NULL,
	`source_stage_id` integer,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`executors` text NOT NULL,
	`default_status_id` integer,
	`fields` text NOT NULL,
	`next` text DEFAULT '[]' NOT NULL,
	`to_archive` integer DEFAULT false NOT NULL,
	CONSTRAINT `fk_order_stages_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_order_stages_source_stage_id_stages_id_fk` FOREIGN KEY (`source_stage_id`) REFERENCES `stages`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_order_stages_default_status_id_statuses_id_fk` FOREIGN KEY (`default_status_id`) REFERENCES `statuses`(`id`)
);
--> statement-breakpoint
CREATE TABLE `orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`number` text NOT NULL,
	`system_id` text UNIQUE,
	`customer` text NOT NULL,
	`comment` text DEFAULT '' NOT NULL,
	`search_text` text DEFAULT '' NOT NULL,
	`template_id` integer NOT NULL,
	`responsible_id` integer NOT NULL,
	`state` text DEFAULT 'draft' NOT NULL,
	`version` integer DEFAULT 0 NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	CONSTRAINT `fk_orders_template_id_templates_id_fk` FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`),
	CONSTRAINT `fk_orders_responsible_id_users_id_fk` FOREIGN KEY (`responsible_id`) REFERENCES `users`(`id`),
	CONSTRAINT `fk_orders_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `roles` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL UNIQUE,
	`permissions` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY,
	`user_id` integer NOT NULL,
	`created_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`idle_expires_at` integer NOT NULL,
	`absolute_expires_at` integer NOT NULL,
	`ip` text,
	`user_agent` text,
	CONSTRAINT `fk_sessions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `stages` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`executors` text NOT NULL,
	`default_status_id` integer,
	`fields` text DEFAULT '[]' NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_stages_default_status_id_statuses_id_fk` FOREIGN KEY (`default_status_id`) REFERENCES `statuses`(`id`)
);
--> statement-breakpoint
CREATE TABLE `statuses` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`color` text NOT NULL,
	`code` text UNIQUE,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sub_order_moves` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`sub_order_id` integer NOT NULL,
	`kind` text NOT NULL,
	`from_stage_id` integer,
	`to_stage_id` integer,
	`comment` text DEFAULT '' NOT NULL,
	`actor_id` integer,
	`at` integer NOT NULL,
	CONSTRAINT `fk_sub_order_moves_sub_order_id_sub_orders_id_fk` FOREIGN KEY (`sub_order_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_sub_order_moves_from_stage_id_order_stages_id_fk` FOREIGN KEY (`from_stage_id`) REFERENCES `order_stages`(`id`),
	CONSTRAINT `fk_sub_order_moves_to_stage_id_order_stages_id_fk` FOREIGN KEY (`to_stage_id`) REFERENCES `order_stages`(`id`),
	CONSTRAINT `fk_sub_order_moves_actor_id_users_id_fk` FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `sub_order_stages` (
	`sub_order_id` integer NOT NULL,
	`order_stage_id` integer NOT NULL,
	`values` text DEFAULT '{}' NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `sub_order_stages_pk` PRIMARY KEY(`sub_order_id`, `order_stage_id`),
	CONSTRAINT `fk_sub_order_stages_sub_order_id_sub_orders_id_fk` FOREIGN KEY (`sub_order_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_sub_order_stages_order_stage_id_order_stages_id_fk` FOREIGN KEY (`order_stage_id`) REFERENCES `order_stages`(`id`)
);
--> statement-breakpoint
CREATE TABLE `sub_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`order_id` integer NOT NULL,
	`parent_id` integer,
	`kind` text NOT NULL,
	`suffix` text NOT NULL,
	`state` text NOT NULL,
	`current_stage_id` integer,
	`status_id` integer,
	`version` integer DEFAULT 0 NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT `fk_sub_orders_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_sub_orders_parent_id_sub_orders_id_fk` FOREIGN KEY (`parent_id`) REFERENCES `sub_orders`(`id`),
	CONSTRAINT `fk_sub_orders_current_stage_id_order_stages_id_fk` FOREIGN KEY (`current_stage_id`) REFERENCES `order_stages`(`id`),
	CONSTRAINT `fk_sub_orders_status_id_statuses_id_fk` FOREIGN KEY (`status_id`) REFERENCES `statuses`(`id`),
	CONSTRAINT `fk_sub_orders_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
CREATE TABLE `template_stages` (
	`template_id` integer NOT NULL,
	`stage_id` integer NOT NULL,
	`position` integer NOT NULL,
	`next` text DEFAULT '[]' NOT NULL,
	`to_archive` integer DEFAULT false NOT NULL,
	CONSTRAINT `template_stages_pk` PRIMARY KEY(`template_id`, `position`),
	CONSTRAINT `fk_template_stages_template_id_templates_id_fk` FOREIGN KEY (`template_id`) REFERENCES `templates`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_template_stages_stage_id_stages_id_fk` FOREIGN KEY (`stage_id`) REFERENCES `stages`(`id`)
);
--> statement-breakpoint
CREATE TABLE `templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `user_roles` (
	`user_id` integer NOT NULL,
	`role_id` integer NOT NULL,
	CONSTRAINT `user_roles_pk` PRIMARY KEY(`user_id`, `role_id`),
	CONSTRAINT `fk_user_roles_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_user_roles_role_id_roles_id_fk` FOREIGN KEY (`role_id`) REFERENCES `roles`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT,
	`login` text NOT NULL,
	`full_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`must_change_password` integer DEFAULT true NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`last_login_at` integer
);
--> statement-breakpoint
CREATE INDEX `comments_order` ON `comments` (`order_id`);--> statement-breakpoint
CREATE INDEX `events_at` ON `events` (`at`);--> statement-breakpoint
CREATE INDEX `events_order` ON `events` (`order_id`);--> statement-breakpoint
CREATE INDEX `events_actor` ON `events` (`actor_id`);--> statement-breakpoint
CREATE INDEX `files_order` ON `files` (`order_id`);--> statement-breakpoint
CREATE INDEX `files_document` ON `files` (`document_id`);--> statement-breakpoint
CREATE INDEX `files_sub_order_stage` ON `files` (`sub_order_id`,`order_stage_id`);--> statement-breakpoint
CREATE INDEX `files_finance` ON `files` (`finance_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `files_document_version` ON `files` (`document_id`,`version`);--> statement-breakpoint
CREATE INDEX `finance_entries_order` ON `finance_entries` (`order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `order_stages_position` ON `order_stages` (`order_id`,`position`);--> statement-breakpoint
CREATE INDEX `orders_state` ON `orders` (`state`);--> statement-breakpoint
CREATE INDEX `orders_responsible` ON `orders` (`responsible_id`);--> statement-breakpoint
CREATE INDEX `orders_template` ON `orders` (`template_id`);--> statement-breakpoint
CREATE INDEX `sessions_user` ON `sessions` (`user_id`);--> statement-breakpoint
CREATE INDEX `sessions_idle` ON `sessions` (`idle_expires_at`);--> statement-breakpoint
CREATE INDEX `sub_order_moves_sub` ON `sub_order_moves` (`sub_order_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sub_orders_suffix` ON `sub_orders` (`order_id`,`suffix`);--> statement-breakpoint
CREATE INDEX `sub_orders_current` ON `sub_orders` (`state`,`current_stage_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `template_stages_stage` ON `template_stages` (`template_id`,`stage_id`);--> statement-breakpoint
CREATE INDEX `template_stages_library` ON `template_stages` (`stage_id`);--> statement-breakpoint
CREATE INDEX `user_roles_role` ON `user_roles` (`role_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_login_unique` ON `users` (lower("login"));