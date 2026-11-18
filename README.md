# SYNAPSE // Architecture Digital Twin & Schema Blast-Radius Simulator

> **Real-Time Software Architecture Digital Twin & Schema Blast-Radius Simulator**
> *Prevent production outages before deploying a single line of DDL, backend DTO, or API contract change.*
> *Previna incidentes em produção antes de aplicar qualquer alteração de schema, DTO ou contrato de API.*

---

## 🇺🇸 English — Overview & B2B Value Proposition

Modern engineering teams ship across polyglot stacks—PostgreSQL/SQL Server schemas, .NET/C# Dapper repositories, REST/event workers, and Next.js/TypeScript frontends. A single column rename, data type change (`NUMERIC(12,2)` → `BIGINT`), or `NOT NULL` constraint can silently break downstream queries, serialization layers, and customer-facing UIs.

**SYNAPSE** transforms raw schemas and source artifacts into an interactive **Architecture Digital Twin** so platform, backend, and SRE teams can simulate schema mutations in seconds, quantify deployment risk (`0–100`), visualize cascading failures across every layer, and generate production-safe **Zero-Downtime Expand & Contract** migration plans.

### Core Capabilities

- **60fps Interactive Digital Twin Canvas (`HTML5 <canvas>`)**: Layered left-to-right topology (`database` → `repository` → `api` & `worker` → `frontend`) with continuous contract particle streams, hover dependency tracing, concentric shockwave rings, and real-time severity color coding (`BREAKING` rose, `HIGH_RISK` amber, `SAFE_ADAPT` emerald).
- **Multi-Stack Structural Parser (SQL / C# / TypeScript)**: Import custom `CREATE TABLE` DDL (PostgreSQL / SQL Server), C# Dapper queries, ASP.NET / TypeScript API routes, and React/TypeScript frontend interfaces to build a live dependency graph on the fly.
- **Deterministic Blast-Radius Engine**: Directional downstream BFS traversal evaluating `rename`, `change-type`, `remove`, and `make-non-null` mutations with exact depth, file-level breakage diagnostics, and actionable remediation guidance.
- **Zero-Downtime Expand & Contract Plans**: Auto-generates a 4-phase rollout playbook (**Phase 1: Expand**, **Phase 2: Backfill**, **Phase 3: Switch Readers**, **Phase 4: Contract**) complete with SQL, C#, and TypeScript snippets plus one-click `.md` playbook export.
- **Enterprise Reference Twins**:
  - **OmniPay Core**: `.NET 8 + Postgres + Next.js` fintech architecture across 5 layers (tables, Dapper repositories, ASP.NET controllers, settlement worker, and React UI).
  - **LogiFleet SaaS**: Event-driven IoT & logistics microservices architecture.

### Tech Stack

- **Framework**: Next.js 14 (App Router), React 18, TypeScript 5.6 (strict mode)
- **Styling**: Tailwind CSS 3.4 (dark cyber-architecture palette), Lucide React icons
- **Rendering**: Native 60fps HTML5 `<canvas>` with `ResizeObserver` & `devicePixelRatio` scaling

### Quickstart

```bash
# 1. Install dependencies
npm install

# 2. Run verification suite (Blast-Radius Engine & Custom Parser)
npm run verify

# 3. Start local development server
npm run dev

# 4. Production build check
npm run build
```

Open `http://localhost:3000` in your browser, select a node in the Digital Twin canvas, run a schema mutation (or one-click scenario), inspect the cascade impact, and copy or export your 4-phase Expand & Contract migration playbook.

---

## 🇧🇷 Português — Visão Geral e Proposta de Valor B2B

Times de engenharia modernos operam stacks distribuídas — bancos PostgreSQL/SQL Server, repositórios .NET/C# Dapper, APIs REST, workers assíncronos e frontends Next.js/TypeScript. Uma simples renomeação de coluna, troca de tipo (`NUMERIC(12,2)` → `BIGINT`) ou restrição `NOT NULL` pode quebrar silenciosamente queries SQL, serialização de DTOs e telas críticas em produção.

O **SYNAPSE** transforma definições de schema e trechos de código em um **Gêmeo Digital de Arquitetura (Architecture Digital Twin)** em tempo real, permitindo que times de Engenharia, Plataforma e SRE simulem mutações antes do deploy, mensurem o **Score de Risco (`0–100`)**, visualizem o raio de explosão (*Blast Radius*) por camada e gerem planos completos de migração **Expand & Contract com Zero-Downtime**.

### Capacidades Principais

- **Canvas Interativo a 60fps (`HTML5 <canvas>`)**: Topologia em camadas da esquerda para a direita (`database` → `repository` → `api` & `worker` → `frontend`) com partículas contínuas representando contratos ativos, inspeção ao passar o mouse, ondas de choque concêntricas e destaque por severidade (`BREAKING`, `HIGH_RISK`, `SAFE_ADAPT`).
- **Parser Estrutural SQL / C# / TypeScript**: Cole DDL (`CREATE TABLE ...` PostgreSQL ou SQL Server), código backend C# (Dapper, controllers ASP.NET) ou TypeScript e interfaces React/Next.js para gerar automaticamente o grafo de dependências do seu próprio sistema.
- **Motor Determinístico de Blast-Radius**: Busca direcional em largura (BFS) para mutações de `rename`, `change-type`, `remove` e `make-non-null`, listando profundidade do impacto, causa exata da quebra por arquivo/serviço e correção recomendada.
- **Planos Expand & Contract (Zero-Downtime)**: Gera automaticamente as 4 fases de migração segura (**Fase 1: Expand**, **Fase 2: Backfill**, **Fase 3: Switch Readers**, **Fase 4: Contract**) com snippets em SQL, C# e TypeScript prontos para copiar ou exportar em Markdown (`.md`).
- **Ambientes Enterprise Pré-Configurados**:
  - **OmniPay Core**: Arquitetura `.NET 8 + Postgres + Next.js` cobrindo banco, repositórios Dapper, APIs, worker de liquidação e frontend.
  - **LogiFleet SaaS**: Arquitetura orientada a eventos para telemetria IoT e logística.

### Stack Tecnológica

- **Framework**: Next.js 14 (App Router), React 18, TypeScript 5.6 (strict)
- **Estilização**: Tailwind CSS 3.4, Lucide React
- **Visualização**: HTML5 `<canvas>` 2D nativo a 60fps com `ResizeObserver` e suporte a `devicePixelRatio`

### Como Executar (Quickstart)

```bash
# 1. Instalar dependências
npm install

# 2. Executar suíte de verificação automatizada (Engine & Parser)
npm run verify

# 3. Iniciar ambiente de desenvolvimento
npm run dev

# 4. Gerar build de produção
npm run build
```

Acesse `http://localhost:3000`, clique em qualquer nó no Canvas, simule uma mutação de campo (ou use um cenário rápido em 1 clique), analise os serviços afetados por camada e exporte o playbook de migração **Expand & Contract**.
