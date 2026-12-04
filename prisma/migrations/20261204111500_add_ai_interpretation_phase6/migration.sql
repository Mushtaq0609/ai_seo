-- CreateTable
CREATE TABLE `ai_run_summaries` (
    `id` VARCHAR(30) NOT NULL,
    `analysis_run_id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `model` VARCHAR(64) NOT NULL,
    `prompt_version` VARCHAR(64) NOT NULL,
    `input_hash` CHAR(64) NOT NULL,
    `executive_summary` TEXT NOT NULL,
    `priority_themes` JSON NOT NULL,
    `data_caveats` TEXT NOT NULL,
    `status` ENUM('COMPLETED', 'FAILED') NOT NULL DEFAULT 'COMPLETED',
    `error_message` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_run_summaries_analysis_run_id_key`(`analysis_run_id`),
    INDEX `ai_run_summaries_workspace_id_project_id_created_at_idx`(`workspace_id`, `project_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ai_finding_interpretations` (
    `id` VARCHAR(30) NOT NULL,
    `seo_finding_id` VARCHAR(30) NOT NULL,
    `analysis_run_id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `model` VARCHAR(64) NOT NULL,
    `input_hash` CHAR(64) NOT NULL,
    `plain_english_explanation` TEXT NOT NULL,
    `why_it_matters` TEXT NOT NULL,
    `what_data_indicates` TEXT NOT NULL,
    `what_it_does_not_prove` TEXT NOT NULL,
    `recommended_action` TEXT NOT NULL,
    `implementation_priority` ENUM('P1', 'P2', 'P3') NOT NULL,
    `expected_direction` TEXT NOT NULL,
    `verification_method` TEXT NOT NULL,
    `confidence_and_limitations` TEXT NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `ai_finding_interpretations_seo_finding_id_key`(`seo_finding_id`),
    INDEX `ai_finding_interpretations_analysis_run_id_idx`(`analysis_run_id`),
    INDEX `ai_finding_interpretations_workspace_id_input_hash_idx`(`workspace_id`, `input_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ai_usage_logs` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `project_id` VARCHAR(30) NOT NULL,
    `analysis_run_id` VARCHAR(30) NULL,
    `model` VARCHAR(64) NOT NULL,
    `prompt_tokens` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `completion_tokens` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `total_tokens` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `estimated_cost_usd` DECIMAL(10, 6) NOT NULL DEFAULT 0,
    `cache_hit` BOOLEAN NOT NULL DEFAULT false,
    `status` ENUM('SUCCESS', 'FAILED') NOT NULL DEFAULT 'SUCCESS',
    `error_message` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `ai_usage_logs_workspace_id_created_at_idx`(`workspace_id`, `created_at`),
    INDEX `ai_usage_logs_project_id_created_at_idx`(`project_id`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ai_run_summaries` ADD CONSTRAINT `ai_run_summaries_analysis_run_id_fkey` FOREIGN KEY (`analysis_run_id`) REFERENCES `analysis_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_run_summaries` ADD CONSTRAINT `ai_run_summaries_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_run_summaries` ADD CONSTRAINT `ai_run_summaries_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_finding_interpretations` ADD CONSTRAINT `ai_finding_interpretations_seo_finding_id_fkey` FOREIGN KEY (`seo_finding_id`) REFERENCES `seo_findings`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_finding_interpretations` ADD CONSTRAINT `ai_finding_interpretations_analysis_run_id_fkey` FOREIGN KEY (`analysis_run_id`) REFERENCES `analysis_runs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_finding_interpretations` ADD CONSTRAINT `ai_finding_interpretations_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_usage_logs` ADD CONSTRAINT `ai_usage_logs_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_usage_logs` ADD CONSTRAINT `ai_usage_logs_project_id_fkey` FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ai_usage_logs` ADD CONSTRAINT `ai_usage_logs_analysis_run_id_fkey` FOREIGN KEY (`analysis_run_id`) REFERENCES `analysis_runs`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

