-- CreateTable
CREATE TABLE `technical_audit_runs` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `triggered_by_user_id` VARCHAR(30) NOT NULL,
    `status` ENUM('RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'COMPLETED',
    `pages_checked` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `critical_issues_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `warnings_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `robots_txt_found` BOOLEAN NOT NULL DEFAULT false,
    `robots_status` INTEGER NULL,
    `robots_blocks_all` BOOLEAN NOT NULL DEFAULT false,
    `robots_sitemaps` JSON NULL,
    `sitemap_found` BOOLEAN NOT NULL DEFAULT false,
    `sitemap_url` VARCHAR(500) NULL,
    `sitemap_url_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `sitemap_gsc_zero_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `sitemap_orphan_sample` JSON NULL,
    `summary_snapshot` JSON NULL,
    `error_message` TEXT NULL,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,

    INDEX `technical_audit_runs_workspace_id_project_id_started_at_idx`(`workspace_id`, `project_id`, `started_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `technical_page_audits` (
    `id` VARCHAR(30) NOT NULL,
    `audit_run_id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `url` VARCHAR(1000) NOT NULL,
    `final_url` VARCHAR(1000) NULL,
    `normalized_path` VARCHAR(500) NOT NULL,
    `http_status` INTEGER NULL,
    `redirect_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `fetch_error` VARCHAR(500) NULL,
    `title` VARCHAR(500) NULL,
    `title_length` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `meta_description` TEXT NULL,
    `meta_description_length` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `canonical_url` VARCHAR(1000) NULL,
    `meta_robots` VARCHAR(255) NULL,
    `is_noindex` BOOLEAN NOT NULL DEFAULT false,
    `h1_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `h1_text` VARCHAR(500) NULL,
    `h2_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `word_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `total_images` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `missing_alt_images` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `internal_links_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `schema_types` JSON NULL,
    `issues` JSON NOT NULL,
    `critical_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `warning_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `technical_page_audits_audit_run_id_idx`(`audit_run_id`),
    INDEX `technical_page_audits_workspace_id_project_id_idx`(`workspace_id`, `project_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `technical_audit_runs` ADD CONSTRAINT `technical_audit_runs_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technical_audit_runs` ADD CONSTRAINT `technical_audit_runs_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technical_audit_runs` ADD CONSTRAINT `technical_audit_runs_triggered_by_user_id_fkey` FOREIGN KEY (`triggered_by_user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technical_page_audits` ADD CONSTRAINT `technical_page_audits_audit_run_id_fkey` FOREIGN KEY (`audit_run_id`) REFERENCES `technical_audit_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technical_page_audits` ADD CONSTRAINT `technical_page_audits_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `technical_page_audits` ADD CONSTRAINT `technical_page_audits_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
