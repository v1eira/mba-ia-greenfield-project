---
kind: phase
name: phase-03-videos
---

# phase-03-videos — Context

## Scope

**Phase name:** Fase 03 — Upload e Processamento de Vídeos

**Capabilities**

- Pré-cadastro do vídeo como rascunho ao iniciar o upload
- Upload de até 10GB direto ao object storage via multipart pré-assinado
  (o arquivo nunca passa pela API)
- Processamento automático assíncrono: duração/metadados (ffprobe) e
  thumbnail (FFmpeg) em worker separado consumindo fila
- URL pública única por vídeo (public_id curto, sem conflito)
- Streaming via GET pré-assinado com range requests e download
- Ciclo de status draft → processing → ready/error persistido no banco

**Out of scope:** frontend (telas de upload/player), comentários, likes,
inscrições, transcodificação para múltiplas resoluções/HLS, moderação.

**Deliverables:** módulo de vídeos completo no backend com MinIO, Redis e
worker subindo no Docker Compose junto de API, PostgreSQL e Mailpit.

**Affected subprojects:** `nestjs-project/`

**Deferred subprojects:** `next-frontend/` — telas de upload e player ficam
para uma fase futura.

**Sequencing notes:** Depends on Fase 01 (configuração base) e Fase 02
(autenticação, usuários e canais — cada usuário tem um canal 1:1 e os vídeos
pertencem ao canal).

**Neighbors (for boundary detection only):** Fase 02 — Auth (prior);
fases sociais futuras (next).

## Decisions Index

| Ref | Source | Scope | Topic | Status | Decision | Libraries |
|-----|--------|-------|-------|--------|----------|-----------|
| phase-03-videos/TD-01 | technical-decisions-phase-03-videos.md | Backend | Fila de processamento | decided | A (BullMQ + Redis) | bullmq, ioredis |
| phase-03-videos/TD-02 | technical-decisions-phase-03-videos.md | Backend | Upload até 10GB | decided | A (multipart pré-assinado) | @aws-sdk/client-s3, @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-03 | technical-decisions-phase-03-videos.md | Backend/Infra | Object storage | decided | A (MinIO local / S3) | @aws-sdk/client-s3 |
| phase-03-videos/TD-04 | technical-decisions-phase-03-videos.md | Backend/Infra | Worker + FFmpeg | decided | A (container separado) | bullmq, ffmpeg do sistema |
| phase-03-videos/TD-05 | technical-decisions-phase-03-videos.md | Backend | URL única | decided | A (public_id base62, unique+retry) | node:crypto |
| phase-03-videos/TD-06 | technical-decisions-phase-03-videos.md | Backend | Streaming/download | decided | A (GET pré-assinado + range) | @aws-sdk/s3-request-presigner |
| phase-03-videos/TD-07 | technical-decisions-phase-03-videos.md | Backend | Status e falha | decided | A (persistido + retry + error_message) | bullmq |
| phase-03-videos/TD-08 | technical-decisions-phase-03-videos.md | Backend | Autorização | decided | A (dono gerencia; ready público) | @nestjs/jwt (existente) |

_Source files:_

- `docs/decisions/technical-decisions-phase-03-videos.md`

## Capability Coverage

| Capability | Decisões | SI |
|------------|----------|----|
| Infraestrutura (MinIO/Redis/worker) | TD-01, TD-03, TD-04 | SI-03.1 |
| Modelo de dados do vídeo | TD-05, TD-07 | SI-03.2 |
| Storage e URLs pré-assinadas | TD-02, TD-03, TD-06 | SI-03.3 |
| Upload multipart (initiate/complete) | TD-02, TD-07, TD-08 | SI-03.4 |
| Processamento (fila + worker FFmpeg) | TD-01, TD-04, TD-07 | SI-03.5 |
| Leitura, streaming e download | TD-06, TD-08 | SI-03.6 |
| Fechamento (DoD, CLAUDE.md) | todas | SI-03.7 |
