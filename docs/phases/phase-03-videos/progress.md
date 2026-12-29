# phase-03-videos — Progress

**Status:** completed (local; validação com Docker Compose pendente na máquina do aluno)
**SIs:** 7/7 completed

### SI-03.1 — Dependências, configuração e infraestrutura no Compose
- **Status:** completed
- **Tests:** tsc limpo com os novos namespaces
- **Observations:** @aws-sdk/client-s3 e s3-request-presigner ^3.1198.0,
  bullmq ^6.9.7, ioredis ^5.11.1. Compose com minio/redis/video-worker e
  healthchecks; Dockerfile.dev com ffmpeg. Sem Docker no ambiente de
  implementação: `docker compose up` ainda não executado.

### SI-03.2 — Entidade Video e migration
- **Status:** completed
- **Tests:** public-id/upload-plan unitários verdes; integração da entidade
  escrita (requer PostgreSQL, não executada sem Docker)
- **Observations:** migration 1778000000000-CreateVideos escrita à mão no
  padrão das existentes (sem banco para `migration:generate`).

### SI-03.3 — StorageService (S3/MinIO) e URLs pré-assinadas
- **Status:** completed
- **Tests:** coberto indiretamente pelos testes de serviço (mock) 
- **Observations:** endpoint interno (minio:9000) para chamadas da
  API/worker e endpoint público nas URLs pré-assinadas; bucket idempotente.

### SI-03.4 — Upload multipart: initiate e complete
- **Status:** completed
- **Tests:** videos.service.spec (draft, limite 10GB, canal inexistente,
  retry de public_id, complete → processing + enqueue, 404 para não-dono)
- **Observations:** arquivo nunca passa pela API; partes ≥ 8MiB, ≤ ~1000.

### SI-03.5 — Fila e worker de processamento (FFmpeg)
- **Status:** completed
- **Tests:** video-processing.service.spec com FFmpeg/ffprobe reais sobre
  vídeo sintético gerado no teste (duração, dimensões, thumbnail JPEG,
  erro → status error + rethrow, idempotência)
- **Observations:** worker em container separado (src/worker.ts); BullMQ
  3 tentativas, backoff exponencial, jobs falhos retidos.

### SI-03.6 — Leitura, streaming, download e autorização
- **Status:** completed
- **Tests:** unitários de leitura pública/stream/download + e2e do
  controller (7 testes)
- **Observations:** ready público; não-ready só do dono via /videos/mine.

### SI-03.7 — Fechamento: testes, Definition of Done e CLAUDE.md
- **Status:** completed
- **Tests:** ver relatório da entrega (unitários do módulo, e2e de vídeos,
  tsc, lint, comparação com baseline)
- **Observations:** integração/e2e de stack completa exigem Docker
  (PostgreSQL/MinIO/Redis) e ficam para validação na máquina do aluno.
