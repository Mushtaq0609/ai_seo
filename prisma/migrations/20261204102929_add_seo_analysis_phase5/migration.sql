-- CreateTable
CREATE TABLE `analysis_runs` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `triggered_by_user_id` VARCHAR(30) NOT NULL,
    `status` ENUM('PENDING', 'RUNNING', 'COMPLETED', 'FAILED') NOT NULL DEFAULT 'PENDING',
    `preset` VARCHAR(32) NOT NULL,
    `date_from` DATE NOT NULL,
    `date_to` DATE NOT NULL,
    `compare_mode` VARCHAR(32) NOT NULL,
    `compare_from` DATE NOT NULL,
    `compare_to` DATE NOT NULL,
    `thresholds_version` VARCHAR(32) NOT NULL,
    `data_quality_snapshot` JSON NOT NULL,
    `findings_count` INTEGER NOT NULL DEFAULT 0,
    `started_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `completed_at` DATETIME(3) NULL,
    `error_message` TEXT NULL,

    INDEX `analysis_runs_workspace_id_project_id_started_at_idx`(`workspace_id`, `project_id`, `started_at`),
    INDEX `analysis_runs_project_id_status_idx`(`project_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `seo_findings` (
    `id` VARCHAR(30) NOT NULL,
    `analysis_run_id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `rule_id` VARCHAR(80) NOT NULL,
    `category` VARCHAR(64) NOT NULL,
    `severity` ENUM('CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO') NOT NULL,
    `confidence` ENUM('HIGH', 'MEDIUM', 'LOW') NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `measured_fact` TEXT NOT NULL,
    `calculated_observation` TEXT NOT NULL,
    `diagnostic_hypothesis` TEXT NOT NULL,
    `recommended_next_step` TEXT NOT NULL,
    `affected_url` VARCHAR(1000) NULL,
    `affected_query` VARCHAR(500) NULL,
    `related_entities` JSON NULL,
    `evidence` JSON NOT NULL,
    `data_limitations` JSON NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `seo_findings_analysis_run_id_severity_idx`(`analysis_run_id`, `severity`),
    INDEX `seo_findings_workspace_id_project_id_category_idx`(`workspace_id`, `project_id`, `category`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `analysis_runs` ADD CONSTRAINT `analysis_runs_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `analysis_runs` ADD CONSTRAINT `analysis_runs_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `analysis_runs` ADD CONSTRAINT `analysis_runs_triggered_by_user_id_fkey` FOREIGN KEY (`triggered_by_user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seo_findings` ADD CONSTRAINT `seo_findings_analysis_run_id_fkey` FOREIGN KEY (`analysis_run_id`) REFERENCES `analysis_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seo_findings` ADD CONSTRAINT `seo_findings_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `seo_findings` ADD CONSTRAINT `seo_findings_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
