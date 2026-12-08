PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_files` (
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
	CONSTRAINT "files_owner" CHECK(("sub_order_id" IS NULL AND "order_stage_id" IS NULL AND "field_id" IS NULL)
        OR ("finance_entry_id" IS NULL AND "sub_order_id" IS NOT NULL AND "order_stage_id" IS NOT NULL AND "field_id" IS NOT NULL))
);
--> statement-breakpoint
INSERT INTO `__new_files`(`id`, `order_id`, `document_id`, `version`, `sub_order_id`, `order_stage_id`, `field_id`, `finance_entry_id`, `original_name`, `mime`, `size`, `sha256`, `uploaded_by`, `uploaded_at`) SELECT `id`, `order_id`, `document_id`, `version`, `sub_order_id`, `order_stage_id`, `field_id`, `finance_entry_id`, `original_name`, `mime`, `size`, `sha256`, `uploaded_by`, `uploaded_at` FROM `files`;--> statement-breakpoint
DROP TABLE `files`;--> statement-breakpoint
ALTER TABLE `__new_files` RENAME TO `files`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `files_order` ON `files` (`order_id`);--> statement-breakpoint
CREATE INDEX `files_document` ON `files` (`document_id`);--> statement-breakpoint
CREATE INDEX `files_sub_order_stage` ON `files` (`sub_order_id`,`order_stage_id`);--> statement-breakpoint
CREATE INDEX `files_finance` ON `files` (`finance_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `files_document_version` ON `files` (`document_id`,`version`);