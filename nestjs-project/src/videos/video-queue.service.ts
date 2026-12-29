import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { Queue } from 'bullmq';
import queueConfig from '../config/queue.config';

export const PROCESS_VIDEO_JOB = 'process-video';

export interface ProcessVideoJobData {
  videoId: string;
}

/**
 * Producer side of the video-processing queue (BullMQ + Redis).
 * The queue is created lazily so importing the module (tests, CLI) does not
 * require a live Redis connection.
 */
@Injectable()
export class VideoQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(VideoQueueService.name);
  private queue: Queue<ProcessVideoJobData> | null = null;

  constructor(
    @Inject(queueConfig.KEY)
    private readonly config: ConfigType<typeof queueConfig>,
  ) {}

  private getQueue(): Queue<ProcessVideoJobData> {
    if (!this.queue) {
      this.queue = new Queue<ProcessVideoJobData>(
        this.config.videoProcessingQueue,
        {
          connection: {
            host: this.config.redisHost,
            port: this.config.redisPort,
          },
        },
      );
    }
    return this.queue;
  }

  async enqueueProcessing(videoId: string): Promise<void> {
    await this.getQueue().add(
      PROCESS_VIDEO_JOB,
      { videoId },
      {
        // Deterministic job id: completing the same upload twice does not
        // enqueue duplicate processing while a job is pending/active.
        jobId: `process-${videoId}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: true,
        // Failed jobs are retained as an inspectable dead-letter set.
        removeOnFail: false,
      },
    );
    this.logger.log(`Enqueued processing for video ${videoId}`);
  }

  async onModuleDestroy(): Promise<void> {
    if (this.queue) {
      await this.queue.close();
      this.queue = null;
    }
  }
}
