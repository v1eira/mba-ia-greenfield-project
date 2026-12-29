import { getRepositoryToken } from '@nestjs/typeorm';
import { Test } from '@nestjs/testing';
import { Channel } from '../channels/entities/channel.entity';
import {
  ChannelNotFoundException,
  InvalidVideoStateException,
  VideoNotFoundException,
  VideoTooLargeException,
} from '../common/exceptions/domain.exception';
import { Video, VideoStatus } from './entities/video.entity';
import { StorageService } from './storage.service';
import { MAX_VIDEO_SIZE_BYTES } from './upload-plan.util';
import { VideoQueueService } from './video-queue.service';
import { VideosService } from './videos.service';

const channel = {
  id: 'channel-1',
  user_id: 'user-1',
  nickname: 'ewerson',
  name: 'Ewerson',
} as Channel;

function makeVideo(overrides: Partial<Video> = {}): Video {
  return {
    id: 'video-1',
    public_id: 'abc123XYZ789',
    channel_id: channel.id,
    title: 'Meu vídeo',
    description: null,
    status: VideoStatus.DRAFT,
    storage_key: `videos/${channel.id}/abc123XYZ789/original.mp4`,
    thumbnail_key: null,
    upload_id: 'upload-1',
    content_type: 'video/mp4',
    size_bytes: '1024',
    duration_seconds: null,
    width: null,
    height: null,
    metadata: null,
    error_message: null,
    created_at: new Date(),
    updated_at: new Date(),
    channel,
    ...overrides,
  } as Video;
}

describe('VideosService', () => {
  let service: VideosService;
  let videosRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let channelsRepository: { findOne: jest.Mock };
  let storage: {
    createMultipartUpload: jest.Mock;
    presignUploadPart: jest.Mock;
    completeMultipartUpload: jest.Mock;
    presignGet: jest.Mock;
  };
  let queue: { enqueueProcessing: jest.Mock };

  beforeEach(async () => {
    videosRepository = {
      findOne: jest.fn(),
      find: jest.fn(),
      create: jest.fn(
        (data: Partial<Video>) => ({ ...data, id: 'video-1' }) as Video,
      ),
      save: jest.fn((video: Video) => Promise.resolve(video)),
    };
    channelsRepository = { findOne: jest.fn(() => Promise.resolve(channel)) };
    storage = {
      createMultipartUpload: jest.fn(() => Promise.resolve('upload-1')),
      presignUploadPart: jest.fn(
        (_key: string, _uploadId: string, partNumber: number) =>
          Promise.resolve(`https://storage/part/${partNumber}`),
      ),
      completeMultipartUpload: jest.fn(() => Promise.resolve(undefined)),
      presignGet: jest.fn(() =>
        Promise.resolve({ url: 'https://storage/get', expiresInSeconds: 3600 }),
      ),
    };
    queue = { enqueueProcessing: jest.fn(() => Promise.resolve(undefined)) };

    const moduleRef = await Test.createTestingModule({
      providers: [
        VideosService,
        { provide: getRepositoryToken(Video), useValue: videosRepository },
        { provide: getRepositoryToken(Channel), useValue: channelsRepository },
        { provide: StorageService, useValue: storage },
        { provide: VideoQueueService, useValue: queue },
      ],
    }).compile();
    service = moduleRef.get(VideosService);
  });

  describe('initiateUpload', () => {
    const dto = {
      title: 'Meu vídeo',
      fileName: 'video.mp4',
      contentType: 'video/mp4',
      sizeBytes: 20 * 1024 * 1024,
    };

    it('pre-registers a draft and returns presigned part URLs', async () => {
      const result = await service.initiateUpload('user-1', dto);

      expect(result.status).toBe(VideoStatus.DRAFT);
      expect(result.publicId).toMatch(/^[A-Za-z0-9]{12}$/);
      expect(result.uploadId).toBe('upload-1');
      expect(result.parts).toHaveLength(3); // 20MiB / 8MiB parts
      expect(result.parts[0].url).toContain('/part/1');
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        expect.stringContaining(`/original.mp4`),
        'video/mp4',
      );
      const saved = (videosRepository.save.mock.calls as Video[][])[0][0];
      expect(saved.status).toBe(VideoStatus.DRAFT);
      expect(saved.channel_id).toBe(channel.id);
    });

    it('rejects files larger than 10GB', async () => {
      await expect(
        service.initiateUpload('user-1', {
          ...dto,
          sizeBytes: MAX_VIDEO_SIZE_BYTES + 1,
        }),
      ).rejects.toBeInstanceOf(VideoTooLargeException);
    });

    it('rejects when the user has no channel', async () => {
      channelsRepository.findOne.mockResolvedValue(null);
      await expect(
        service.initiateUpload('user-1', dto),
      ).rejects.toBeInstanceOf(ChannelNotFoundException);
    });

    it('retries with a new public_id on unique collision', async () => {
      const collision = Object.assign(new Error('unique'), { code: '23505' });
      videosRepository.save
        .mockRejectedValueOnce(collision)
        .mockImplementation((video: Video) => Promise.resolve(video));

      const result = await service.initiateUpload('user-1', dto);
      expect(result.publicId).toMatch(/^[A-Za-z0-9]{12}$/);
      expect(videosRepository.create).toHaveBeenCalledTimes(2);
    });
  });

  describe('completeUpload', () => {
    it('completes multipart, moves to processing and enqueues the job', async () => {
      const video = makeVideo();
      videosRepository.findOne.mockResolvedValue(video);

      const result = await service.completeUpload('user-1', video.public_id, {
        parts: [{ partNumber: 1, etag: '"etag-1"' }],
      });

      expect(storage.completeMultipartUpload).toHaveBeenCalledWith(
        video.storage_key,
        'upload-1',
        [{ partNumber: 1, etag: '"etag-1"' }],
      );
      expect(result.status).toBe(VideoStatus.PROCESSING);
      expect(queue.enqueueProcessing).toHaveBeenCalledWith(video.id);
    });

    it('rejects completing a video that is not a draft', async () => {
      videosRepository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.READY, upload_id: null }),
      );
      await expect(
        service.completeUpload('user-1', 'abc123XYZ789', {
          parts: [{ partNumber: 1, etag: '"e"' }],
        }),
      ).rejects.toBeInstanceOf(InvalidVideoStateException);
    });

    it('hides videos owned by someone else behind a 404', async () => {
      videosRepository.findOne.mockResolvedValue(null);
      await expect(
        service.completeUpload('user-1', 'otherVideo12', {
          parts: [{ partNumber: 1, etag: '"e"' }],
        }),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
    });
  });

  describe('public read and playback', () => {
    it('only exposes ready videos publicly', async () => {
      videosRepository.findOne.mockResolvedValue(null);
      await expect(
        service.getPublicVideo('abc123XYZ789'),
      ).rejects.toBeInstanceOf(VideoNotFoundException);
      expect(videosRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { public_id: 'abc123XYZ789', status: VideoStatus.READY },
        }),
      );
    });

    it('returns a presigned stream URL for a ready video', async () => {
      videosRepository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.READY }),
      );
      const result = await service.getPublicStreamUrl('abc123XYZ789', false);
      expect(result.url).toBe('https://storage/get');
      expect(storage.presignGet).toHaveBeenCalledWith(
        expect.stringContaining('original.mp4'),
        { downloadFileName: undefined },
      );
    });

    it('requests attachment disposition for download', async () => {
      videosRepository.findOne.mockResolvedValue(
        makeVideo({ status: VideoStatus.READY }),
      );
      await service.getPublicStreamUrl('abc123XYZ789', true);
      expect(storage.presignGet).toHaveBeenCalledWith(expect.any(String), {
        downloadFileName: 'abc123XYZ789.mp4',
      });
    });
  });
});
