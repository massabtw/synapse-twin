"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Copy,
  Cpu,
  Database,
  Download,
  FileCode2,
  Flame,
  GitBranch,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Server,
  ShieldAlert,
  Sparkles,
  Terminal,
  Upload,
  X,
  Zap,
} from "lucide-react";
import SynapseCanvas from "@/components/SynapseCanvas";
import {
  parseCustomArtifactsToGraph,
  simulateBlastRadius,
} from "@/lib/blastEngine";
import { PRESETS } from "@/lib/presets";
import type {
  ArchNode,
  ArchPreset,
  BlastSimulationResult,
  ChangeMutation,
  ImpactedItem,
  ImpactSeverity,
  MutationOperation,
  NodeLayer,
  QuickScenario,
} from "@/lib/types";

const LAYER_ORDER: NodeLayer[] = [
  "database",
  "repository",
  "worker",
  "api",
  "frontend",
];

const LAYER_META: Record<
  NodeLayer,
  {
    label: string;
    short: string;
    badgeClass: string;
    dotClass: string;
  }
> = {
  database: {
    label: "Database Schema",
    short: "DB",
    badgeClass: "border-cyan-400/40 bg-cyan-500/10 text-cyan-300",
    dotClass: "bg-cyan-400",
  },
  repository: {
    label: "Repository / ORM",
    short: "REPO",
    badgeClass: "border-indigo-400/40 bg-indigo-500/10 text-indigo-300",
    dotClass: "bg-indigo-400",
  },
  worker: {
    label: "Async Workers",
    short: "WORKER",
    badgeClass: "border-purple-400/40 bg-purple-500/10 text-purple-300",
    dotClass: "bg-purple-400",
  },
  api: {
    label: "API / Controllers",
    short: "API",
    badgeClass: "border-indigo-500/45 bg-indigo-500/15 text-indigo-200",
    dotClass: "bg-indigo-500",
  },
  frontend: {
    label: "Frontend UI",
    short: "UI",
    badgeClass: "border-emerald-400/40 bg-emerald-500/10 text-emerald-300",
    dotClass: "bg-emerald-400",
  },
};

const SEVERITY_BADGE: Record<
  ImpactSeverity,
  { label: string; badgeClass: string; cardClass: string }
> = {
  BREAKING: {
    label: "BREAKING",
    badgeClass: "border-rose-500/50 bg-rose-500/15 text-rose-300",
    cardClass: "border-rose-500/35 bg-rose-950/20 hover:border-rose-400/60",
  },
  HIGH_RISK: {
    label: "HIGH RISK",
    badgeClass: "border-amber-400/50 bg-amber-500/15 text-amber-300",
    cardClass: "border-amber-400/35 bg-amber-950/15 hover:border-amber-300/60",
  },
  SAFE_ADAPT: {
    label: "SAFE ADAPT",
    badgeClass: "border-emerald-400/45 bg-emerald-500/15 text-emerald-300",
    cardClass:
      "border-emerald-400/25 bg-emerald-950/15 hover:border-emerald-300/50",
  },
};

const OPERATION_OPTIONS: Array<{
  value: MutationOperation;
  label: string;
  hint: string;
}> = [
  {
    value: "change-type",
    label: "Change Data Type",
    hint: "Detects precision loss, narrowing & serialization drift",
  },
  {
    value: "rename",
    label: "Rename Field",
    hint: "Traces unaliased SQL projections, DTOs & UI props",
  },
  {
    value: "remove",
    label: "Drop Column / Field",
    hint: "Finds runtime column-not-found & broken UI bindings",
  },
  {
    value: "make-non-null",
    label: "Enforce NOT NULL",
    hint: "Flags nullable contracts & legacy write payloads",
  },
];

const SAMPLE_CUSTOM_SQL = `CREATE TABLE invoices (
  id uuid PRIMARY KEY,
  merchant_id uuid NOT NULL,
  gross_amount numeric(12,2) NOT NULL,
  fee_bps integer NOT NULL,
  currency varchar(3) NOT NULL,
  status varchar(24) NOT NULL
);

CREATE TABLE payouts (
  id uuid PRIMARY KEY,
  invoice_id uuid NOT NULL,
  net_cents bigint NOT NULL,
  settled_at timestamptz
);`;

const SAMPLE_CUSTOM_BACKEND = `public class InvoiceRepository
{
    // SELECT id, merchant_id, gross_amount, fee_bps, currency, status FROM invoices
    public Guid id { get; set; }
    public Guid merchant_id { get; set; }
    public decimal gross_amount { get; set; }
    public int fee_bps { get; set; }
    public string currency { get; set; }
    public string status { get; set; }
}

public class PayoutSettlementWorker : BackgroundService
{
    private readonly InvoiceRepository _repo;
    public decimal gross_amount { get; set; }
    public int fee_bps { get; set; }
    public long net_cents { get; set; }
    public string status { get; set; }
}

[ApiController]
[Route("/api/invoices")]
public class InvoiceController : ControllerBase
{
    private readonly InvoiceRepository _repo;
    public Guid id { get; set; }
    public decimal gross_amount { get; set; }
    public int fee_bps { get; set; }
    public string currency { get; set; }
    public string status { get; set; }
}`;

const SAMPLE_CUSTOM_FRONTEND = `export interface InvoiceSummaryDto {
  id: string;
  gross_amount: number;
  fee_bps: number;
  currency: string;
  status: string;
}

export function InvoiceCheckoutCard() {
  const endpoint = "/api/invoices";
  return endpoint;
}`;

function pickDefaultNodeAndField(nodes: ArchNode[]): {
  nodeId: string;
  fieldName: string;
} {
  const dbNode = nodes.find((n) => n.layer === "database") ?? nodes[0];
  if (!dbNode) return { nodeId: "", fieldName: "" };
  const preferredField =
    dbNode.fields.find(
      (f) => f.name.toLowerCase() !== "id" && !f.name.endsWith("_id")
    ) ?? dbNode.fields[0];
  return {
    nodeId: dbNode.id,
    fieldName: preferredField?.name ?? "",
  };
}

function buildCustomQuickScenarios(nodes: ArchNode[]): QuickScenario[] {
  const dbNode = nodes.find((n) => n.layer === "database") ?? nodes[0];
  if (!dbNode || dbNode.fields.length === 0) return [];
  const primaryField =
    dbNode.fields.find(
      (f) => f.name.toLowerCase() !== "id" && !f.name.endsWith("_id")
    ) ?? dbNode.fields[0];

  return [
    {
      label: `Convert '${primaryField.name}' to bigint`,
      description: `Simulates type migration on ${dbNode.label}.${primaryField.name} across extracted backend & frontend layers.`,
      mutation: {
        targetNodeId: dbNode.id,
        fieldName: primaryField.name,
        operation: "change-type",
        newValue: "bigint",
      },
    },
    {
      label: `Rename '${primaryField.name}' to '${primaryField.name}_v2'`,
      description: `Checks unaliased contract breakage when renaming ${dbNode.label}.${primaryField.name}.`,
      mutation: {
        targetNodeId: dbNode.id,
        fieldName: primaryField.name,
        operation: "rename",
        newValue: `${primaryField.name}_v2`,
      },
    },
  ];
}

function renderLayerIcon(layer: NodeLayer, className = "h-3.5 w-3.5") {
  switch (layer) {
    case "database":
      return <Database className={className} />;
    case "repository":
      return <GitBranch className={className} />;
    case "worker":
      return <Cpu className={className} />;
    case "api":
      return <Server className={className} />;
    case "frontend":
      return <Code2 className={className} />;
  }
}

export default function SynapsePage() {
  const initialPreset = PRESETS[0];
  const initialDefaults = pickDefaultNodeAndField(initialPreset.nodes);

  const [customPreset, setCustomPreset] = useState<ArchPreset | null>(null);
  const [activePresetId, setActivePresetId] = useState<string>(
    initialPreset.id
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>(
    initialDefaults.nodeId
  );
  const [selectedFieldName, setSelectedFieldName] = useState<string>(
    initialPreset.id === "omnipay-core"
      ? "total_amount"
      : initialDefaults.fieldName
  );
  const [operation, setOperation] = useState<MutationOperation>("change-type");
  const [newValue, setNewValue] = useState<string>("bigint");
  const [simulation, setSimulation] = useState<BlastSimulationResult | null>(
    null
  );
  const [activePhaseIdx, setActivePhaseIdx] = useState<number>(0);
  const [copiedPhaseIdx, setCopiedPhaseIdx] = useState<number | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  // Import Custom Stack Modal state
  const [isImportOpen, setIsImportOpen] = useState<boolean>(false);
  const [sqlInput, setSqlInput] = useState<string>(SAMPLE_CUSTOM_SQL);
  const [backendInput, setBackendInput] = useState<string>(
    SAMPLE_CUSTOM_BACKEND
  );
  const [frontendInput, setFrontendInput] = useState<string>(
    SAMPLE_CUSTOM_FRONTEND
  );
  const [importError, setImportError] = useState<string | null>(null);

  const activeWorkspace: ArchPreset = useMemo(() => {
    if (customPreset && activePresetId === customPreset.id) {
      return customPreset;
    }
    return PRESETS.find((p) => p.id === activePresetId) ?? PRESETS[0];
  }, [activePresetId, customPreset]);

  const selectedNode: ArchNode | null = useMemo(() => {
    return (
      activeWorkspace.nodes.find((n) => n.id === selectedNodeId) ??
      activeWorkspace.nodes[0] ??
      null
    );
  }, [activeWorkspace.nodes, selectedNodeId]);

  const activeFieldName = useMemo(() => {
    if (!selectedNode || selectedNode.fields.length === 0) return "";
    if (selectedNode.fields.some((f) => f.name === selectedFieldName)) {
      return selectedFieldName;
    }
    return selectedNode.fields[0].name;
  }, [selectedFieldName, selectedNode]);

  const activeFieldObj = useMemo(() => {
    return (
      selectedNode?.fields.find((f) => f.name === activeFieldName) ?? null
    );
  }, [activeFieldName, selectedNode]);

  const impactedByLayer = useMemo(() => {
    if (!simulation) return [];
    return LAYER_ORDER.map((layer) => ({
      layer,
      items: simulation.impacted.filter((item) => item.layer === layer),
    })).filter((group) => group.items.length > 0);
  }, [simulation]);

  const affectedLayers = useMemo(() => {
    if (!simulation) return [];
    const seen = new Set<NodeLayer>(
      simulation.impacted
        .filter((i) => i.severity !== "SAFE_ADAPT" || simulation.totalBrokenNodes === 0)
        .map((i) => i.layer)
    );
    return LAYER_ORDER.filter((l) => seen.has(l));
  }, [simulation]);

  const handleSelectPreset = (preset: ArchPreset) => {
    setActivePresetId(preset.id);
    const defaults = pickDefaultNodeAndField(preset.nodes);
    setSelectedNodeId(defaults.nodeId);
    setSelectedFieldName(
      preset.id === "omnipay-core" ? "total_amount" : defaults.fieldName
    );
    setOperation("change-type");
    setNewValue("bigint");
    setSimulation(null);
    setActivePhaseIdx(0);
  };

  const handleSelectNode = (nodeId: string) => {
    const found = activeWorkspace.nodes.find((n) => n.id === nodeId);
    if (!found) return;
    setSelectedNodeId(found.id);
    const firstNonId =
      found.fields.find((f) => f.name.toLowerCase() !== "id") ??
      found.fields[0];
    setSelectedFieldName(firstNonId?.name ?? "");
  };

  const handleOperationChange = (nextOp: MutationOperation) => {
    setOperation(nextOp);
    if (nextOp === "change-type") {
      setNewValue((prev) => (prev.trim() ? prev : "bigint"));
    } else if (nextOp === "rename") {
      setNewValue(activeFieldName ? `${activeFieldName}_v2` : "field_v2");
    } else {
      setNewValue("");
    }
  };

  const runSimulation = (mutation: ChangeMutation) => {
    const result = simulateBlastRadius(
      activeWorkspace.nodes,
      activeWorkspace.edges,
      mutation
    );
    setSimulation(result);
    setActivePhaseIdx(0);
    setCopiedPhaseIdx(null);
  };

  const handleSimulateCurrent = () => {
    if (!selectedNode || !activeFieldName) return;
    const effectiveNewValue =
      operation === "rename"
        ? newValue.trim() || `${activeFieldName}_v2`
        : operation === "change-type"
        ? newValue.trim() || "bigint"
        : undefined;

    runSimulation({
      targetNodeId: selectedNode.id,
      fieldName: activeFieldName,
      operation,
      newValue: effectiveNewValue,
    });
  };

  const handleRunQuickScenario = (scenario: QuickScenario) => {
    setSelectedNodeId(scenario.mutation.targetNodeId);
    setSelectedFieldName(scenario.mutation.fieldName);
    setOperation(scenario.mutation.operation);
    setNewValue(scenario.mutation.newValue ?? "");
    runSimulation(scenario.mutation);
  };

  const handleGenerateCustomGraph = () => {
    setImportError(null);
    const parsed = parseCustomArtifactsToGraph(
      sqlInput,
      backendInput,
      frontendInput
    );

    if (parsed.nodes.length === 0) {
      setImportError(
        "No tables, services, or components were recognized. Include at least one SQL CREATE TABLE, C#/TS class, or React component."
      );
      return;
    }

    const customBuilt: ArchPreset = {
      id: "custom-imported-stack",
      name: "Custom Imported Stack",
      description: `User-imported digital twin with ${parsed.nodes.length} nodes and ${parsed.edges.length} contract edges.`,
      nodes: parsed.nodes,
      edges: parsed.edges,
      quickScenarios: buildCustomQuickScenarios(parsed.nodes),
    };

    const defaults = pickDefaultNodeAndField(customBuilt.nodes);
    setCustomPreset(customBuilt);
    setActivePresetId(customBuilt.id);
    setSelectedNodeId(defaults.nodeId);
    setSelectedFieldName(defaults.fieldName);
    setOperation("change-type");
    setNewValue("bigint");
    setSimulation(null);
    setActivePhaseIdx(0);
    setIsImportOpen(false);
  };

  const handleCopyPhaseCode = async (idx: number, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedPhaseIdx(idx);
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null;
        setCopiedPhaseIdx((current) => (current === idx ? null : current));
      }, 1800);
    } catch {
      setCopiedPhaseIdx(null);
    }
  };

  const handleExportPlaybook = () => {
    const timestamp = new Date().toISOString();
    const lines: string[] = [
      `# SYNAPSE // Architecture Digital Twin & Migration Playbook`,
      ``,
      `- **Workspace**: ${activeWorkspace.name}`,
      `- **Generated At**: ${timestamp}`,
      `- **Graph Topology**: ${activeWorkspace.nodes.length} nodes across ${
        new Set(activeWorkspace.nodes.map((n) => n.layer)).size
      } layers, ${activeWorkspace.edges.length} data-contract edges`,
      ``,
      `## 1. Architecture Topology Inventory`,
      ``,
    ];

    for (const layer of LAYER_ORDER) {
      const layerNodes = activeWorkspace.nodes.filter((n) => n.layer === layer);
      if (layerNodes.length === 0) continue;
      lines.push(`### ${LAYER_META[layer].label}`);
      for (const n of layerNodes) {
        const fieldSummary = n.fields
          .map((f) => `\`${f.name}: ${f.type}${f.nullable ? "?" : ""}\``)
          .join(", ");
        lines.push(`- **${n.label}** (\`${n.fileHint}\`) — ${fieldSummary || "no extracted fields"}`);
      }
      lines.push("");
    }

    if (simulation) {
      const targetNode = activeWorkspace.nodes.find(
        (n) => n.id === simulation.mutation.targetNodeId
      );
      lines.push(`## 2. Blast-Radius Simulation Summary`);
      lines.push("");
      lines.push(
        `- **Target**: \`${targetNode?.label ?? simulation.mutation.targetNodeId}.${simulation.mutation.fieldName}\``
      );
      lines.push(
        `- **Operation**: \`${simulation.mutation.operation}\`${
          simulation.mutation.newValue
            ? ` -> \`${simulation.mutation.newValue}\``
            : ""
        }`
      );
      lines.push(`- **Deployment Risk Score**: **${simulation.riskScore} / 100**`);
      lines.push(`- **Broken Services**: **${simulation.totalBrokenNodes}**`);
      lines.push(
        `- **Affected Layers**: ${
          affectedLayers.length > 0
            ? affectedLayers.map((l) => LAYER_META[l].label).join(", ")
            : "None"
        }`
      );
      lines.push("");
      lines.push(`## 3. Cascade Impact Breakdown`);
      lines.push("");

      if (simulation.impacted.length === 0) {
        lines.push("No downstream impacted consumers detected.");
      } else {
        for (const item of simulation.impacted) {
          lines.push(
            `### [${item.severity}] ${item.nodeLabel} (${item.layer} · Depth ${item.depth})`
          );
          lines.push(`- **Impact Reason**: ${item.reason}`);
          lines.push(`- **Suggested Fix**: ${item.suggestedFix}`);
          lines.push("");
        }
      }

      lines.push(`## 4. Zero-Downtime Expand & Contract Migration Plan`);
      lines.push("");
      for (const step of simulation.migrationPlanSteps) {
        lines.push(`### ${step.phase} — ${step.title}`);
        lines.push("```sql");
        lines.push(step.sqlOrCode);
        lines.push("```");
        lines.push("");
      }
    } else {
      lines.push(`## 2. Blast-Radius Simulation`);
      lines.push("");
      lines.push(
        `No active schema mutation simulation has been executed yet. Select any node and field in Synapse to generate a 4-phase Expand & Contract migration plan.`
      );
    }

    const blob = new Blob([lines.join("\n")], {
      type: "text/markdown;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `synapse-playbook-${activeWorkspace.id}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const riskScore = simulation?.riskScore ?? 0;
  const riskColorClass =
    riskScore >= 70
      ? "text-rose-400"
      : riskScore >= 35
      ? "text-amber-300"
      : simulation
      ? "text-emerald-400"
      : "text-slate-300";

  const riskBarClass =
    riskScore >= 70
      ? "bg-rose-500 shadow-glow-rose"
      : riskScore >= 35
      ? "bg-amber-400 shadow-glow-amber"
      : "bg-emerald-400 shadow-glow-emerald";

  const activePlanSteps = simulation?.migrationPlanSteps ?? [];
  const currentPlanStep = activePlanSteps[activePhaseIdx] ?? activePlanSteps[0];

  return (
    <div className="flex min-h-screen flex-col text-slate-100">
      {/* Topbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-slate-950/85 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1680px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Brand Logo */}
          <div className="flex items-center gap-3">
            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-indigo-500/40 bg-indigo-500/15 shadow-glow-indigo">
              <Activity className="h-5 w-5 text-cyan-400" />
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-cyan-400 ring-2 ring-slate-950" />
            </div>
            <div>
              <h1 className="flex flex-wrap items-center gap-2 text-sm font-bold tracking-wider text-slate-100 sm:text-base">
                <span className="bg-gradient-to-r from-cyan-300 via-indigo-300 to-indigo-400 bg-clip-text text-transparent">
                  SYNAPSE
                </span>
                <span className="font-mono text-xs font-medium text-slate-400 sm:text-sm">
                  {`// Architecture Digital Twin & Blast-Radius Simulator`}
                </span>
              </h1>
            </div>
          </div>

          {/* Preset Switcher + Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-1">
              <button
                type="button"
                onClick={() => handleSelectPreset(PRESETS[0])}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeWorkspace.id === PRESETS[0].id
                    ? "bg-indigo-500/25 text-cyan-200 ring-1 ring-indigo-400/50 shadow-glow-indigo"
                    : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-200"
                }`}
              >
                OmniPay .NET+Next
              </button>
              <button
                type="button"
                onClick={() => handleSelectPreset(PRESETS[1])}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  activeWorkspace.id === PRESETS[1].id
                    ? "bg-indigo-500/25 text-cyan-200 ring-1 ring-indigo-400/50 shadow-glow-indigo"
                    : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-200"
                }`}
              >
                LogiFleet
              </button>
              {customPreset && (
                <button
                  type="button"
                  onClick={() => handleSelectPreset(customPreset)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    activeWorkspace.id === customPreset.id
                      ? "bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50 shadow-glow-cyan"
                      : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-200"
                  }`}
                >
                  Custom Stack
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setImportError(null);
                  setIsImportOpen(true);
                }}
                className="flex items-center gap-1.5 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/20 hover:text-cyan-200"
              >
                <Plus className="h-3.5 w-3.5" />
                Import Your Own SQL/Code
              </button>
            </div>

            <button
              type="button"
              onClick={handleExportPlaybook}
              className="flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900/90 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-indigo-400/50 hover:bg-slate-800 hover:text-white"
            >
              <Download className="h-3.5 w-3.5 text-cyan-400" />
              Export Migration Playbook (.md)
            </button>
          </div>
        </div>
      </header>

      {/* Main 3-Panel Workspace */}
      <main className="mx-auto grid w-full max-w-[1680px] flex-1 grid-cols-1 gap-4 p-4 lg:grid-cols-12 sm:p-5">
        {/* LEFT PANEL: Inspector & Mutation Lab */}
        <section className="synapse-panel flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 lg:col-span-3 lg:max-h-[calc(100vh-6.25rem)]">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-cyan-400" />
              <h2 className="text-xs font-bold uppercase tracking-widest text-slate-200">
                Inspector & Mutation Lab
              </h2>
            </div>
            <span className="rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
              {activeWorkspace.nodes.length} nodes
            </span>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {/* Selected Node Switcher & Meta */}
            <div className="space-y-2 rounded-xl border border-slate-800/90 bg-slate-900/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Target Node
                </span>
                {selectedNode && (
                  <span
                    className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      LAYER_META[selectedNode.layer].badgeClass
                    }`}
                  >
                    {renderLayerIcon(selectedNode.layer, "h-3 w-3")}
                    {LAYER_META[selectedNode.layer].short}
                  </span>
                )}
              </div>

              <select
                aria-label="Select Target Architecture Node"
                value={selectedNode?.id ?? ""}
                onChange={(e) => handleSelectNode(e.target.value)}
                className="w-full rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-2 text-xs font-semibold text-slate-100 outline-none transition focus:border-indigo-400"
              >
                {activeWorkspace.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    [{LAYER_META[n.layer].short}] {n.label}
                  </option>
                ))}
              </select>

              {selectedNode && (
                <p
                  title={selectedNode.fileHint}
                  className="truncate font-mono text-[11px] text-slate-400"
                >
                  {selectedNode.fileHint}
                </p>
              )}
            </div>

            {/* Fields List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Columns / Contract Fields
                </span>
                <span className="font-mono text-[10px] text-slate-500">
                  {selectedNode?.fields.length ?? 0} total
                </span>
              </div>

              <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
                {selectedNode && selectedNode.fields.length > 0 ? (
                  selectedNode.fields.map((field) => {
                    const isPicked = field.name === activeFieldName;
                    return (
                      <button
                        key={field.name}
                        type="button"
                        onClick={() => {
                          setSelectedFieldName(field.name);
                          if (operation === "rename") {
                            setNewValue(`${field.name}_v2`);
                          }
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                          isPicked
                            ? "border-cyan-400/60 bg-indigo-500/15 shadow-glow-cyan"
                            : "border-slate-800/90 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                              isPicked ? "bg-cyan-400" : "bg-slate-600"
                            }`}
                          />
                          <span className="truncate font-mono text-xs font-medium text-slate-100">
                            {field.name}
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-1.5">
                          <span className="rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300">
                            {field.type}
                          </span>
                          <span
                            className={`font-mono text-[9px] font-semibold ${
                              field.nullable
                                ? "text-amber-400/90"
                                : "text-slate-500"
                            }`}
                          >
                            {field.nullable ? "NULL" : "REQ"}
                          </span>
                        </div>
                      </button>
                    );
                  })
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-800 p-3 text-center text-xs text-slate-500">
                    No fields extracted for this node.
                  </div>
                )}
              </div>
            </div>

            {/* Mutation Builder */}
            <div className="space-y-3 rounded-xl border border-slate-800/90 bg-slate-900/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                  Schema Mutation
                </span>
                {activeFieldObj && (
                  <span className="truncate font-mono text-[10px] text-cyan-300">
                    {activeFieldObj.name} ({activeFieldObj.type})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {OPERATION_OPTIONS.map((op) => {
                  const active = operation === op.value;
                  return (
                    <button
                      key={op.value}
                      type="button"
                      onClick={() => handleOperationChange(op.value)}
                      className={`rounded-lg border px-2 py-2 text-left text-[11px] font-semibold transition ${
                        active
                          ? "border-indigo-400/70 bg-indigo-500/20 text-white"
                          : "border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                      }`}
                    >
                      {op.label}
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] leading-relaxed text-slate-400">
                {
                  OPERATION_OPTIONS.find((o) => o.value === operation)
                    ?.hint
                }
              </p>

              {(operation === "rename" || operation === "change-type") && (
                <div className="space-y-1">
                  <label className="block font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    {operation === "rename"
                      ? "New Column / Field Name"
                      : "Target Data Type"}
                  </label>
                  <input
                    type="text"
                    value={newValue}
                    onChange={(e) => setNewValue(e.target.value)}
                    placeholder={
                      operation === "rename"
                        ? `${activeFieldName || "field"}_v2`
                        : "bigint"
                    }
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-cyan-200 outline-none transition placeholder:text-slate-600 focus:border-cyan-400"
                  />
                </div>
              )}

              <button
                type="button"
                disabled={!selectedNode || !activeFieldName}
                onClick={handleSimulateCurrent}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 via-indigo-500 to-cyan-500 px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-white shadow-glow-indigo transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Zap className="h-4 w-4" />
                SIMULATE BLAST RADIUS
              </button>
            </div>

            {/* 1-Click Quick Scenarios */}
            {activeWorkspace.quickScenarios.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                    1-Click Quick Scenarios
                  </span>
                </div>
                <div className="space-y-2">
                  {activeWorkspace.quickScenarios.map((scenario) => (
                    <button
                      key={scenario.label}
                      type="button"
                      onClick={() => handleRunQuickScenario(scenario)}
                      className="group w-full rounded-xl border border-slate-800/90 bg-slate-900/50 p-2.5 text-left transition hover:border-indigo-400/50 hover:bg-indigo-950/30"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 group-hover:text-cyan-200">
                          {scenario.label}
                        </span>
                        <Play className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400 opacity-75 transition group-hover:translate-x-0.5 group-hover:opacity-100" />
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">
                        {scenario.description}
                      </p>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>

        {/* CENTER PANEL: Synapse Live Canvas + Floating HUD */}
        <section className="synapse-panel relative flex min-h-[540px] flex-col overflow-hidden rounded-2xl border border-slate-800/90 lg:col-span-5 lg:h-[calc(100vh-6.25rem)]">
          {/* Floating HUD at top */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-10 p-3">
            <div className="pointer-events-auto flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/90 bg-slate-950/85 px-3.5 py-2.5 shadow-lg backdrop-blur-md">
              <div className="flex flex-wrap items-center gap-4 sm:gap-5">
                {/* Risk Score */}
                <div className="min-w-[116px]">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      Deployment Risk
                    </span>
                    <span className={`font-mono text-sm font-bold ${riskColorClass}`}>
                      {simulation ? `${riskScore}/100` : "IDLE"}
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${
                        simulation ? riskBarClass : "bg-cyan-500/40"
                      }`}
                      style={{ width: `${simulation ? Math.max(6, riskScore) : 18}%` }}
                    />
                  </div>
                </div>

                {/* Broken Services */}
                <div>
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Broken Services
                  </span>
                  <span
                    className={`font-mono text-sm font-bold ${
                      (simulation?.totalBrokenNodes ?? 0) > 0
                        ? "text-rose-400"
                        : "text-slate-200"
                    }`}
                  >
                    {simulation ? simulation.totalBrokenNodes : 0}
                  </span>
                </div>

                {/* Affected Layers */}
                <div>
                  <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Affected Layers
                  </span>
                  <div className="mt-0.5 flex items-center gap-1">
                    {simulation && affectedLayers.length > 0 ? (
                      affectedLayers.map((l) => (
                        <span
                          key={l}
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${LAYER_META[l].badgeClass}`}
                        >
                          {LAYER_META[l].short}
                        </span>
                      ))
                    ) : (
                      <span className="font-mono text-xs text-slate-400">
                        {simulation ? "0 / 5" : "All 5 live"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={!simulation}
                onClick={() => setSimulation(null)}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Simulation
              </button>
            </div>
          </div>

          {/* 60fps HTML5 Interactive Canvas */}
          <div className="flex-1">
            <SynapseCanvas
              nodes={activeWorkspace.nodes}
              edges={activeWorkspace.edges}
              selectedNodeId={selectedNode?.id ?? null}
              onSelectNode={handleSelectNode}
              simulation={simulation}
            />
          </div>

          {/* Bottom-left Tactical Legend */}
          <div className="pointer-events-none absolute bottom-8 left-3 z-10 hidden flex-wrap items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/80 px-2.5 py-1 text-[10px] text-slate-400 backdrop-blur sm:flex">
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-cyan-400" />
              SQL
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-indigo-400" />
              DTO
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              HTTP
            </span>
            <span className="flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-purple-400" />
              Event
            </span>
            {simulation && (
              <>
                <span className="mx-1 text-slate-700">|</span>
                <span className="flex items-center gap-1 text-rose-300">
                  <span className="h-2 w-2 rounded-full bg-rose-500" />
                  BREAKING
                </span>
                <span className="flex items-center gap-1 text-amber-300">
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                  HIGH_RISK
                </span>
                <span className="flex items-center gap-1 text-emerald-300">
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  SAFE
                </span>
              </>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: Cascade Impact & Zero-Downtime Plan */}
        <section className="synapse-panel flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 lg:col-span-4 lg:max-h-[calc(100vh-6.25rem)]">
          <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-rose-400" />
              <h2 className="text-xs font-bold uppercase tracking-widest text-slate-200">
                Cascade Impact & Zero-Downtime Plan
              </h2>
            </div>
            {simulation && (
              <span className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-rose-300">
                {simulation.impacted.length} impacted
              </span>
            )}
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {!simulation ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-dashed border-slate-700/80 bg-slate-900/40 p-5 text-center">
                  <ShieldAlert className="mx-auto h-8 w-8 text-indigo-400/80" />
                  <h3 className="mt-3 text-sm font-bold text-slate-100">
                    Digital Twin Telemetry Active
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    Select any node in the graph or pick a field in the{" "}
                    <span className="text-cyan-300">Mutation Lab</span> to trace
                    downstream SQL, DTO, Event, and UI contract breakages.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11px]">
                    <span className="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 font-mono text-slate-300">
                      {activeWorkspace.nodes.length} nodes
                    </span>
                    <span className="rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 font-mono text-slate-300">
                      {activeWorkspace.edges.length} edges
                    </span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4">
                  <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-300">
                    <Layers className="h-3.5 w-3.5 text-emerald-400" />
                    Zero-Downtime Expand & Contract
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    Every simulation synthesizes a production-ready 4-phase
                    migration playbook covering dual-write triggers, batched{" "}
                    <code className="text-cyan-300">ctid</code> backfills,
                    typed Dapper/API/TypeScript cutovers, and safe legacy drops.
                  </p>
                </div>
              </div>
            ) : (
              <>
                {/* Layer-grouped Impacted Services */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2">
                    <div className="flex items-center gap-1.5 text-xs">
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      <span className="font-mono font-semibold text-slate-100">
                        {activeWorkspace.nodes.find(
                          (n) => n.id === simulation.mutation.targetNodeId
                        )?.label ?? simulation.mutation.targetNodeId}
                        .{simulation.mutation.fieldName}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 font-mono text-[10px]">
                      <span className="rounded bg-slate-950 px-1.5 py-0.5 text-cyan-300">
                        {simulation.mutation.operation}
                      </span>
                      {simulation.mutation.newValue && (
                        <>
                          <ArrowRight className="h-3 w-3 text-slate-500" />
                          <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-indigo-200">
                            {simulation.mutation.newValue}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {impactedByLayer.length === 0 ? (
                    <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4 text-center">
                      <CheckCircle2 className="mx-auto h-6 w-6 text-emerald-400" />
                      <p className="mt-2 text-xs font-semibold text-emerald-200">
                        No downstream consumers broken by this change.
                      </p>
                    </div>
                  ) : (
                    impactedByLayer.map((group) => (
                      <div key={group.layer} className="space-y-1.5">
                        <div className="flex items-center justify-between px-1">
                          <span className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${LAYER_META[group.layer].dotClass}`}
                            />
                            {LAYER_META[group.layer].label}
                          </span>
                          <span className="font-mono text-[10px] text-slate-500">
                            {group.items.length}
                          </span>
                        </div>

                        <div className="space-y-2">
                          {group.items.map((item: ImpactedItem) => {
                            const sev = SEVERITY_BADGE[item.severity];
                            return (
                              <button
                                key={item.nodeId}
                                type="button"
                                onClick={() => handleSelectNode(item.nodeId)}
                                className={`w-full rounded-xl border p-3 text-left transition ${sev.cardClass}`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-bold text-slate-100">
                                      {item.nodeLabel}
                                    </span>
                                    <ChevronRight className="h-3 w-3 text-slate-500" />
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="rounded border border-slate-700/80 bg-slate-950/80 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                                      Depth {item.depth}
                                    </span>
                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${sev.badgeClass}`}
                                    >
                                      {sev.label}
                                    </span>
                                  </div>
                                </div>
                                <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                                  {item.reason}
                                </p>
                                <div className="mt-2 rounded-lg border border-slate-800/90 bg-slate-950/75 px-2.5 py-1.5 text-[11px] leading-snug text-cyan-200/90">
                                  <span className="font-mono text-[10px] font-bold uppercase text-cyan-400">
                                    Fix:{" "}
                                  </span>
                                  {item.suggestedFix}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {/* 4-Phase Zero-Downtime Expand & Contract Plan */}
                {activePlanSteps.length > 0 && currentPlanStep && (
                  <div className="space-y-2.5 border-t border-slate-800/80 pt-4">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5">
                        <FileCode2 className="h-4 w-4 text-emerald-400" />
                        <h3 className="text-xs font-bold uppercase tracking-wider text-slate-200">
                          Zero-Downtime Expand & Contract
                        </h3>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          handleCopyPhaseCode(
                            activePhaseIdx,
                            currentPlanStep.sqlOrCode
                          )
                        }
                        className="flex items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-slate-200 transition hover:border-cyan-400/50 hover:text-cyan-200"
                      >
                        {copiedPhaseIdx === activePhaseIdx ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-400" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3 text-cyan-400" />
                            Copy Snippet
                          </>
                        )}
                      </button>
                    </div>

                    {/* 4 Phase Tabs */}
                    <div className="grid grid-cols-2 gap-1 sm:grid-cols-4">
                      {activePlanSteps.map((step, idx) => {
                        const isActive = idx === activePhaseIdx;
                        const shortTab = step.phase.replace(/^Phase\s+/i, "P");
                        return (
                          <button
                            key={step.phase}
                            type="button"
                            onClick={() => setActivePhaseIdx(idx)}
                            className={`truncate rounded-lg border px-2 py-1.5 font-mono text-[10px] font-semibold transition ${
                              isActive
                                ? "border-cyan-400/60 bg-cyan-500/15 text-cyan-200 shadow-glow-cyan"
                                : "border-slate-800 bg-slate-900/60 text-slate-400 hover:border-slate-700 hover:text-slate-200"
                            }`}
                            title={step.phase}
                          >
                            {shortTab}
                          </button>
                        );
                      })}
                    </div>

                    {/* Active Phase Card */}
                    <div className="rounded-xl border border-slate-800 bg-slate-950/90">
                      <div className="flex items-center justify-between border-b border-slate-800/80 px-3 py-2">
                        <span className="font-mono text-[11px] font-bold text-indigo-300">
                          {currentPlanStep.phase}
                        </span>
                        <span className="truncate pl-2 text-[11px] text-slate-300">
                          {currentPlanStep.title}
                        </span>
                      </div>
                      <pre className="max-h-64 overflow-auto p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                        <code>{currentPlanStep.sqlOrCode}</code>
                      </pre>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </section>
      </main>

      {/* Import Custom Stack Modal */}
      {isImportOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="import-custom-stack-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-md"
        >
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl">
            {/* Modal Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-400/40 bg-cyan-500/15">
                  <Upload className="h-4 w-4 text-cyan-300" />
                </div>
                <div>
                  <h2
                    id="import-custom-stack-title"
                    className="text-sm font-bold text-slate-100"
                  >
                    Import Custom Stack
                  </h2>
                  <p className="text-xs text-slate-400">
                    Paste SQL DDL, backend C#/TypeScript repositories or APIs,
                    and React components to synthesize a live Digital Twin.
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSqlInput(SAMPLE_CUSTOM_SQL);
                    setBackendInput(SAMPLE_CUSTOM_BACKEND);
                    setFrontendInput(SAMPLE_CUSTOM_FRONTEND);
                    setImportError(null);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800/90 px-3 py-1.5 text-xs font-semibold text-cyan-300 transition hover:border-cyan-400/50 hover:bg-slate-800"
                >
                  Load Sample Starter
                </button>
                <button
                  type="button"
                  onClick={() => setIsImportOpen(false)}
                  aria-label="Close Import Modal"
                  className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Modal Editors */}
            <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 md:grid-cols-3">
              <div className="flex flex-col space-y-2">
                <label className="flex items-center justify-between text-xs font-bold text-cyan-300">
                  <span>1. SQL DDL (PostgreSQL / MSSQL)</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    .sql
                  </span>
                </label>
                <textarea
                  value={sqlInput}
                  onChange={(e) => setSqlInput(e.target.value)}
                  rows={14}
                  spellCheck={false}
                  placeholder="CREATE TABLE users (id uuid, email text);"
                  className="w-full flex-1 resize-none rounded-xl border border-slate-700/80 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-cyan-400"
                />
              </div>

              <div className="flex flex-col space-y-2">
                <label className="flex items-center justify-between text-xs font-bold text-indigo-300">
                  <span>2. Backend (C# / TypeScript)</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    .cs / .ts
                  </span>
                </label>
                <textarea
                  value={backendInput}
                  onChange={(e) => setBackendInput(e.target.value)}
                  rows={14}
                  spellCheck={false}
                  placeholder="public class OrderRepository { ... }"
                  className="w-full flex-1 resize-none rounded-xl border border-slate-700/80 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-indigo-400"
                />
              </div>

              <div className="flex flex-col space-y-2">
                <label className="flex items-center justify-between text-xs font-bold text-emerald-300">
                  <span>3. Frontend React / TS Contracts</span>
                  <span className="font-mono text-[10px] text-slate-400">
                    .tsx / .ts
                  </span>
                </label>
                <textarea
                  value={frontendInput}
                  onChange={(e) => setFrontendInput(e.target.value)}
                  rows={14}
                  spellCheck={false}
                  placeholder="export interface OrderDto { ... }"
                  className="w-full flex-1 resize-none rounded-xl border border-slate-700/80 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-200 outline-none focus:border-emerald-400"
                />
              </div>
            </div>

            {importError && (
              <div className="mx-5 mb-3 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-2.5 text-xs text-rose-200">
                {importError}
              </div>
            )}

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-950/60 px-5 py-3.5">
              <button
                type="button"
                onClick={() => {
                  setSqlInput("");
                  setBackendInput("");
                  setFrontendInput("");
                  setImportError(null);
                }}
                className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              >
                Clear All
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsImportOpen(false)}
                  className="rounded-xl border border-slate-700 bg-slate-900 px-4 py-2 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleGenerateCustomGraph}
                  className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-cyan-500 px-5 py-2 text-xs font-bold text-white shadow-glow-cyan transition hover:brightness-110"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Generate Digital Twin
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
