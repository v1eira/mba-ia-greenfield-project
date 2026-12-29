import { registerAs } from '@nestjs/config';

export default registerAs('queue', () => ({
  redisHost: process.env.REDIS_HOST || 'redis',
  redisPort: parseInt(process.env.REDIS_PORT || '6379', 10),
  videoProcessingQueue:
    process.env.VIDEO_PROCESSING_QUEUE || 'video-processing',
  workerConcurrency: parseInt(process.env.VIDEO_WORKER_CONCURRENCY || '2', 10),
}));
