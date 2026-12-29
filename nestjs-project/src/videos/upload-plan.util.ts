export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 * 1024 * 1024; // 10GB
const MIN_PART_SIZE_BYTES = 8 * 1024 * 1024; // S3 minimum is 5MiB
const MAX_PARTS = 1000;

export interface UploadPlan {
  partSizeBytes: number;
  partCount: number;
}

/**
 * Plans a multipart upload: parts of at least 8MiB, growing so the part
 * count stays bounded (~1000 presigned URLs worst case for a 10GB file).
 */
export function planMultipartUpload(sizeBytes: number): UploadPlan {
  const partSizeBytes = Math.max(
    MIN_PART_SIZE_BYTES,
    Math.ceil(sizeBytes / MAX_PARTS),
  );
  const partCount = Math.max(1, Math.ceil(sizeBytes / partSizeBytes));
  return { partSizeBytes, partCount };
}

export function extensionFor(fileName: string, contentType: string): string {
  const fromName = fileName.includes('.')
    ? fileName.slice(fileName.lastIndexOf('.')).toLowerCase()
    : '';
  if (/^\.[a-z0-9]{1,10}$/.test(fromName)) {
    return fromName;
  }
  const subtype = contentType.split('/')[1]?.split(';')[0]?.trim();
  return subtype ? `.${subtype.replace('quicktime', 'mov')}` : '.bin';
}
