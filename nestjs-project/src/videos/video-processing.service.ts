import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Video, VideoStatus } from './entities/video.entity';
import { extractThumbnail, probeVideo } from './ffmpeg.util';
import { StorageService } from './storage.service';

/**
 * Worker-side processing: download the original, probe it with ffprobe,
 * extract a thumbnail with FFmpeg, upload the thumbnail and close the
 * status lifecycle. Idempotent — re-running overwrites the same thumbnail
 * key and metadata, so BullMQ retries are safe.
 */
@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videosRepository: Repository<Video>,
    private readonly storage: StorageService,
  ) {}

  async process(videoId: string): Promise<void> {
    const video = await this.videosRepository.findOne({
      where: { id: videoId },
    });
    if (!video) {
      this.logger.warn(`Video ${videoId} not found; dropping job`);
      return;
    }
    if (video.status === VideoStatus.READY && video.thumbnail_key) {
      this.logger.log(`Video ${video.public_id} already ready; skipping`);
      return;
    }

    video.status = VideoStatus.PROCESSING;
    video.error_message = null;
    await this.videosRepository.save(video);

    const workDir = await mkdtemp(join(tmpdir(), 'streamtube-video-'));
    try {
      const originalPath = join(workDir, 'original');
      const thumbnailPath = join(workDir, 'thumbnail.jpg');
      await this.storage.downloadToFile(video.storage_key, originalPath);

      const probe = await probeVideo(originalPath);
      await extractThumbnail(
        originalPath,
        thumbnailPath,
        probe.durationSeconds,
      );

      const thumbnailKey = `videos/${video.channel_id}/${video.public_id}/thumbnail.jpg`;
      await this.storage.putObject(
        thumbnailKey,
        await readFile(thumbnailPath),
        'image/jpeg',
      );

      video.duration_seconds = probe.durationSeconds;
      video.width = probe.width;
      video.height = probe.height;
      video.metadata = probe.metadata;
      video.thumbnail_key = thumbnailKey;
      video.status = VideoStatus.READY;
      video.error_message = null;
      await this.videosRepository.save(video);
      this.logger.log(`Video ${video.public_id} processed and ready`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      video.status = VideoStatus.ERROR;
      video.error_message = message.slice(0, 2000);
      await this.videosRepository.save(video);
      this.logger.error(
        `Processing failed for video ${video.public_id}: ${message}`,
      );
      // Rethrow so BullMQ applies its retry/backoff; after the last attempt
      // the job stays in the failed set and the video remains in error.
      throw err;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}
