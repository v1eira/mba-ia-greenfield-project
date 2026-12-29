import { generatePublicId, PUBLIC_ID_LENGTH } from './public-id.util';
import {
  MAX_VIDEO_SIZE_BYTES,
  extensionFor,
  planMultipartUpload,
} from './upload-plan.util';

describe('generatePublicId', () => {
  it('generates a 12-char base62 identifier', () => {
    const id = generatePublicId();
    expect(id).toHaveLength(PUBLIC_ID_LENGTH);
    expect(id).toMatch(/^[A-Za-z0-9]{12}$/);
  });

  it('does not repeat in practice', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generatePublicId()));
    expect(ids.size).toBe(1000);
  });
});

describe('planMultipartUpload', () => {
  it('uses a single 8MiB part for small files', () => {
    expect(planMultipartUpload(1024)).toEqual({
      partSizeBytes: 8 * 1024 * 1024,
      partCount: 1,
    });
  });

  it('keeps part count bounded for a 10GB file', () => {
    const plan = planMultipartUpload(MAX_VIDEO_SIZE_BYTES);
    expect(plan.partCount).toBeLessThanOrEqual(1000);
    expect(plan.partSizeBytes * plan.partCount).toBeGreaterThanOrEqual(
      MAX_VIDEO_SIZE_BYTES,
    );
  });

  it('never goes below the S3 5MiB minimum part size', () => {
    expect(
      planMultipartUpload(6 * 1024 * 1024).partSizeBytes,
    ).toBeGreaterThanOrEqual(5 * 1024 * 1024);
  });
});

describe('extensionFor', () => {
  it('prefers the file name extension', () => {
    expect(extensionFor('My Video.MP4', 'video/mp4')).toBe('.mp4');
  });

  it('falls back to the content type', () => {
    expect(extensionFor('video', 'video/webm')).toBe('.webm');
    expect(extensionFor('video', 'video/quicktime')).toBe('.mov');
  });
});
