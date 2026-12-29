import { Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Worker } from 'bullmq';
import { AppModule } from './app.module';
import queueConfig from './config/queue.config';
import { VideoProcessingService } from './videos/video-processing.service';
import {
  PROCESS_VIDEO_JOB,
  type ProcessVideoJobData,
} from './videos/video-queue.service';

/**
 * Video worker entrypoint (separate container in Compose). Consumes the
 * BullMQ queue and runs FFmpeg/ffprobe processing outside the API process.
 */
async function bootstrap(): Promise<void> {
  const logger = new Logger('VideoWorker');
  const app = await NestFactory.createApplicationContext(AppModule);
  const config = app.get<ConfigType<typeof queueConfig>>(queueConfig.KEY);
  const processing = app.get(VideoProcessingService);

  const worker = new Worker<ProcessVideoJobData>(
    config.videoProcessingQueue,
    async (job) => {
      if (job.name !== PROCESS_VIDEO_JOB) {
        logger.warn(`Ignoring unknown job ${job.name}`);
        return;
      }
      await processing.process(job.data.videoId);
    },
    {
      connection: { host: config.redisHost, port: config.redisPort },
      concurrency: config.workerConcurrency,
    },
  );

  worker.on('completed', (job) => {
    logger.log(`Job ${job.id} completed`);
  });
  worker.on('failed', (job, err) => {
    logger.error(
      `Job ${job?.id} failed (attempt ${job?.attemptsMade}): ${err.message}`,
    );
  });

  logger.log(
    `Listening on queue "${config.videoProcessingQueue}" ` +
      `(concurrency ${config.workerConcurrency})`,
  );

  const shutdown = async (): Promise<void> => {
    await worker.close();
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

void bootstrap();
