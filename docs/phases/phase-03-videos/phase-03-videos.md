---
kind: phase
name: phase-03-videos
---

# Phase 03 — Upload e Processamento de Vídeos

## Objective

Dar continuidade ao StreamTube implementando a Fase 03 completa: upload de
vídeos de até 10GB direto ao object storage (multipart pré-assinado, sem
passar pela API), pré-cadastro como rascunho, processamento assíncrono em
fila com worker FFmpeg (duração/metadados + thumbnail), URL pública única,
streaming com range requests, download e ciclo de status
draft → processing → ready/error persistido no banco.

---

## Step Implementations

### SI-03.1 — Dependências, configuração e infraestrutura no Compose

**Description:** Instalar as bibliotecas da fase, criar os namespaces de
configuração `storage` e `queue`, estender a validação de ambiente e subir
MinIO, Redis e worker no Compose junto da stack existente.

**Technical actions:**

- Instalar `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner`, `bullmq`,
  `ioredis` (versões em library-refs.md)
- `src/config/storage.config.ts` e `src/config/queue.config.ts` no padrão
  `registerAs`; variáveis novas no Joi e no `.env.example` com defaults de
  desenvolvimento compatíveis com o Compose (hosts `minio`/`redis`)
- `compose.yaml`: serviços `minio` (9000/9001, volume, healthcheck),
  `redis` (6379, healthcheck) e `video-worker` (mesma imagem, comando do
  worker); API dependendo dos três
- `Dockerfile.dev` com `ffmpeg` instalado (worker e API compartilham a imagem)
- Script `start:worker` (build + `node dist/worker.js`)

**Dependencies:** None

**Acceptance criteria:**

- `docker compose up -d` sobe API, db, mailpit, minio, redis e worker
- Aplicação inicia com os defaults do `.env.example`

### SI-03.2 — Entidade Video e migration

**Description:** Criar a entidade/tabela de vídeos ligada ao canal, com
public_id único, chaves de storage, status e metadados.

**Technical actions:**

- `src/videos/entities/video.entity.ts` + enum `VideoStatus`
- Migration `CreateVideos` com FK para `channels`, unique em `public_id`,
  índices em `(channel_id, status)` e `status`
- `src/videos/public-id.util.ts` (base62 via node:crypto) com testes

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Migration cria a tabela `videos` ligada ao canal
- public_id duplicado viola a constraint unique (retry no serviço)

### SI-03.3 — StorageService (S3/MinIO) e URLs pré-assinadas

**Description:** Encapsular o cliente S3: bucket idempotente, multipart
(create/presign part/complete/abort), GET pré-assinado (stream/download),
head, download para arquivo temporário e upload de thumbnail.

**Dependencies:** SI-03.1

**Acceptance criteria:**

- Nenhum outro módulo importa o SDK da AWS diretamente
- URLs pré-assinadas usam o endpoint público; chamadas internas, o do Compose

### SI-03.4 — Upload multipart: initiate e complete

**Description:** Endpoints autenticados para iniciar o upload (pré-cadastro
draft + URLs das partes) e concluir (complete multipart → processing →
enqueue do job de processamento).

**Technical actions:**

- `POST /videos/uploads` validando título, content type de vídeo e tamanho
  ≤ 10GB; vídeo nasce `draft` no canal do usuário
- `POST /videos/:publicId/complete-upload` com os ETags das partes; somente o
  dono, somente a partir de `draft`; enfileira `process-video`
- Exceções de domínio novas no catálogo existente

**Dependencies:** SI-03.2, SI-03.3

**Acceptance criteria:**

- Arquivo nunca passa pela API; initiate devolve URLs por parte
- Complete de vídeo de outro dono ou fora de `draft` é recusado

### SI-03.5 — Fila e worker de processamento (FFmpeg)

**Description:** Serviço de fila BullMQ e processamento: baixar o original,
extrair duração/metadados com ffprobe, gerar thumbnail com FFmpeg, subir a
thumbnail e fechar o status em `ready` (ou `error` após as tentativas).

**Technical actions:**

- `src/videos/video-queue.service.ts` (Queue preguiçosa, 3 tentativas,
  backoff exponencial, jobs falhos retidos)
- `src/videos/video-processing.service.ts` idempotente + `ffmpeg.util.ts`
  via `execFile`
- `src/worker.ts` como entrypoint do container worker

**Dependencies:** SI-03.3, SI-03.4

**Acceptance criteria:**

- Vídeo processado ganha duração, dimensões, metadados e thumbnail
- Falha definitiva grava `status=error` e `error_message`

### SI-03.6 — Leitura, streaming, download e autorização

**Description:** Consulta pública de vídeo ready, consulta/listagem do dono,
streaming e download por GET pré-assinado.

**Technical actions:**

- `GET /videos/:publicId`, `GET /videos/:publicId/stream`,
  `GET /videos/:publicId/download` públicos apenas para `ready`
- `GET /videos/mine`, `GET /videos/mine/:publicId` (+ stream/download do
  dono) autenticados, qualquer status

**Dependencies:** SI-03.4

**Acceptance criteria:**

- Rascunho/processando/erro não vazam para leitura pública (404)
- Stream devolve URL pré-assinada (range/206 no storage); download idem com
  Content-Disposition attachment

### SI-03.7 — Fechamento: testes, Definition of Done e CLAUDE.md

**Description:** Suíte do módulo (unitária, integração da entidade, e2e dos
endpoints), `tsc --noEmit`, lint e CLAUDE.md atualizado com a seção de vídeos.

**Dependencies:** SI-03.1..SI-03.6

**Acceptance criteria:**

- Definition of Done completa sem regressão na suíte existente
- CLAUDE.md coerente com o código final

---

## Technical Specifications

### Data Model

#### Video (`videos`)

| Column | Type | Notes |
|--------|------|-------|
| id | uuid PK | interno |
| public_id | varchar(12) unique | URL pública, base62, retry em colisão |
| channel_id | uuid FK → channels | dono do vídeo |
| title | varchar(255) | |
| description | text nullable | |
| status | enum draft/processing/ready/error | default draft |
| storage_key | varchar | `videos/{channelId}/{publicId}/original{ext}` |
| thumbnail_key | varchar nullable | `videos/{channelId}/{publicId}/thumbnail.jpg` |
| upload_id | varchar nullable | id do multipart em andamento |
| content_type | varchar | ex.: video/mp4 |
| size_bytes | bigint nullable | tamanho declarado no initiate |
| duration_seconds | double nullable | via ffprobe |
| width / height | int nullable | via ffprobe |
| metadata | jsonb nullable | format/streams resumidos do ffprobe |
| error_message | text nullable | última falha de processamento |
| created_at / updated_at | timestamp | |

### API Contracts

#### POST /videos/uploads (auth) — SI-03.4

Request: `{ title, description?, fileName, contentType, sizeBytes }`
Response 201: `{ id, publicId, status: "draft", uploadId, partSizeBytes,
parts: [{ partNumber, url }] }`
Erros: 400 validação / tamanho > 10GB (`VIDEO_TOO_LARGE`), 401 sem JWT,
404 canal do usuário inexistente (`CHANNEL_NOT_FOUND`).

#### POST /videos/:publicId/complete-upload (auth, dono) — SI-03.4

Request: `{ parts: [{ partNumber, etag }] }`
Response 200: vídeo com `status: "processing"`.
Erros: 404 (`VIDEO_NOT_FOUND`, também para não-dono), 409 estado inválido
(`INVALID_VIDEO_STATE`).

#### GET /videos/:publicId (público, só ready) — SI-03.6

Response 200: `{ publicId, title, description, status, durationSeconds,
width, height, thumbnailUrl, createdAt, channel: { nickname, name } }`
Erro: 404 se inexistente ou não-ready.

#### GET /videos/:publicId/stream e /download (público, só ready)

Response 200: `{ url, expiresInSeconds }` — GET pré-assinado; range requests
(206) atendidos pelo storage; download com Content-Disposition attachment.

#### GET /videos/mine (auth) / GET /videos/mine/:publicId (auth, dono)

Lista e detalhe dos vídeos do canal do usuário em qualquer status, incluindo
`errorMessage` quando `error`. Stream/download do dono em
`/videos/mine/:publicId/stream|download` quando houver arquivo enviado.

### Authorization Matrix

| Ação | Anônimo | Usuário autenticado (não-dono) | Dono do canal |
|------|---------|-------------------------------|---------------|
| Iniciar upload | ✗ 401 | ✓ (no próprio canal) | ✓ |
| Concluir upload | ✗ 401 | ✗ 404 | ✓ |
| Ver vídeo ready / stream / download | ✓ | ✓ | ✓ |
| Ver vídeo draft/processing/error | ✗ 404 | ✗ 404 | ✓ (via /mine) |
| Listar próprios vídeos | ✗ 401 | ✓ (os próprios) | ✓ |

### Error Catalog

| Code | HTTP | Quando |
|------|------|--------|
| VIDEO_NOT_FOUND | 404 | public_id inexistente, não-ready na leitura pública ou não-dono |
| CHANNEL_NOT_FOUND | 404 | usuário autenticado sem canal |
| VIDEO_TOO_LARGE | 400 | sizeBytes > 10GB |
| INVALID_VIDEO_STATE | 409 | complete fora de draft; stream sem arquivo |
| VALIDATION_ERROR | 400 | DTO inválido (padrão da Fase 02) |

### Events/Messages

Fila BullMQ `video-processing` (Redis):

| Job | Payload | Retry | Falha definitiva |
|-----|---------|-------|------------------|
| `process-video` | `{ videoId }` | 3 tentativas, backoff exponencial (5s base) | job retido no conjunto failed (dead-letter); vídeo `status=error` + `error_message` |

O worker é idempotente: reexecutar o job sobrescreve thumbnail/metadados e
reafirma `ready` sem duplicar artefatos.

## Dependency Map

```
SI-03.1 ──► SI-03.2 ──► SI-03.4 ──► SI-03.5
   │           ▲           ▲           ▲
   └──► SI-03.3┘───────────┘           │
              SI-03.4 ──► SI-03.6      │
              SI-03.1..6 ──► SI-03.7 ◄─┘
```

## Deliverables

- `docs/decisions/technical-decisions-phase-03-videos.md`
- `docs/phases/phase-03-videos/` (context, validation clean, este plano,
  progress, library-refs)
- Módulo `videos` no backend + migration + testes
- Compose com MinIO, Redis e worker; `.env.example` atualizado
- CLAUDE.md com a seção de vídeos
