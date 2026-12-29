import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import { createTestDataSource } from '../../test/create-test-data-source';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);

    const user = await dataSource.getRepository(User).save(
      dataSource.getRepository(User).create({
        email: `video_owner_${Date.now()}@example.com`,
        password: 'hashed',
      }),
    );
    channel = await dataSource.getRepository(Channel).save(
      dataSource.getRepository(Channel).create({
        name: 'Video Owner',
        nickname: `video_owner_${Date.now()}`,
        user_id: user.id,
      }),
    );
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  function makeVideo(publicId: string): Video {
    return videoRepository.create({
      public_id: publicId,
      channel_id: channel.id,
      title: 'Integration video',
      status: VideoStatus.DRAFT,
      storage_key: `videos/${channel.id}/${publicId}/original.mp4`,
      content_type: 'video/mp4',
      size_bytes: '1024',
    });
  }

  it('persists a draft video linked to the channel', async () => {
    const saved = await videoRepository.save(makeVideo('integVideo01'));
    expect(saved.id).toBeDefined();
    expect(saved.status).toBe(VideoStatus.DRAFT);
    expect(saved.created_at).toBeDefined();
  });

  it('enforces unique public_id', async () => {
    await videoRepository.save(makeVideo('integVideo02'));
    await expect(
      videoRepository.save(makeVideo('integVideo02')),
    ).rejects.toThrow();
  });

  it('persists the status lifecycle and processing metadata', async () => {
    const video = await videoRepository.save(makeVideo('integVideo03'));
    video.status = VideoStatus.READY;
    video.duration_seconds = 12.5;
    video.width = 1920;
    video.height = 1080;
    video.thumbnail_key = `videos/${channel.id}/integVideo03/thumbnail.jpg`;
    const saved = await videoRepository.save(video);
    expect(saved.status).toBe(VideoStatus.READY);
    expect(saved.duration_seconds).toBe(12.5);
  });
});
