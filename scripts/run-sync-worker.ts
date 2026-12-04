import "dotenv/config";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { runUnifiedSyncBatch } from "@/lib/workers/sync-runner";

async function main() {
  const summary = await runUnifiedSyncBatch({
    workerId: `cron-cli-${process.pid}`,
    maxJobs: 4,
  });

  logger.info("cron_sync_worker_finished", summary);
  console.log(JSON.stringify(summary));
}

main()
  .catch((err) => {
    logger.error("cron_sync_worker_crashed", {
      error: err instanceof Error ? err.message : "unknown_error",
    });
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
