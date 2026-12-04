-- CreateTable
CREATE TABLE `ga4_properties` (
    `id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `google_connection_id` VARCHAR(30) NOT NULL,
    `property_id` VARCHAR(64) NOT NULL,
    `display_name` VARCHAR(255) NOT NULL,
    `account_name` VARCHAR(255) NULL,
    `is_selected` BOOLEAN NOT NULL DEFAULT false,
    `last_verified_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `ga4_properties_project_id_is_selected_idx`(`project_id`, `is_selected`),
    INDEX `ga4_properties_google_connection_id_idx`(`google_connection_id`),
    UNIQUE INDEX `ga4_properties_project_id_property_id_key`(`project_id`, `property_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ga4_landing_page_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `ga4_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `landing_page` VARCHAR(1000) NOT NULL,
    `landing_page_hash` CHAR(64) NOT NULL,
    `sessions` INTEGER UNSIGNED NOT NULL,
    `engaged_sessions` INTEGER UNSIGNED NOT NULL,
    `engagement_rate` DOUBLE NOT NULL,
    `key_events` INTEGER UNSIGNED NOT NULL,

    INDEX `ga4_landing_page_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `ga4_landing_page_metrics_project_id_ga4_property_id_date_lan_key`(`project_id`, `ga4_property_id`, `date`, `landing_page_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ga4_country_device_metrics` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `project_id` VARCHAR(30) NOT NULL,
    `ga4_property_id` VARCHAR(30) NOT NULL,
    `date` DATE NOT NULL,
    `country` VARCHAR(120) NOT NULL,
    `device_category` VARCHAR(32) NOT NULL,
    `sessions` INTEGER UNSIGNED NOT NULL,
    `engaged_sessions` INTEGER UNSIGNED NOT NULL,
    `engagement_rate` DOUBLE NOT NULL,
    `key_events` INTEGER UNSIGNED NOT NULL,

    INDEX `ga4_country_device_metrics_project_id_date_idx`(`project_id`, `date`),
    UNIQUE INDEX `ga4_country_device_metrics_project_id_ga4_property_id_date_c_key`(`project_id`, `ga4_property_id`, `date`, `country`, `device_category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ga4_properties` ADD CONSTRAINT `ga4_properties_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ga4_properties` ADD CONSTRAINT `ga4_properties_google_connection_id_fkey` FOREIGN KEY (`google_connection_id`) REFERENCES `google_connections`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ga4_landing_page_metrics` ADD CONSTRAINT `ga4_landing_page_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ga4_landing_page_metrics` ADD CONSTRAINT `ga4_landing_page_metrics_ga4_property_id_fkey` FOREIGN KEY (`ga4_property_id`) REFERENCES `ga4_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ga4_country_device_metrics` ADD CONSTRAINT `ga4_country_device_metrics_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ga4_country_device_metrics` ADD CONSTRAINT `ga4_country_device_metrics_ga4_property_id_fkey` FOREIGN KEY (`ga4_property_id`) REFERENCES `ga4_properties`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
