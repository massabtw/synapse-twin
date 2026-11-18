export type NodeLayer = "database" | "repository" | "api" | "worker" | "frontend";

export interface ArchField {
  name: string;
  type: string;
  nullable?: boolean;
}

export interface ArchNode {
  id: string;
  label: string;
  layer: NodeLayer;
  fileHint: string;
  fields: ArchField[];
}

export type RelationType =
  | "sql-query"
  | "dto-mapping"
  | "http-contract"
  | "event-stream";

export interface ArchEdge {
  id: string;
  source: string;
  target: string;
  contractFields: string[];
  relationType: RelationType;
}

export type MutationOperation =
  | "rename"
  | "change-type"
  | "remove"
  | "make-non-null";

export interface ChangeMutation {
  targetNodeId: string;
  fieldName: string;
  operation: MutationOperation;
  newValue?: string;
}

export type ImpactSeverity = "BREAKING" | "HIGH_RISK" | "SAFE_ADAPT";

export interface ImpactedItem {
  nodeId: string;
  nodeLabel: string;
  layer: NodeLayer;
  depth: number;
  severity: ImpactSeverity;
  reason: string;
  suggestedFix: string;
}

export interface MigrationPlanStep {
  phase: string;
  title: string;
  sqlOrCode: string;
}

export interface BlastSimulationResult {
  mutation: ChangeMutation;
  riskScore: number;
  totalBrokenNodes: number;
  impacted: ImpactedItem[];
  migrationPlanSteps: MigrationPlanStep[];
}

export interface QuickScenario {
  label: string;
  description: string;
  mutation: ChangeMutation;
}

export interface ArchPreset {
  id: string;
  name: string;
  description: string;
  nodes: ArchNode[];
  edges: ArchEdge[];
  quickScenarios: QuickScenario[];
}
