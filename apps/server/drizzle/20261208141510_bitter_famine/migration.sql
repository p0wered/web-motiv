PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_files` (
	`id` text PRIMARY KEY,
	`order_id` integer NOT NULL,
	`document_id` text NOT NULL,
	`version` integer NOT NULL,
	`finance_entry_id` integer,
	`original_name` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`uploaded_by` integer NOT NULL,
	`uploaded_at` integer NOT NULL,
	CONSTRAINT `fk_files_order_id_orders_id_fk` FOREIGN KEY (`order_id`) REFERENCES `orders`(`id`),
	CONSTRAINT `fk_files_finance_entry_id_finance_entries_id_fk` FOREIGN KEY (`finance_entry_id`) REFERENCES `finance_entries`(`id`),
	CONSTRAINT `fk_files_uploaded_by_users_id_fk` FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`)
);
--> statement-breakpoint
INSERT INTO `__new_files`(`id`, `order_id`, `document_id`, `version`, `finance_entry_id`, `original_name`, `mime`, `size`, `sha256`, `uploaded_by`, `uploaded_at`) SELECT `id`, `order_id`, `document_id`, `version`, `finance_entry_id`, `original_name`, `mime`, `size`, `sha256`, `uploaded_by`, `uploaded_at` FROM `files`;--> statement-breakpoint
DROP TABLE `files`;--> statement-breakpoint
ALTER TABLE `__new_files` RENAME TO `files`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
DROP INDEX IF EXISTS `files_sub_order_stage`;--> statement-breakpoint
CREATE INDEX `files_order` ON `files` (`order_id`);--> statement-breakpoint
CREATE INDEX `files_document` ON `files` (`document_id`);--> statement-breakpoint
CREATE INDEX `files_finance` ON `files` (`finance_entry_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `files_document_version` ON `files` (`document_id`,`version`);--> statement-breakpoint
UPDATE stages SET fields = (
  SELECT json_group_array(json(value)) FROM json_each(stages.fields)
  WHERE json_extract(value, '$.type') <> 'file'
) WHERE EXISTS (SELECT 1 FROM json_each(stages.fields) WHERE json_extract(value, '$.type') = 'file');--> statement-breakpoint
UPDATE order_stages SET fields = (
  SELECT json_group_array(json(value)) FROM json_each(order_stages.fields)
  WHERE json_extract(value, '$.type') <> 'file'
) WHERE EXISTS (SELECT 1 FROM json_each(order_stages.fields) WHERE json_extract(value, '$.type') = 'file');