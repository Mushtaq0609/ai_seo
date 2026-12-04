-- CreateTable
CREATE TABLE `google_connections` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `user_id` VARCHAR(30) NOT NULL,
    `google_email` VARCHAR(255) NOT NULL,
    `encrypted_access_token` TEXT NOT NULL,
    `encrypted_refresh_token` TEXT NULL,
    `token_expires_at` DATETIME(3) NULL,
    `scopes` TEXT NOT NULL,
    `status` ENUM('ACTIVE', 'REVOKED', 'ERROR') NOT NULL DEFAULT 'ACTIVE',
    `last_error` VARCHAR(500) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `google_connections_workspace_id_status_idx`(`workspace_id`, `status`),
    UNIQUE INDEX `google_connections_workspace_id_google_email_key`(`workspace_id`, `google_email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_properties` (
    `id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `google_connection_id` VARCHAR(30) NOT NULL,
    `site_url` VARCHAR(500) NOT NULL,
    `site_url_hash` CHAR(64) NOT NULL,
    `property_type` ENUM('DOMAIN', 'URL_PREFIX') NOT NULL,
    `permission_level` VARCHAR(64) NOT NULL,
    `is_selected` BOOLEAN NOT NULL DEFAULT false,
    `last_verified_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `gsc_properties_project_id_is_selected_idx`(`project_id`, `is_selected`),
    INDEX `gsc_properties_google_connection_id_idx`(`google_connection_id`),
    UNIQUE INDEX `gsc_properties_project_id_site_url_hash_key`(`project_id`, `site_url_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_daily_site_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `gsc_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `clicks` INTEGER UNSIGNED NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL,
    `ctr` DOUBLE NOT NULL,
    `position` DOUBLE NOT NULL,

    INDEX `gsc_daily_site_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `gsc_daily_site_metrics_project_id_gsc_property_id_date_key`(`project_id`, `gsc_property_id`, `date`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_daily_page_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `gsc_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `page_url` VARCHAR(1000) NOT NULL,
    `page_hash` CHAR(64) NOT NULL,
    `clicks` INTEGER UNSIGNED NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL,
    `ctr` DOUBLE NOT NULL,
    `position` DOUBLE NOT NULL,

    INDEX `gsc_daily_page_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `gsc_daily_page_metrics_project_id_gsc_property_id_date_page__key`(`project_id`, `gsc_property_id`, `date`, `page_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_daily_query_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `gsc_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `query` VARCHAR(500) NOT NULL,
    `query_hash` CHAR(64) NOT NULL,
    `clicks` INTEGER UNSIGNED NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL,
    `ctr` DOUBLE NOT NULL,
    `position` DOUBLE NOT NULL,

    INDEX `gsc_daily_query_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `gsc_daily_query_metrics_project_id_gsc_property_id_date_quer_key`(`project_id`, `gsc_property_id`, `date`, `query_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_page_query_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `gsc_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `page_url` VARCHAR(1000) NOT NULL,
    `page_hash` CHAR(64) NOT NULL,
    `query` VARCHAR(500) NOT NULL,
    `query_hash` CHAR(64) NOT NULL,
    `clicks` INTEGER UNSIGNED NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL,
    `ctr` DOUBLE NOT NULL,
    `position` DOUBLE NOT NULL,

    INDEX `gsc_page_query_metrics_project_id_date_idx`(`project_id`, `date`),
    INDEX `gsc_page_query_metrics_project_id_query_hash_date_idx`(`project_id`, `query_hash`, `date`),
    UNIQUE INDEX `gsc_page_query_metrics_project_id_gsc_property_id_date_page__key`(`project_id`, `gsc_property_id`, `date`, `page_hash`, `query_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `gsc_country_device_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `gsc_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `country` VARCHAR(16) NOT NULL,
    `device` VARCHAR(32) NOT NULL,
    `clicks` INTEGER UNSIGNED NOT NULL,
    `impressions` INTEGER UNSIGNED NOT NULL,
    `ctr` DOUBLE NOT NULL,
    `position` DOUBLE NOT NULL,

    INDEX `gsc_country_device_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `gsc_country_device_metrics_project_id_gsc_property_id_date_c_key`(`project_id`, `gsc_property_id`, `date`, `country`, `device`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sync_jobs` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `type` VARCHAR(64) NOT NULL,
    `status` ENUM('PENDING', 'RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `payload` JSON NOT NULL,
    `progress` JSON NULL,
    `attempts` INTEGER NOT NULL DEFAULT 0,
    `max_attempts` INTEGER NOT NULL DEFAULT 3,
    `locked_at` DATETIME(3) NULL,
    `locked_by` VARCHAR(64) NULL,
    `next_run_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `last_error` TEXT NULL,
    `completed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `sync_jobs_status_next_run_at_idx`(`status`, `next_run_at`),
    INDEX `sync_jobs_workspace_id_project_id_status_idx`(`workspace_id`, `project_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `sync_logs` (
    `id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `sync_job_id` VARCHAR(30) NULL,
    `source` VARCHAR(16) NOT NULL,
    `status` VARCHAR(32) NOT NULL,
    `date_from` DATE NOT NULL,
    `date_to` DATE NOT NULL,
    `rows_imported` INTEGER NOT NULL DEFAULT 0,
    `is_partial` BOOLEAN NOT NULL DEFAULT false,
    `message` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finished_at` DATETIME(3) NULL,

    INDEX `sync_logs_project_id_started_at_idx`(`project_id`, `started_at`),
    INDEX `sync_logs_sync_job_id_idx`(`sync_job_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `google_connections` ADD CONSTRAINT `google_connections_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `google_connections` ADD CONSTRAINT `google_connections_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_properties` ADD CONSTRAINT `gsc_properties_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_properties` ADD CONSTRAINT `gsc_properties_google_connection_id_fkey` FOREIGN KEY (`google_connection_id`) REFERENCES `google_connections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_site_metrics` ADD CONSTRAINT `gsc_daily_site_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_site_metrics` ADD CONSTRAINT `gsc_daily_site_metrics_gsc_property_id_fkey` FOREIGN KEY (`gsc_property_id`) REFERENCES `gsc_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_page_metrics` ADD CONSTRAINT `gsc_daily_page_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_page_metrics` ADD CONSTRAINT `gsc_daily_page_metrics_gsc_property_id_fkey` FOREIGN KEY (`gsc_property_id`) REFERENCES `gsc_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_query_metrics` ADD CONSTRAINT `gsc_daily_query_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_daily_query_metrics` ADD CONSTRAINT `gsc_daily_query_metrics_gsc_property_id_fkey` FOREIGN KEY (`gsc_property_id`) REFERENCES `gsc_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_page_query_metrics` ADD CONSTRAINT `gsc_page_query_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_page_query_metrics` ADD CONSTRAINT `gsc_page_query_metrics_gsc_property_id_fkey` FOREIGN KEY (`gsc_property_id`) REFERENCES `gsc_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_country_device_metrics` ADD CONSTRAINT `gsc_country_device_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `gsc_country_device_metrics` ADD CONSTRAINT `gsc_country_device_metrics_gsc_property_id_fkey` FOREIGN KEY (`gsc_property_id`) REFERENCES `gsc_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sync_jobs` ADD CONSTRAINT `sync_jobs_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sync_jobs` ADD CONSTRAINT `sync_jobs_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sync_logs` ADD CONSTRAINT `sync_logs_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `sync_logs` ADD CONSTRAINT `sync_logs_sync_job_id_fkey` FOREIGN KEY (`sync_job_id`) REFERENCES `sync_jobs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
