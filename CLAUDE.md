# CLAUDE.md

## Project Overview

StreamTube — a video sharing platform (YouTube-like). Users can upload, manage, and publish videos. Anonymous users can watch freely; social features (comments, subscriptions, likes) require authentication.

More info in the project overview: [docs/project-plan.md](docs/project-plan.md)

## Repository Structure

This is a monorepo with two main areas:

- `nestjs-project/` — Backend API (NestJS 11, TypeScript, Express). Contains modules for users, channels, videos, comments, etc.
- `docs/` — Project documentation, architecture diagrams, and planning.
- `next-frontend/` (Next.js) — not yet initialized

## Architecture (C4 Container Diagram)

See `docs/diagrams/software-arch.mermaid` for the full diagram. Key containers:

- **Frontend** (Next.js) → calls API via REST, streams from Object Storage
- **API** (Nest.js) → business rules, auth, reads/writes DB, uploads to storage, publishes jobs to queue, sends emails
- **Video Worker** (FFmpeg) → consumes jobs from queue, processes videos, updates DB and storage
- **Database** (PostgreSQL) → users, channels, videos, comments, likes
- **Object Storage** (S3/MinIO) → video files and thumbnails
- **Message Queue** (BullMQ + Redis) → video processing job queue (Phase 03)
- **Email Service** (SMTP) → account confirmation and password recovery

## Docker Networking

This project runs entirely in Docker containers. When configuring connections between services (database, cache, queue, etc.), **always use the Docker Compose service name** as the host — never `localhost` or `127.0.0.1`.

Inside a container, `localhost` refers to the container itself, not the host machine or other containers. Services communicate through the Docker Compose network using their service names (e.g., `db`, `nestjs-api`).

- **Correct:** `DB_HOST=db` (the Compose service name)
- **Wrong:** `DB_HOST=localhost`

This applies to all environment variables, configuration files, and code that references service hosts.

## Working Principles

- **Single Responsibility:** each module, service, and function should have a clear, focused responsibility. Re-evaluate adherence at every step — when a module starts owning logic or entities that are not its own (e.g., a service creating an entity from another domain), extract it immediately into the proper module instead of deferring to a later corrective task.
- **Type Safety:** Strict TypeScript usage across all layers.
- **Testing:** Strong emphasis on pyramid testing at all levels to ensure reliability and maintainability.
- **Code Quality:** Use ESLint and Prettier for consistent code style. Code reviews should focus on readability, maintainability, and adherence to best practices.
- **Documentation:** Comprehensive docs for architecture, setup, and troubleshooting in `docs/`.

## Definition of Done (Technical)

A change is only considered complete when **all** of the following pass:

1. The relevant test suite passes (unit + integration + e2e affected by the change).
2. The full test suite passes before finishing the task.
3. TypeScript compiles cleanly: `npx tsc --noEmit` exits with code 0. Compilation errors must never be left as debt for future tasks.
4. Lint passes: `npm run lint`.

If any of these fails, the task is not done — fix the underlying issue before declaring completion.


## Git Conventions

- **Main branch:** `main` — never commit directly to it
- Branches: `feature/*`, `bugfix/*`, `hotfix/*`, `docs/*`
- **Commits:** short, descriptive messages focused on the "why" of the change
- **Workflow:** Git Flow conventions. Two long-lived branches:
  - `main` — stable, production-ready code 
  - `dev` — integration branch; all feature/bugfix/hotfix branches start from `dev` and merge back into `dev`
  - When `dev` is stable, it is merged into `main`

## Testing Policy

Every change must be tested. During development, run only the tests related to the modified code. Before finishing, always run the full test suite to ensure nothing is broken.

## Scope Limits

- Work on **one feature, fix, or refactoring at a time** — do not mix scopes
- Do not include cosmetic changes (formatting, renaming) alongside functional changes
- If something out of scope comes up during work, note it as a separate task instead of acting on it
- Focus on the defined scope for each task to ensure clarity and maintainability of the codebase.
- If you identify a necessary change that is out of scope, create a new issue or task for it instead of including it in the current work.

## Agent Skill Usage

When working on any task (planning, implementing, debugging, refactoring, 
reviewing, etc.), decompose the request into its underlying subtasks and 
concerns, then identify which available skills match any of them and activate 
those skills.

## Library Documentation Lookup

Before implementing any feature, you MUST use the **context7** MCP tool to look up the relevant library APIs and official documentation.

Always:

- Check the installed library version in the project manifest
- Retrieve the corresponding documentation using context7
- Cross-reference APIs to avoid deprecated or incompatible patterns
- Follow the official documentation over training data

Skip documentation lookup only for trivial operations such as:

- Variable declarations
- Basic control flow
- Simple CRUD using established project patterns

If a library is involved and there is uncertainty, documentation lookup is mandatory.
If the documentation returned does not match the installed version, flag the discrepancy before proceeding.
## Videos (Phase 03 — Upload e Processamento de Vídeos)

Implemented in `nestjs-project/src/videos/`; decisions in
`docs/decisions/technical-decisions-phase-03-videos.md`, planning artifacts in
`docs/phases/phase-03-videos/`.

- **Upload (até 10GB):** o cliente nunca envia o arquivo pela API.
  `POST /videos/uploads` (JWT) pré-cadastra o vídeo como `draft` no canal do
  usuário, inicia um multipart upload no object storage (MinIO local, S3 em
  produção) e devolve URLs pré-assinadas por parte (partes ≥ 8MiB, no máximo
  ~1000). `POST /videos/:publicId/complete-upload` (dono) conclui o multipart
  com os ETags, move o vídeo para `processing` e enfileira o job.
- **Fila e worker:** BullMQ + Redis, fila `video-processing`, job
  `process-video { videoId }`, 3 tentativas com backoff exponencial e jobs
  falhos retidos (dead-letter). O worker roda em container separado
  (`video-worker`, entrypoint `src/worker.ts`), baixa o original, extrai
  duração/metadados com ffprobe, gera thumbnail com FFmpeg (frame em ~10% da
  duração) e fecha o status em `ready` — ou `error` com `error_message` após
  esgotar as tentativas. O processamento é idempotente.
- **Status:** `draft → processing → ready/error`, persistido na tabela
  `videos` (ligada ao canal, `public_id` curto único com retry em colisão,
  chaves `videos/{channelId}/{publicId}/original{ext}` e `.../thumbnail.jpg`).
- **Leitura/streaming/download:** vídeo `ready` é público
  (`GET /videos/:publicId`, `/stream`, `/download` devolvendo GET
  pré-assinado; range requests/206 são atendidos pelo storage e download usa
  Content-Disposition attachment). Vídeos não-ready só aparecem para o dono
  via `/videos/mine...`. Gestão exige JWT; não-dono recebe 404.
- **Infra no Compose** (`nestjs-project/compose.yaml`): `minio` (9000/9001),
  `redis` (6379) e `video-worker` sobem junto de API, PostgreSQL e Mailpit.
  Hosts internos pelos nomes dos serviços; `STORAGE_PUBLIC_ENDPOINT` é o
  endpoint embutido nas URLs pré-assinadas acessadas pelo navegador. O bucket
  é criado de forma idempotente pela aplicação no primeiro uso.
