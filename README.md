# SYNAPSE // Gêmeo Digital de Arquitetura e Simulador de Blast-Radius

> **Plataforma SaaS B2B de Gêmeo Digital de Arquitetura e Simulação de Raio de Impacto (*Blast Radius*)**  
> *Previna incidentes críticos em produção antes de aplicar qualquer alteração de schema SQL, DTO de backend ou contrato de API.*

---

## Visão Geral e Proposta de Valor

Times de engenharia modernos operam arquiteturas distribuídas com múltiplas camadas — bancos PostgreSQL e SQL Server, repositórios C#/.NET (Dapper), APIs REST, workers assíncronos e frontends em React/Next.js com TypeScript. Uma única renomeação de coluna, troca de tipo (`numeric(12,2)` → `bigint`) ou adição de restrição `NOT NULL` pode quebrar silenciosamente queries SQL em runtime, falhar na desserialização de DTOs e gerar valores indefinidos na interface do usuário.

O **SYNAPSE** converte definições de schema e código-fonte em um **Gêmeo Digital de Arquitetura** interativo em tempo real. Com ele, times de Plataforma, Backend e SRE conseguem:

- **Simular mutações antes do deploy** (`rename`, `change-type`, `remove`, `make-non-null`);
- **Mensurar o Score de Risco de Deploy (`0–100`)** e contabilizar serviços quebrados por camada;
- **Visualizar a propagação da falha em cascata** do banco de dados até o frontend em 60fps;
- **Gerar planos completos de migração Zero-Downtime (*Expand & Contract*)** prontos para copiar ou exportar em Markdown (`.md`).

---

## Principais Capacidades

- **Canvas Interativo a 60fps (`HTML5 <canvas>`)**:
  - Layout em camadas da esquerda para a direita (`database` → `repository` → `api` & `worker` → `frontend`) com física suave de molas, `ResizeObserver` e suporte a `devicePixelRatio`.
  - Partículas luminosas contínuas trafegando pelas arestas para representar contratos ativos (`sql-query`, `dto-mapping`, `http-contract`, `event-stream`).
  - Seleção de nós, destaque de conexões ao passar o mouse, ondas de choque concêntricas durante simulações e código de cores por severidade (`BREAKING`, `HIGH_RISK`, `SAFE_ADAPT`).
- **Parser Estrutural Multi-Stack (SQL / C# / TypeScript)**:
  - Permite colar DDL `CREATE TABLE` (PostgreSQL / SQL Server), código backend em C# ou TypeScript (repositórios Dapper, rotas `/api/...`, DTOs) e interfaces/componentes React no modal **Import Custom Stack** para construir o grafo de dependências automaticamente.
- **Motor Determinístico de Blast-Radius (BFS Direcional)**:
  - Executa busca em largura (*Breadth-First Search*) downstream a partir do nó e campo alterados, rastreando profundidade do impacto, diagnóstico exato por arquivo e sugestão de correção.
- **Plano Automático Zero-Downtime (*Expand & Contract*) em 4 Fases**:
  1. **Fase 1 — Expand**: `ALTER TABLE ... ADD COLUMN` e estratégia *dual-write* sem quebrar leitores legados.
  2. **Fase 2 — Backfill**: Script SQL seguro em lotes via `ctid` (`UPDATE ... WHERE ctid IN (...)`).
  3. **Fase 3 — Switch Readers**: Atualização tipada em repositório C# Dapper, DTO e contrato TypeScript no frontend.
  4. **Fase 4 — Contract**: Remoção controlada da coluna ou campo legado após validação.
- **Workspaces Enterprise Pré-Carregados**:
  - **OmniPay Core (`.NET 8 + Postgres + Next.js`)**: 14 nós interconectados cobrindo tabelas (`orders`, `ledger_entries`, `customers`, `subscriptions`), repositórios C# Dapper, controllers ASP.NET, worker de liquidação e telas Next.js.
  - **LogiFleet SaaS**: 12 nós voltados à arquitetura orientada a eventos, telemetria IoT e operações logísticas.
- **Exportação de Playbook**:
  - Botão de exportação em 1 clique (**Export Migration Playbook (.md)**) com resumo de risco, serviços afetados e passos da migração.

---

## Stack Tecnológica

- **Framework**: Next.js `14.2.18` (App Router) & React `18.3.1`
- **Linguagem**: TypeScript `5.6.3` (`strict: true`)
- **Estilização**: Tailwind CSS `3.4.15` (tema dark cyber-tactical) & Lucide React `0.460.0`
- **Renderização Gráfica**: HTML5 `<canvas>` 2D nativo a 60fps (sem bibliotecas pesadas de grafo)

---

## Estrutura do Projeto

```text
synapse-twin/
├── app/
│   ├── globals.css          # Estilos base, grid tático e scrollbars escuras
│   ├── layout.tsx           # Layout raiz e metadados da aplicação
│   └── page.tsx             # Interface em 3 painéis, HUD, importador e abas Expand & Contract
├── components/
│   └── SynapseCanvas.tsx    # Gêmeo Digital interativo em HTML5 Canvas 60fps
├── lib/
│   ├── types.ts             # Interfaces e tipos TypeScript do grafo e simulação
│   ├── presets.ts           # Workspaces OmniPay Core e LogiFleet SaaS
│   └── blastEngine.ts       # Parser SQL/C#/TS, motor BFS e gerador Expand & Contract
├── verify-synapse.mjs       # Suíte automatizada de verificação do motor e do parser
└── package.json             # Dependências e scripts do projeto
```

---

## Como Executar

```bash
# 1. Instalar dependências
npm install

# 2. Executar a suíte de verificação automatizada (Engine & Parser)
npm run verify

# 3. Iniciar o servidor de desenvolvimento
npm run dev

# 4. Gerar build de produção (type-check + otimização)
npm run build
```

Após iniciar `npm run dev`, acesse `http://localhost:3000`:
1. Escolha um workspace pré-carregado (**OmniPay Core** ou **LogiFleet SaaS**) ou importe seu próprio SQL/código em **+ Import Your Own SQL/Code**.
2. Clique em qualquer nó no Canvas para inspecionar suas colunas/campos no painel esquerdo.
3. Selecione um campo e o tipo de mutação (ou acione um cenário rápido em 1 clique) e execute **SIMULATE BLAST RADIUS**.
4. Analise os impactos por camada e copie ou exporte o plano **Expand & Contract** no painel direito.
