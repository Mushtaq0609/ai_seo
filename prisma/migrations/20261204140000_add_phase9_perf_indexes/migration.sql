-- CreateIndex
CREATE INDEX `gsc_daily_page_metrics_project_id_gsc_property_id_page_hash__idx` ON `gsc_daily_page_metrics`(`project_id`, `gsc_property_id`, `page_hash`, `date`);

-- CreateIndex
CREATE INDEX `gsc_page_query_metrics_project_id_gsc_property_id_query_hash_idx` ON `gsc_page_query_metrics`(`project_id`, `gsc_property_id`, `query_hash`, `date`);

-- CreateIndex
CREATE INDEX `sync_jobs_status_locked_at_idx` ON `sync_jobs`(`status`, `locked_at`);
