ALTER TABLE `sub_order_moves` ADD `stage_values` text;
--> statement-breakpoint
-- До миграции значения известны только для последнего посещения каждого этапа.
UPDATE sub_order_moves AS m
SET stage_values = COALESCE((
  SELECT s."values" FROM sub_order_stages AS s
  WHERE s.sub_order_id = m.sub_order_id AND s.order_stage_id = m.to_stage_id
), '{}')
WHERE m.id IN (
  SELECT MAX(id) FROM sub_order_moves
  WHERE to_stage_id IS NOT NULL GROUP BY sub_order_id, to_stage_id
);
