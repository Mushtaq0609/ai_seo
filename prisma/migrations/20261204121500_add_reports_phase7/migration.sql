-- CreateTable
CREATE TABLE `reports` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `created_by_user_id` VARCHAR(30) NOT NULL,
    `analysis_run_id` VARCHAR(30) NULL,
    `title` VARCHAR(255) NOT NULL,
    `preset` VARCHAR(32) NOT NULL,
    `date_from` DATE NOT NULL,
    `date_to` DATE NOT NULL,
    `compare_mode` VARCHAR(32) NOT NULL,
    `compare_from` DATE NOT NULL,
    `compare_to` DATE NOT NULL,
    `included_sections` JSON NOT NULL,
    `snapshot_data` JSON NOT NULL,
    `status` ENUM('COMPLETED', 'FAILED') NOT NULL DEFAULT 'COMPLETED',
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `reports_workspace_id_project_id_created_at_idx`(`workspace_id`, `project_id`, `created_at`),
    INDEX `reports_analysis_run_id_idx`(`analysis_run_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_created_by_user_id_fkey` FOREIGN KEY (`created_by_user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `reports` ADD CONSTRAINT `reports_analysis_run_id_fkey` FOREIGN KEY (`analysis_run_id`) REFERENCES `analysis_runs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

