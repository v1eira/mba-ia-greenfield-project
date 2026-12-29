import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  // Internal endpoint used by API/worker inside the Compose network.
  endpoint: process.env.STORAGE_ENDPOINT || 'http://minio:9000',
  // Public endpoint embedded in presigned URLs handed to browsers/players.
  publicEndpoint:
    process.env.STORAGE_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.STORAGE_REGION || 'us-east-1',
  accessKey: process.env.STORAGE_ACCESS_KEY || 'minioadmin',
  secretKey: process.env.STORAGE_SECRET_KEY || 'minioadmin',
  bucket: process.env.STORAGE_BUCKET || 'streamtube-videos',
  presignExpiresSeconds: parseInt(
    process.env.STORAGE_PRESIGN_EXPIRES_SECONDS || '3600',
    10,
  ),
  uploadPresignExpiresSeconds: parseInt(
    process.env.STORAGE_UPLOAD_PRESIGN_EXPIRES_SECONDS || '86400',
    10,
  ),
}));
