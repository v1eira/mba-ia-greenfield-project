# phase-03-videos — Library References

Bibliotecas novas introduzidas nesta fase (versões instaladas no
`nestjs-project/package.json`):

| Library | Version | Purpose | Notes |
|---------|---------|---------|-------|
| `@aws-sdk/client-s3` | ^3.1198.0 | Cliente S3 (MinIO local / S3 produção): multipart, head, get/put | `forcePathStyle: true` para MinIO |
| `@aws-sdk/s3-request-presigner` | ^3.1198.0 | URLs pré-assinadas de upload de parte e de GET (stream/download) | Expiração configurável |
| `bullmq` | ^6.9.7 | Fila de processamento de vídeos (Queue/Worker, retry com backoff) | Jobs falhos retidos como dead-letter |
| `ioredis` | ^5.11.1 | Cliente Redis usado pelo BullMQ | Conexão via host do Compose (`redis`) |

Sem biblioteca nova:

- **FFmpeg/ffprobe** — binários do sistema na imagem do worker
  (`apt install ffmpeg` no `Dockerfile.dev`), invocados via `execFile`
  (sem shell) a partir do serviço de processamento.
- **public_id** — gerado com `node:crypto` (base62), sem dependência de
  nanoid (ESM-only) para manter compatibilidade com o Jest/CommonJS do projeto.
- **MinIO** e **Redis** — imagens oficiais no Compose
  (`minio/minio`, `redis:7-alpine`), não são dependências npm.
