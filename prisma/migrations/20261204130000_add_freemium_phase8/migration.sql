-- AlterTable
ALTER TABLE `plans` ADD COLUMN `currency` VARCHAR(8) NOT NULL DEFAULT 'USD',
    ADD COLUMN `description` VARCHAR(255) NULL,
    ADD COLUMN `is_public` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `monthly_price_cents` INTEGER UNSIGNED NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE `workspace_subscriptions` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `plan_id` VARCHAR(30) NOT NULL,
    `status` ENUM('ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELED', 'EXPIRED') NOT NULL DEFAULT 'ACTIVE',
    `provider` ENUM('MANUAL', 'NONE') NOT NULL DEFAULT 'NONE',
    `external_customer_id` VARCHAR(191) NULL,
    `external_subscription_id` VARCHAR(191) NULL,
    `current_period_start` DATETIME(3) NOT NULL,
    `current_period_end` DATETIME(3) NOT NULL,
    `cancel_at_period_end` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    UNIQUE INDEX `workspace_subscriptions_workspace_id_key`(`workspace_id`),
    INDEX `workspace_subscriptions_plan_id_status_idx`(`plan_id`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `monthly_usage` (
    `id` VARCHAR(30) NOT NULL,
    `workspace_id` VARCHAR(30) NOT NULL,
    `period_key` CHAR(7) NOT NULL,
    `sync_jobs_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `analysis_runs_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `ai_runs_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `reports_count` INTEGER UNSIGNED NOT NULL DEFAULT 0,
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `monthly_usage_period_key_idx`(`period_key`),
    UNIQUE INDEX `monthly_usage_workspace_id_period_key_key`(`workspace_id`, `period_key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `workspace_subscriptions` ADD CONSTRAINT `workspace_subscriptions_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `workspace_subscriptions` ADD CONSTRAINT `workspace_subscriptions_plan_id_fkey` FOREIGN KEY (`plan_id`) REFERENCES `plans`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `monthly_usage` ADD CONSTRAINT `monthly_usage_workspace_id_fkey` FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

