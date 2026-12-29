import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { VideoNotFoundException } from '../src/common/exceptions/domain.exception';
import { VideoStatus } from '../src/videos/entities/video.entity';
import { VideosController } from '../src/videos/videos.controller';
import { VideosService } from '../src/videos/videos.service';

/**
 * Endpoint-level e2e for the videos controller with the service mocked
 * (the full stack e2e requires PostgreSQL/MinIO/Redis via Docker Compose).
 * Auth guard behavior is covered by the Phase 02 guard tests; here a stub
 * middleware injects the authenticated user the guard would have set.
 */
describe('VideosController (e2e)', () => {
  let app: INestApplication<App>;
  const service = {
    initiateUpload: jest.fn(() =>
      Promise.resolve({
        id: 'video-1',
        publicId: 'abc123XYZ789',
        status: VideoStatus.DRAFT,
        uploadId: 'upload-1',
        partSizeBytes: 8 * 1024 * 1024,
        parts: [{ partNumber: 1, url: 'https://storage/part/1' }],
      }),
    ),
    completeUpload: jest.fn(() =>
      Promise.resolve({
        publicId: 'abc123XYZ789',
        status: VideoStatus.PROCESSING,
      }),
    ),
    listOwnVideos: jest.fn(() => Promise.resolve([])),
    getOwnVideo: jest.fn(() =>
      Promise.resolve({
        publicId: 'abc123XYZ789',
        status: VideoStatus.DRAFT,
      }),
    ),
    getOwnStreamUrl: jest.fn(() =>
      Promise.resolve({
        url: 'https://storage/get',
        expiresInSeconds: 3600,
      }),
    ),
    getPublicVideo: jest.fn((publicId: string) => {
      if (publicId !== 'abc123XYZ789') throw new VideoNotFoundException();
      return Promise.resolve({
        publicId,
        status: VideoStatus.READY,
        title: 'Meu vídeo',
      });
    }),
    getPublicStreamUrl: jest.fn(() =>
      Promise.resolve({
        url: 'https://storage/get',
        expiresInSeconds: 3600,
      }),
    ),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      controllers: [VideosController],
      providers: [{ provide: VideosService, useValue: service }],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use((req: { user?: unknown }, _res: unknown, next: () => void) => {
      req.user = { sub: 'user-1', email: 'ewerson@example.com' };
      next();
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(
      new DomainExceptionFilter(),
      new ValidationExceptionFilter(),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /videos/uploads starts a multipart upload as draft', async () => {
    const response = await request(app.getHttpServer())
      .post('/videos/uploads')
      .send({
        title: 'Meu vídeo',
        fileName: 'video.mp4',
        contentType: 'video/mp4',
        sizeBytes: 1024,
      })
      .expect(201);
    expect((response.body as Record<string, unknown>).status).toBe('draft');
    expect(
      (
        (response.body as Record<string, unknown>).parts as Array<{
          url: string;
        }>
      )[0].url,
    ).toContain('/part/1');
    expect(service.initiateUpload).toHaveBeenCalledWith(
      'user-1',
      expect.objectContaining({ title: 'Meu vídeo' }),
    );
  });

  it('POST /videos/uploads rejects non-video content types', async () => {
    await request(app.getHttpServer())
      .post('/videos/uploads')
      .send({
        title: 'Doc',
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
      })
      .expect(400);
  });

  it('POST /videos/:publicId/complete-upload moves to processing', async () => {
    const response = await request(app.getHttpServer())
      .post('/videos/abc123XYZ789/complete-upload')
      .send({ parts: [{ partNumber: 1, etag: '"etag-1"' }] })
      .expect(200);
    expect((response.body as Record<string, unknown>).status).toBe(
      'processing',
    );
  });

  it('GET /videos/:publicId returns a ready video publicly', async () => {
    const response = await request(app.getHttpServer())
      .get('/videos/abc123XYZ789')
      .expect(200);
    expect((response.body as Record<string, unknown>).status).toBe('ready');
  });

  it('GET /videos/:publicId 404s with the domain error envelope', async () => {
    const response = await request(app.getHttpServer())
      .get('/videos/naoExiste123')
      .expect(404);
    expect((response.body as Record<string, unknown>).error).toBe(
      'VIDEO_NOT_FOUND',
    );
  });

  it('GET /videos/:publicId/stream returns a presigned URL', async () => {
    const response = await request(app.getHttpServer())
      .get('/videos/abc123XYZ789/stream')
      .expect(200);
    expect((response.body as Record<string, unknown>).url).toBe(
      'https://storage/get',
    );
    expect(service.getPublicStreamUrl).toHaveBeenCalledWith(
      'abc123XYZ789',
      false,
    );
  });

  it('GET /videos/mine lists own videos (route not shadowed by :publicId)', async () => {
    await request(app.getHttpServer()).get('/videos/mine').expect(200);
    expect(service.listOwnVideos).toHaveBeenCalledWith('user-1');
  });
});
