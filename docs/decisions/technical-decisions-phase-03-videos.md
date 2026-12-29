---
scope_type: phase
related_phases: [3]
status: decided
date: 2026-12-29
scope_description: "Upload e processamento de vídeos: object storage S3-compatível, upload multipart pré-assinado de até 10GB, fila de processamento, worker FFmpeg, URL pública única, streaming/download e ciclo de status."
---

# Technical Decisions — Phase 03: Upload e Processamento de Vídeos

_Subprojects in scope:_

- `nestjs-project/` — backend que entrega o módulo de vídeos, a infraestrutura
  (MinIO, Redis, worker) e os artefatos de planejamento.
- `next-frontend/` — fora do escopo desta fase (desafio de backend).

---

## TD-01: Tecnologia de fila de processamento

**Scope:** Backend

**Capability:** Processamento assíncrono pós-upload

**Context:** Depois do upload, o vídeo precisa ser processado (metadados,
thumbnail) fora do ciclo de request. O plano do projeto deixava a fila como
"TBD" — esta é a principal decisão de stack aberta da fase.

**Options:**

### Option A: BullMQ + Redis
- Fila madura no ecossistema Node/NestJS, com retry exponencial, jobs
  atrasados, concorrência configurável e conjunto de jobs falhos inspecionável.
- **Pros:** idiomática em NestJS; retry/backoff e retenção de falhas prontos;
  worker é um processo Node separado reutilizando o mesmo código; escala
  horizontal adicionando workers.
- **Cons:** exige um serviço Redis a mais no Compose; estado da fila fora do
  PostgreSQL (sem transação conjunta com o banco).

### Option B: pg-boss sobre o PostgreSQL existente
- Fila implementada sobre tabelas do PostgreSQL já presente na stack.
- **Pros:** nenhuma infraestrutura nova; enqueue pode participar da transação
  do banco.
- **Cons:** menos idiomática no ecossistema NestJS; polling no banco;
  throughput e ferramentas de inspeção inferiores ao BullMQ.

### Option C: RabbitMQ / SQS
- Brokers dedicados de mensageria.
- **Pros:** roteamento avançado, dead-letter queues nativas.
- **Cons:** peso operacional desproporcional para um único tipo de job;
  SQS adiciona dependência de nuvem no ambiente local.

**Recommendation:** **BullMQ + Redis** — melhor encaixe com NestJS, retry e
retenção de falhas prontos, custo de um container Redis no Compose.

**Decision:** A (BullMQ + Redis)

---

## TD-02: Estratégia de upload de arquivos grandes (até 10GB)

**Scope:** Backend

**Capability:** Upload de vídeo sem travar a API

**Context:** O arquivo pode ter até 10GB. Passar esse volume pela API
(multipart/form-data) prenderia memória/conexões do processo Node e é critério
de reprovação do desafio.

**Options:**

### Option A: Multipart pré-assinado direto ao object storage
- A API pré-cadastra o vídeo como `draft`, inicia um multipart upload no
  storage e devolve URLs pré-assinadas por parte; o cliente envia as partes
  direto ao storage e depois pede a conclusão à API com os ETags.
- **Pros:** o arquivo nunca passa pela API; partes podem ir em paralelo e ser
  retomadas; é o mecanismo nativo S3 para arquivos grandes.
- **Cons:** fluxo do cliente em três passos; URLs pré-assinadas expiram
  (mitigado com expiração generosa e novo initiate em caso de expiração).

### Option B: Upload via API com streaming para o storage
- A API recebe o corpo e repassa em stream ao storage.
- **Pros:** cliente simples, um único request.
- **Cons:** a API vira gargalo de banda e de conexões longas; 10GB por request
  é frágil e viola o requisito de não travar o sistema.

### Option C: Protocolo tus (resumable upload)
- Servidor tus dedicado com retomada por offset.
- **Pros:** retomada fina por bytes.
- **Cons:** serviço e protocolo adicionais; o multipart S3 já cobre retomada
  por parte sem infraestrutura nova.

**Recommendation:** **Multipart pré-assinado** — nativo do S3/MinIO, API fora
do caminho dos bytes.

**Decision:** A (multipart pré-assinado). Tamanho de parte: mínimo de 8MiB,
crescendo para manter no máximo ~1000 partes (10GB → partes de ~10MiB);
limite de 10GB validado no initiate e no tamanho declarado.

---

## TD-03: Object storage

**Scope:** Backend / Infraestrutura

**Capability:** Armazenar vídeos e thumbnails

**Context:** O plano já fixa S3-compatível; decide-se como usar, não qual.

**Options:**

### Option A: MinIO local + AWS SDK v3 (S3 API)
- MinIO no Compose falando a API do S3; em produção, o mesmo código aponta
  para o S3 real mudando endpoint/credenciais.
- **Pros:** paridade local/produção; multipart e presigned URLs idênticos;
  SDK oficial.
- **Cons:** dois endpoints a configurar (interno para a API/worker, público
  para as URLs pré-assinadas que o navegador acessa).

### Option B: Disco local / volume compartilhado
- **Pros:** simplicidade inicial.
- **Cons:** sem multipart pré-assinado, sem range eficiente, não escala e
  foge da arquitetura-alvo do projeto.

**Recommendation:** **MinIO + AWS SDK v3**, bucket único `streamtube-videos`
(configurável), chaves `videos/{channelId}/{publicId}/original{ext}` e
`videos/{channelId}/{publicId}/thumbnail.jpg`. Bucket criado de forma
idempotente pela aplicação (ensureBucket) no primeiro uso.

**Decision:** A (MinIO local, S3 em produção, bucket único, chaves por canal/vídeo)

---

## TD-04: Worker de processamento e FFmpeg

**Scope:** Backend / Infraestrutura

**Capability:** Duração/metadados e thumbnail automáticos

**Context:** O processamento precisa de ffprobe (duração, dimensões, codecs) e
FFmpeg (frame para thumbnail), fora do processo da API.

**Options:**

### Option A: Container worker separado (mesma imagem do backend + FFmpeg)
- Processo Node próprio consumindo a fila BullMQ, baixando o original do
  storage para arquivo temporário, rodando ffprobe/ffmpeg via `execFile`
  (sem shell) e subindo a thumbnail.
- **Pros:** isola CPU/memória do processamento; escala por réplicas;
  reutiliza entidades e serviços do backend.
- **Cons:** mais um serviço no Compose; download temporário do arquivo
  (limitado pelo tamanho do vídeo, apagado ao final).

### Option B: Processar dentro da API (consumer no mesmo processo)
- **Pros:** menos serviços.
- **Cons:** FFmpeg compete com requests HTTP; deploy/restart da API interrompe
  processamentos; viola a arquitetura-alvo (Video Worker como container).

**Recommendation:** **Worker em container separado**, thumbnail de um frame em
~10% da duração (fallback para 1s / primeiro frame em vídeos curtos),
idempotente: reprocessar sobrescreve a mesma chave de thumbnail e os mesmos
metadados.

**Decision:** A (worker separado, FFmpeg/ffprobe via execFile)

---

## TD-05: URL pública única do vídeo

**Scope:** Backend

**Capability:** Endereço estável e sem conflito por vídeo

**Options:**

### Option A: Identificador público curto não sequencial (12 chars base62)
- Gerado com `crypto.randomBytes`, constraint `unique` no banco e retry em
  colisão (mesmo padrão do nickname de canal da Fase 02).
- **Pros:** URLs curtas e não enumeráveis; colisão estatisticamente
  desprezível e tratada.
- **Cons:** exige retry na inserção.

### Option B: UUID como identificador público
- **Pros:** já existe como PK.
- **Cons:** URL longa; expõe a chave primária interna.

**Recommendation:** **public_id de 12 caracteres base62** com unique + retry.

**Decision:** A (public_id curto, unique, retry em colisão)

---

## TD-06: Streaming e download

**Scope:** Backend

**Capability:** Assistir sem baixar o arquivo inteiro; baixar quando quiser

**Options:**

### Option A: GET pré-assinado do storage (range nativo)
- A API autoriza e devolve uma URL pré-assinada de curta duração; o player
  faz range requests (206 Partial Content) direto no storage. Download usa a
  mesma URL com `Content-Disposition: attachment`.
- **Pros:** bytes fora da API; range/seek nativos do S3/MinIO; autorização
  continua na API.
- **Cons:** URL válida até expirar para quem a tiver (mitigado com expiração
  curta, padrão 1h).

### Option B: Proxy de streaming pela API
- **Pros:** controle total por request.
- **Cons:** banda e conexões presas na API; reimplementar range na mão.

**Recommendation:** **GET pré-assinado com range do storage**.

**Decision:** A (presigned GET; download via Content-Disposition)

---

## TD-07: Ciclo de status e comportamento em falha

**Scope:** Backend

**Capability:** draft → processing → ready/error refletido no banco

**Options:**

### Option A: Status persistido + retry com backoff + falha registrada
- `draft` no pré-cadastro; `processing` ao concluir o upload e enfileirar;
  `ready` ao fim do worker; `error` após esgotar as tentativas, com
  `error_message` gravada no vídeo. BullMQ com 3 tentativas e backoff
  exponencial; jobs falhos retidos no Redis (dead-letter inspecionável).
- **Pros:** estado sempre consultável; falha visível para o dono; retry
  automático para falhas transitórias.
- **Cons:** dois lugares de verdade durante o processamento (banco + fila),
  reconciliados pelo worker idempotente.

### Option B: Falha silenciosa / status só na fila
- **Cons:** dono não sabe que o vídeo quebrou; viola o requisito de ciclo de
  status no banco.

**Recommendation:** **Option A**.

**Decision:** A (draft → processing → ready/error; 3 tentativas, backoff
exponencial, jobs falhos retidos, error_message no vídeo)

---

## TD-08: Autorização de leitura e gestão

**Scope:** Backend

**Capability:** Quem gerencia e quem assiste

**Context:** O CLAUDE.md define que usuários anônimos assistem livremente e
ações sociais/gestão exigem autenticação. Cada usuário tem um canal 1:1 e os
vídeos pertencem ao canal.

**Options:**

### Option A: Dono gerencia; vídeo ready é público; não-ready só do dono
- Initiate/complete/listagem própria exigem JWT e operam sobre o canal do
  usuário; `GET /videos/:publicId`, stream e download públicos apenas quando
  `ready`; o dono acessa qualquer status via `/videos/mine/:publicId`.
- **Pros:** coerente com o produto (assistir livre) sem vazar rascunhos.
- **Cons:** duas rotas de leitura (pública e do dono).

### Option B: Tudo autenticado
- **Cons:** contradiz a definição do produto no CLAUDE.md.

**Recommendation:** **Option A**.

**Decision:** A (gestão do dono via JWT; leitura pública só de vídeos ready)
