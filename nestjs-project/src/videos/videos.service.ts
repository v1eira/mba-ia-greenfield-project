import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import {
  ChannelNotFoundException,
  InvalidVideoStateException,
  VideoNotFoundException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import type { CompleteUploadDto } from './dto/complete-upload.dto';
import type { InitiateUploadDto } from './dto/initiate-upload.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { StorageService } from './storage.service';
import {
  MAX_VIDEO_SIZE_BYTES,
  extensionFor,
  planMultipartUpload,
} from './upload-plan.util';
import { VideoQueueService } from './video-queue.service';

const PG_UNIQUE_VIOLATION = '23505';
const MAX_PUBLIC_ID_RETRIES = 5;

export interface InitiateUploadResult {
  id: string;
  publicId: string;
  status: VideoStatus;
  uploadId: string;
  partSizeBytes: number;
  parts: Array<{ partNumber: number; url: string }>;
}

export interface VideoView {
  publicId: string;
  title: string;
  description: string | null;
  status: VideoStatus;
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  sizeBytes: number | null;
  thumbnailUrl: string | null;
  errorMessage: string | null;
  createdAt: Date;
  channel: { nickname: string; name: string } | null;
}

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videosRepository: Repository<Video>,
    @InjectRepository(Channel)
    private readonly channelsRepository: Repository<Channel>,
    private readonly storage: StorageService,
    private readonly queue: VideoQueueService,
  ) {}

  /**
   * Pre-registers the video as a draft in the owner's channel and starts a
   * multipart upload in the object storage. The file bytes go straight from
   * the client to the storage through the presigned part URLs — they never
   * pass through this API.
   */
  async initiateUpload(
    userId: string,
    dto: InitiateUploadDto,
  ): Promise<InitiateUploadResult> {
    if (dto.sizeBytes > MAX_VIDEO_SIZE_BYTES) {
      throw new VideoTooLargeException();
    }
    const channel = await this.channelsRepository.findOne({
      where: { user_id: userId },
    });
    if (!channel) {
      throw new ChannelNotFoundException();
    }

    const video = await this.createDraftWithUniquePublicId(channel.id, dto);
    const uploadId = await this.storage.createMultipartUpload(
      video.storage_key,
      dto.contentType,
    );
    video.upload_id = uploadId;
    await this.videosRepository.save(video);

    const plan = planMultipartUpload(dto.sizeBytes);
    const parts = await Promise.all(
      Array.from({ length: plan.partCount }, async (_, index) => {
        const partNumber = index + 1;
        return {
          partNumber,
          url: await this.storage.presignUploadPart(
            video.storage_key,
            uploadId,
            partNumber,
          ),
        };
      }),
    );

    this.logger.log(
      `Upload initiated for video ${video.public_id} (${plan.partCount} parts)`,
    );
    return {
      id: video.id,
      publicId: video.public_id,
      status: video.status,
      uploadId,
      partSizeBytes: plan.partSizeBytes,
      parts,
    };
  }

  /**
   * Completes the multipart upload in the storage, moves the video to
   * processing and enqueues the processing job.
   */
  async completeUpload(
    userId: string,
    publicId: string,
    dto: CompleteUploadDto,
  ): Promise<VideoView> {
    const video = await this.findOwnedVideo(userId, publicId);
    if (video.status !== VideoStatus.DRAFT || !video.upload_id) {
      throw new InvalidVideoStateException(
        'Only a draft video with an upload in progress can be completed',
      );
    }

    await this.storage.completeMultipartUpload(
      video.storage_key,
      video.upload_id,
      dto.parts,
    );

    video.upload_id = null;
    video.status = VideoStatus.PROCESSING;
    video.error_message = null;
    await this.videosRepository.save(video);
    await this.queue.enqueueProcessing(video.id);

    return this.toView(video, false);
  }

  /** Public read: only ready videos are visible to anonymous viewers. */
  async getPublicVideo(publicId: string): Promise<VideoView> {
    const video = await this.videosRepository.findOne({
      where: { public_id: publicId, status: VideoStatus.READY },
      relations: { channel: true },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return this.toView(video, true);
  }

  async listOwnVideos(userId: string): Promise<VideoView[]> {
    const channel = await this.requireChannel(userId);
    const videos = await this.videosRepository.find({
      where: { channel_id: channel.id },
      relations: { channel: true },
      order: { created_at: 'DESC' },
    });
    return Promise.all(videos.map((video) => this.toView(video, true)));
  }

  async getOwnVideo(userId: string, publicId: string): Promise<VideoView> {
    const video = await this.findOwnedVideo(userId, publicId);
    return this.toView(video, true);
  }

  async getPublicStreamUrl(
    publicId: string,
    download: boolean,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const video = await this.videosRepository.findOne({
      where: { public_id: publicId, status: VideoStatus.READY },
    });
    if (!video) {
      throw new VideoNotFoundException();
    }
    return this.presignPlayback(video, download);
  }

  async getOwnStreamUrl(
    userId: string,
    publicId: string,
    download: boolean,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const video = await this.findOwnedVideo(userId, publicId);
    if (video.status === VideoStatus.DRAFT) {
      throw new InvalidVideoStateException(
        'Video file has not been uploaded yet',
      );
    }
    return this.presignPlayback(video, download);
  }

  private async presignPlayback(
    video: Video,
    download: boolean,
  ): Promise<{ url: string; expiresInSeconds: number }> {
    const extension = video.storage_key.includes('.')
      ? video.storage_key.slice(video.storage_key.lastIndexOf('.'))
      : '';
    return this.storage.presignGet(video.storage_key, {
      downloadFileName: download ? `${video.public_id}${extension}` : undefined,
    });
  }

  private async requireChannel(userId: string): Promise<Channel> {
    const channel = await this.channelsRepository.findOne({
      where: { user_id: userId },
    });
    if (!channel) {
      throw new ChannelNotFoundException();
    }
    return channel;
  }

  private async findOwnedVideo(
    userId: string,
    publicId: string,
  ): Promise<Video> {
    const channel = await this.requireChannel(userId);
    const video = await this.videosRepository.findOne({
      where: { public_id: publicId, channel_id: channel.id },
      relations: { channel: true },
    });
    if (!video) {
      // Same 404 for missing and for someone else's video: no existence leak.
      throw new VideoNotFoundException();
    }
    return video;
  }

  private async createDraftWithUniquePublicId(
    channelId: string,
    dto: InitiateUploadDto,
  ): Promise<Video> {
    const extension = extensionFor(dto.fileName, dto.contentType);
    for (let attempt = 0; attempt <= MAX_PUBLIC_ID_RETRIES; attempt++) {
      const publicId = generatePublicId();
      try {
        return await this.videosRepository.save(
          this.videosRepository.create({
            public_id: publicId,
            channel_id: channelId,
            title: dto.title,
            description: dto.description ?? null,
            status: VideoStatus.DRAFT,
            storage_key: `videos/${channelId}/${publicId}/original${extension}`,
            thumbnail_key: null,
            upload_id: null,
            content_type: dto.contentType,
            size_bytes: String(dto.sizeBytes),
            duration_seconds: null,
            width: null,
            height: null,
            metadata: null,
            error_message: null,
          }),
        );
      } catch (err) {
        const code = (err as QueryFailedError & { code?: string }).code;
        if (code !== PG_UNIQUE_VIOLATION) {
          throw err;
        }
        // public_id collision — regenerate and retry.
      }
    }
    throw new Error('Could not generate a unique public_id for the video');
  }

  private async toView(
    video: Video,
    withThumbnailUrl: boolean,
  ): Promise<VideoView> {
    let thumbnailUrl: string | null = null;
    if (withThumbnailUrl && video.thumbnail_key) {
      thumbnailUrl = (await this.storage.presignGet(video.thumbnail_key)).url;
    }
    return {
      publicId: video.public_id,
      title: video.title,
      description: video.description,
      status: video.status,
      durationSeconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      sizeBytes: video.size_bytes ? Number(video.size_bytes) : null,
      thumbnailUrl,
      errorMessage: video.error_message,
      createdAt: video.created_at,
      channel: video.channel
        ? { nickname: video.channel.nickname, name: video.channel.name }
        : null,
    };
  }
}
