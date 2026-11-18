"use client";

import React, { useEffect, useRef } from "react";
import type {
  ArchEdge,
  ArchNode,
  BlastSimulationResult,
  ImpactedItem,
  ImpactSeverity,
  NodeLayer,
  RelationType,
} from "@/lib/types";

export interface SynapseCanvasProps {
  nodes: ArchNode[];
  edges: ArchEdge[];
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  simulation: BlastSimulationResult | null;
}

interface NodePhysicsState {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetX: number;
  targetY: number;
  offsetX: number;
  offsetY: number;
  phase: number;
}

interface BezierCurve {
  sx: number;
  sy: number;
  cp1x: number;
  cp1y: number;
  cp2x: number;
  cp2y: number;
  tx: number;
  ty: number;
}

const LAYER_COLUMN: Record<NodeLayer, number> = {
  database: 0,
  repository: 1,
  worker: 2,
  api: 2,
  frontend: 3,
};

const COLUMN_TITLES = [
  "DB SCHEMA",
  "REPOSITORY",
  "API & WORKER",
  "FRONTEND UI",
] as const;

const LAYER_ACCENT: Record<NodeLayer, string> = {
  database: "#22d3ee",   // cyan-400
  repository: "#818cf8", // indigo-400
  worker: "#c084fc",     // purple-400
  api: "#6366f1",        // indigo-500
  frontend: "#34d399",   // emerald-400
};

const LAYER_SHORT: Record<NodeLayer, string> = {
  database: "DB",
  repository: "REPO",
  worker: "WRK",
  api: "API",
  frontend: "UI",
};

const EDGE_IDLE_COLOR: Record<RelationType, string> = {
  "sql-query": "#22d3ee",
  "dto-mapping": "#818cf8",
  "http-contract": "#34d399",
  "event-stream": "#c084fc",
};

const SEVERITY_COLOR: Record<ImpactSeverity, string> = {
  BREAKING: "#f43f5e",   // rose-500
  HIGH_RISK: "#fbbf24",  // amber-400
  SAFE_ADAPT: "#34d399", // emerald-400
};

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let clipped = text;
  while (clipped.length > 2 && ctx.measureText(`${clipped}...`).width > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return `${clipped}...`;
}

function evalCubic(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  t: number
): number {
  const u = 1 - t;
  return (
    u * u * u * p0 +
    3 * u * u * t * p1 +
    3 * u * t * t * p2 +
    t * t * t * p3
  );
}

function getEdgeBezier(
  src: NodePhysicsState,
  dst: NodePhysicsState,
  cardW: number,
  colW: number
): BezierCurve {
  const sameColumnOrTight = dst.x - src.x <= cardW * 0.45;
  if (sameColumnOrTight) {
    const sx = src.x + cardW / 2;
    const sy = src.y;
    const tx = dst.x + cardW / 2;
    const ty = dst.y;
    const bow = Math.max(28, Math.min(48, colW * 0.34));
    return {
      sx,
      sy,
      cp1x: sx + bow,
      cp1y: sy,
      cp2x: tx + bow,
      cp2y: ty,
      tx,
      ty,
    };
  }

  const sx = src.x + cardW / 2;
  const sy = src.y;
  const tx = dst.x - cardW / 2;
  const ty = dst.y;
  const dx = Math.max(24, tx - sx);

  return {
    sx,
    sy,
    cp1x: sx + dx * 0.48,
    cp1y: sy,
    cp2x: tx - dx * 0.48,
    cp2y: ty,
    tx,
    ty,
  };
}

function hexToRgba(hex: string, alpha: number): string {
  const cleaned = hex.replace("#", "");
  const r = parseInt(cleaned.slice(0, 2), 16);
  const g = parseInt(cleaned.slice(2, 4), 16);
  const b = parseInt(cleaned.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export default function SynapseCanvas({
  nodes,
  edges,
  selectedNodeId,
  onSelectNode,
  simulation,
}: SynapseCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const propsRef = useRef({
    nodes,
    edges,
    selectedNodeId,
    onSelectNode,
    simulation,
  });
  propsRef.current = {
    nodes,
    edges,
    selectedNodeId,
    onSelectNode,
    simulation,
  };

  const sizeRef = useRef({ width: 640, height: 520 });
  const physicsRef = useRef<Map<string, NodePhysicsState>>(new Map());
  const hoveredNodeIdRef = useRef<string | null>(null);
  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{
    nodeId: string;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
    moved: boolean;
  } | null>(null);

  const computeTargets = (
    archNodes: ArchNode[],
    width: number,
    height: number,
    resetOffsets: boolean
  ) => {
    const padX = Math.max(16, Math.min(30, width * 0.035));
    const usableW = Math.max(240, width - padX * 2);
    const colW = usableW / 4;
    const topPad = 94;
    const bottomPad = 42;
    const usableH = Math.max(180, height - topPad - bottomPad);

    const columns: ArchNode[][] = [[], [], [], []];
    for (const n of archNodes) {
      columns[LAYER_COLUMN[n.layer]].push(n);
    }

    // Keep API nodes above worker nodes inside Column 2
    columns[2].sort((a, b) => {
      if (a.layer === b.layer) return 0;
      return a.layer === "api" ? -1 : 1;
    });

    const hasBothApiAndWorker =
      columns[2].some((n) => n.layer === "api") &&
      columns[2].some((n) => n.layer === "worker");

    const nextMap = new Map<string, NodePhysicsState>();
    const existingMap = physicsRef.current;

    columns.forEach((colNodes, colIdx) => {
      const count = colNodes.length;
      colNodes.forEach((node, rowIdx) => {
        let baseX = padX + (colIdx + 0.5) * colW;
        if (colIdx === 2 && hasBothApiAndWorker) {
          baseX += node.layer === "api" ? colW * 0.13 : -colW * 0.13;
        }
        const baseY = topPad + ((rowIdx + 0.5) / Math.max(1, count)) * usableH;

        const prev = existingMap.get(node.id);
        const offsetX = resetOffsets ? 0 : prev?.offsetX ?? 0;
        const offsetY = resetOffsets ? 0 : prev?.offsetY ?? 0;

        nextMap.set(node.id, {
          id: node.id,
          x: prev ? prev.x : baseX - 18,
          y: prev ? prev.y : baseY,
          vx: prev ? prev.vx : 0,
          vy: prev ? prev.vy : 0,
          targetX: baseX,
          targetY: baseY,
          offsetX,
          offsetY,
          phase: prev ? prev.phase : (colIdx * 1.3 + rowIdx * 0.9) % (Math.PI * 2),
        });
      });
    });

    physicsRef.current = nextMap;
  };

  // Recompute anchors whenever graph topology changes
  const topologySignature = `${nodes.map((n) => `${n.id}:${n.layer}`).join("|")}::${edges
    .map((e) => e.id)
    .join("|")}`;

  useEffect(() => {
    const { width, height } = sizeRef.current;
    computeTargets(nodes, width, height, true);
    hoveredNodeIdRef.current = null;
    dragRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topologySignature]);

  // ResizeObserver + DPI scaling + 60fps render loop
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const updateCanvasSize = () => {
      const rect = container.getBoundingClientRect();
      const w = Math.max(300, Math.floor(rect.width));
      const h = Math.max(360, Math.floor(rect.height));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      sizeRef.current = { width: w, height: h };
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;

      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      }

      computeTargets(propsRef.current.nodes, w, h, false);
    };

    updateCanvasSize();

    const observer = new ResizeObserver(() => {
      updateCanvasSize();
    });
    observer.observe(container);

    let rafId = 0;
    let lastTime = performance.now();

    const renderFrame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now / 1000;

      const ctx = canvas.getContext("2d");
      if (!ctx) {
        rafId = requestAnimationFrame(renderFrame);
        return;
      }

      const { width, height } = sizeRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const {
        nodes: curNodes,
        edges: curEdges,
        selectedNodeId: curSelectedId,
        simulation: curSim,
      } = propsRef.current;

      const padX = Math.max(16, Math.min(30, width * 0.035));
      const usableW = Math.max(240, width - padX * 2);
      const colW = usableW / 4;
      const cardW = Math.max(96, Math.min(156, (width - 48) / 4.7));
      const cardH = height < 480 ? 40 : 46;

      // 1. Subtle lane dividers & column headers
      ctx.save();
      for (let c = 0; c < 4; c += 1) {
        const laneX = padX + c * colW;
        if (c > 0) {
          ctx.strokeStyle = "rgba(148, 163, 184, 0.07)";
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 6]);
          ctx.beginPath();
          ctx.moveTo(laneX, 82);
          ctx.lineTo(laneX, height - 30);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.fillStyle = "rgba(148, 163, 184, 0.55)";
        ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(COLUMN_TITLES[c], laneX + colW / 2, height - 18);
      }
      ctx.restore();

      // 2. Step spring physics for all nodes
      const physics = physicsRef.current;
      const hoveredId = hoveredNodeIdRef.current;
      const activeDrag = dragRef.current;

      for (const n of curNodes) {
        const p = physics.get(n.id);
        if (!p) continue;

        if (activeDrag && activeDrag.nodeId === n.id) {
          p.vx = 0;
          p.vy = 0;
          p.x = p.targetX + p.offsetX;
          p.y = p.targetY + p.offsetY;
        } else {
          const floatY =
            hoveredId === n.id ? -2.5 : Math.sin(tSec * 1.5 + p.phase) * 1.4;
          const goalX = p.targetX + p.offsetX;
          const goalY = p.targetY + p.offsetY + floatY;
          const stiffness = 120;
          const damping = 16;
          const ax = (goalX - p.x) * stiffness - p.vx * damping;
          const ay = (goalY - p.y) * stiffness - p.vy * damping;
          p.vx += ax * dt;
          p.vy += ay * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
      }

      // 3. Build lookup maps for simulation & hover highlighting
      const impactMap = new Map<string, ImpactedItem>();
      if (curSim) {
        for (const item of curSim.impacted) {
          impactMap.set(item.nodeId, item);
        }
      }
      const mutatedTargetId = curSim?.mutation.targetNodeId ?? null;

      const directNeighborIds = new Set<string>();
      const directEdgeIds = new Set<string>();
      if (hoveredId) {
        directNeighborIds.add(hoveredId);
        for (const e of curEdges) {
          if (e.source === hoveredId || e.target === hoveredId) {
            directEdgeIds.add(e.id);
            directNeighborIds.add(e.source);
            directNeighborIds.add(e.target);
          }
        }
      }

      // 4. Concentric shockwaves from mutated node when simulation is active
      if (curSim && mutatedTargetId) {
        const targetPos = physics.get(mutatedTargetId);
        if (targetPos) {
          const ringColor =
            curSim.totalBrokenNodes > 0
              ? "#f43f5e"
              : curSim.riskScore > 0
              ? "#fbbf24"
              : "#34d399";
          const maxRadius = Math.max(width, height) * 0.25;
          const minRadius = cardW * 0.3;

          ctx.save();
          for (let r = 0; r < 3; r += 1) {
            const progress = (tSec * 0.55 + r / 3) % 1;
            const radius = minRadius + progress * (maxRadius - minRadius);
            const alpha = Math.pow(1 - progress, 1.7) * 0.52;
            ctx.beginPath();
            ctx.arc(targetPos.x, targetPos.y, radius, 0, Math.PI * 2);
            ctx.strokeStyle = hexToRgba(ringColor, alpha);
            ctx.lineWidth = 2.2 - progress * 1.2;
            ctx.stroke();
          }
          ctx.restore();
        }
      }

      // 5. Render edges & flowing data particles
      const nodeMap = new Map<string, ArchNode>(curNodes.map((n) => [n.id, n]));

      curEdges.forEach((edge, edgeIdx) => {
        const srcPos = physics.get(edge.source);
        const dstPos = physics.get(edge.target);
        if (!srcPos || !dstPos) return;

        const curve = getEdgeBezier(srcPos, dstPos, cardW, colW);
        const isHoveredDirect = hoveredId ? directEdgeIds.has(edge.id) : false;

        let strokeColor = EDGE_IDLE_COLOR[edge.relationType];
        let strokeAlpha = hoveredId ? (isHoveredDirect ? 0.92 : 0.14) : 0.42;
        let lineWidth = isHoveredDirect ? 2.4 : 1.5;
        let particleCount = 2;
        let particleSpeed = 0.24;
        let particleRadius = 2.6;
        let glowBlur = isHoveredDirect ? 10 : 4;

        if (curSim) {
          const dstImpact = impactMap.get(edge.target);
          const srcIsRoot = edge.source === mutatedTargetId;
          const srcImpact = impactMap.get(edge.source);
          const onCascadeRoute = Boolean(dstImpact && (srcIsRoot || srcImpact));

          if (onCascadeRoute && dstImpact) {
            if (
              dstImpact.severity === "BREAKING" &&
              (srcIsRoot || srcImpact?.severity === "BREAKING")
            ) {
              strokeColor = SEVERITY_COLOR.BREAKING;
              strokeAlpha = 0.92;
              lineWidth = 2.6;
              particleCount = 3;
              particleSpeed = 0.52;
              particleRadius = 3.2;
              glowBlur = 14;
            } else if (
              dstImpact.severity === "HIGH_RISK" ||
              dstImpact.severity === "BREAKING"
            ) {
              strokeColor = SEVERITY_COLOR.HIGH_RISK;
              strokeAlpha = 0.85;
              lineWidth = 2.2;
              particleCount = 3;
              particleSpeed = 0.4;
              particleRadius = 2.9;
              glowBlur = 10;
            } else {
              strokeColor = SEVERITY_COLOR.SAFE_ADAPT;
              strokeAlpha = 0.7;
              lineWidth = 1.8;
              particleCount = 2;
              particleSpeed = 0.28;
              particleRadius = 2.5;
              glowBlur = 8;
            }
          } else {
            strokeAlpha = isHoveredDirect ? 0.65 : 0.14;
            lineWidth = isHoveredDirect ? 2 : 1.1;
            particleCount = 1;
            particleSpeed = 0.16;
            particleRadius = 2;
            glowBlur = 0;
          }
        }

        ctx.save();
        ctx.beginPath();
        ctx.moveTo(curve.sx, curve.sy);
        ctx.bezierCurveTo(
          curve.cp1x,
          curve.cp1y,
          curve.cp2x,
          curve.cp2y,
          curve.tx,
          curve.ty
        );
        ctx.strokeStyle = hexToRgba(strokeColor, strokeAlpha);
        ctx.lineWidth = lineWidth;
        if (glowBlur > 0) {
          ctx.shadowColor = hexToRgba(strokeColor, 0.75);
          ctx.shadowBlur = glowBlur;
        }
        ctx.stroke();

        // Flowing contract particles
        for (let p = 0; p < particleCount; p += 1) {
          const t =
            (tSec * particleSpeed + edgeIdx * 0.19 + p / particleCount) % 1;
          const px = evalCubic(
            curve.sx,
            curve.cp1x,
            curve.cp2x,
            curve.tx,
            t
          );
          const py = evalCubic(
            curve.sy,
            curve.cp1y,
            curve.cp2y,
            curve.ty,
            t
          );

          // Soft halo
          ctx.beginPath();
          ctx.arc(px, py, particleRadius * 2.1, 0, Math.PI * 2);
          ctx.fillStyle = hexToRgba(
            strokeColor,
            curSim && strokeAlpha < 0.2 ? 0.15 : 0.28
          );
          ctx.fill();

          // Bright core
          ctx.beginPath();
          ctx.arc(px, py, particleRadius, 0, Math.PI * 2);
          ctx.fillStyle =
            curSim && strokeAlpha < 0.2
              ? hexToRgba(strokeColor, 0.35)
              : "#f8fafc";
          ctx.fill();
        }
        ctx.restore();
      });

      // 6. Render architecture nodes
      for (const node of curNodes) {
        const pos = physics.get(node.id);
        if (!pos) continue;

        const left = pos.x - cardW / 2;
        const top = pos.y - cardH / 2;
        const isSelected = curSelectedId === node.id;
        const isHovered = hoveredId === node.id;
        const isNeighbor = hoveredId ? directNeighborIds.has(node.id) : true;
        const impact = impactMap.get(node.id);
        const isMutatedRoot = mutatedTargetId === node.id;

        const baseAccent = LAYER_ACCENT[node.layer];
        let borderColor = baseAccent;
        let cardBg = "rgba(15, 23, 42, 0.92)";
        let borderAlpha = isSelected || isHovered ? 1 : 0.55;
        let glowColor = baseAccent;
        let glowIntensity = isSelected ? 18 : isHovered ? 14 : 6;

        if (curSim) {
          if (isMutatedRoot) {
            borderColor =
              curSim.totalBrokenNodes > 0 ? "#f43f5e" : "#22d3ee";
            cardBg = "rgba(30, 12, 28, 0.95)";
            borderAlpha = 1;
            glowColor = borderColor;
            glowIntensity = 22;
          } else if (impact) {
            const sevColor = SEVERITY_COLOR[impact.severity];
            borderColor = sevColor;
            glowColor = sevColor;
            borderAlpha = impact.severity === "SAFE_ADAPT" ? 0.78 : 0.96;
            if (impact.severity === "BREAKING") {
              const pulse = 0.65 + 0.35 * Math.sin(tSec * 6.5);
              cardBg = "rgba(42, 11, 22, 0.94)";
              glowIntensity = 14 + pulse * 12;
            } else if (impact.severity === "HIGH_RISK") {
              cardBg = "rgba(38, 25, 9, 0.92)";
              glowIntensity = 14;
            } else {
              cardBg = "rgba(7, 32, 27, 0.90)";
              glowIntensity = 10;
            }
          } else {
            borderAlpha = isSelected || isHovered ? 0.75 : 0.25;
            cardBg = "rgba(15, 23, 42, 0.72)";
            glowIntensity = isSelected ? 10 : 0;
          }
        } else if (hoveredId && !isNeighbor) {
          borderAlpha = 0.22;
          cardBg = "rgba(15, 23, 42, 0.68)";
          glowIntensity = 0;
        }

        ctx.save();

        // Outer pulsing halo for BREAKING or mutated target
        if (
          curSim &&
          (isMutatedRoot || impact?.severity === "BREAKING")
        ) {
          const pulse = 0.5 + 0.5 * Math.sin(tSec * 6);
          drawRoundedRectPath(
            ctx,
            left - 4,
            top - 4,
            cardW + 8,
            cardH + 8,
            13
          );
          ctx.strokeStyle = hexToRgba(
            isMutatedRoot && curSim.totalBrokenNodes === 0
              ? "#22d3ee"
              : "#f43f5e",
            0.25 + pulse * 0.38
          );
          ctx.lineWidth = 2;
          ctx.stroke();
        }

        // Card shadow & fill
        drawRoundedRectPath(ctx, left, top, cardW, cardH, 10);
        if (glowIntensity > 0) {
          ctx.shadowColor = hexToRgba(glowColor, 0.55);
          ctx.shadowBlur = glowIntensity;
        }
        ctx.fillStyle = cardBg;
        ctx.fill();

        // Crisp card border
        ctx.shadowBlur = 0;
        ctx.strokeStyle = hexToRgba(borderColor, borderAlpha);
        ctx.lineWidth = isSelected || isMutatedRoot ? 2 : 1.25;
        ctx.stroke();

        // Selected crisp white inner ring
        if (isSelected) {
          drawRoundedRectPath(
            ctx,
            left + 2,
            top + 2,
            cardW - 4,
            cardH - 4,
            8
          );
          ctx.strokeStyle = "rgba(248, 250, 252, 0.4)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Left layer accent stripe
        drawRoundedRectPath(ctx, left + 4, top + 7, 3, cardH - 14, 2);
        ctx.fillStyle = borderColor;
        ctx.fill();

        // Layer badge pill
        const badgeText = isMutatedRoot
          ? "TARGET"
          : impact
          ? impact.severity === "BREAKING"
            ? `BRK · D${impact.depth}`
            : impact.severity === "HIGH_RISK"
            ? `RISK · D${impact.depth}`
            : `SAFE · D${impact.depth}`
          : LAYER_SHORT[node.layer];

        ctx.font = "700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        const badgeW = Math.min(cardW - 20, ctx.measureText(badgeText).width + 10);
        const badgeX = left + 12;
        const badgeY = top + 6;
        drawRoundedRectPath(ctx, badgeX, badgeY, badgeW, 13, 4);
        ctx.fillStyle = hexToRgba(borderColor, 0.18);
        ctx.fill();

        ctx.fillStyle = borderColor;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(badgeText, badgeX + 5, badgeY + 6.8);

        // Field count on top right
        ctx.font = "500 8.5px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = "rgba(148, 163, 184, 0.78)";
        ctx.textAlign = "right";
        ctx.fillText(`${node.fields.length}f`, left + cardW - 8, badgeY + 6.8);

        // Node label
        ctx.font = "600 11px ui-sans-serif, system-ui, -apple-system, sans-serif";
        ctx.fillStyle =
          hoveredId && !isNeighbor && !curSim
            ? "rgba(226, 232, 240, 0.55)"
            : "#f8fafc";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const displayLabel = fitText(ctx, node.label, cardW - 20);
        ctx.fillText(displayLabel, left + 12, top + cardH - 13);

        ctx.restore();
      }

      // 7. Hover tooltip overlay
      if (hoveredId && !activeDrag) {
        const hNode = nodeMap.get(hoveredId);
        const hPos = physics.get(hoveredId);
        if (hNode && hPos) {
          const hImpact = impactMap.get(hoveredId);
          const isRoot = mutatedTargetId === hoveredId;

          const title = hNode.label;
          const subtitle = `${hNode.layer.toUpperCase()} · ${hNode.fields.length} fields`;
          const hint = hNode.fileHint || `${hNode.layer}/${hNode.label}`;
          const statusLine = isRoot
            ? `Mutated Target: ${curSim?.mutation.fieldName} (${curSim?.mutation.operation})`
            : hImpact
            ? `${hImpact.severity} (Depth ${hImpact.depth})`
            : "Click to inspect fields & simulate";

          ctx.save();
          ctx.font = "600 11.5px ui-sans-serif, system-ui, sans-serif";
          const w1 = ctx.measureText(title).width;
          ctx.font = "500 10px ui-monospace, SFMono-Regular, Menlo, monospace";
          const w2 = ctx.measureText(subtitle).width;
          const w3 = ctx.measureText(hint).width;
          const w4 = ctx.measureText(statusLine).width;

          const tipW = Math.min(width - 24, Math.max(190, Math.min(310, Math.max(w1, w2, w3, w4) + 24)));
          const tipH = 74;

          let tipX = hPos.x - tipW / 2;
          let tipY = hPos.y - cardH / 2 - tipH - 12;
          if (tipY < 84) {
            tipY = hPos.y + cardH / 2 + 12;
          }
          tipX = Math.max(12, Math.min(width - tipW - 12, tipX));
          tipY = Math.max(84, Math.min(height - tipH - 12, tipY));

          drawRoundedRectPath(ctx, tipX, tipY, tipW, tipH, 10);
          ctx.fillStyle = "rgba(2, 6, 23, 0.95)";
          ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
          ctx.shadowBlur = 16;
          ctx.fill();
          ctx.shadowBlur = 0;

          const tipBorder = hImpact
            ? SEVERITY_COLOR[hImpact.severity]
            : isRoot
            ? "#f43f5e"
            : LAYER_ACCENT[hNode.layer];
          ctx.strokeStyle = hexToRgba(tipBorder, 0.75);
          ctx.lineWidth = 1.2;
          ctx.stroke();

          ctx.textAlign = "left";
          ctx.textBaseline = "top";
          ctx.font = "600 11.5px ui-sans-serif, system-ui, sans-serif";
          ctx.fillStyle = "#f8fafc";
          ctx.fillText(fitText(ctx, title, tipW - 20), tipX + 10, tipY + 9);

          ctx.font = "600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = tipBorder;
          ctx.fillText(fitText(ctx, subtitle, tipW - 20), tipX + 10, tipY + 25);

          ctx.font = "400 9.5px ui-monospace, SFMono-Regular, Menlo, monospace";
          ctx.fillStyle = "rgba(148, 163, 184, 0.9)";
          ctx.fillText(fitText(ctx, hint, tipW - 20), tipX + 10, tipY + 40);

          ctx.font = "500 9.5px ui-sans-serif, system-ui, sans-serif";
          ctx.fillStyle = hImpact || isRoot ? tipBorder : "#94a3b8";
          ctx.fillText(fitText(ctx, statusLine, tipW - 20), tipX + 10, tipY + 55);

          ctx.restore();
        }
      }

      rafId = requestAnimationFrame(renderFrame);
    };

    rafId = requestAnimationFrame(renderFrame);

    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, []);

  const hitTestNode = (x: number, y: number): string | null => {
    const { width, height } = sizeRef.current;
    const cardW = Math.max(96, Math.min(156, (width - 48) / 4.7));
    const cardH = height < 480 ? 40 : 46;
    const curNodes = propsRef.current.nodes;
    const physics = physicsRef.current;

    for (let i = curNodes.length - 1; i >= 0; i -= 1) {
      const node = curNodes[i];
      const pos = physics.get(node.id);
      if (!pos) continue;
      if (
        x >= pos.x - cardW / 2 &&
        x <= pos.x + cardW / 2 &&
        y >= pos.y - cardH / 2 &&
        y <= pos.y + cardH / 2
      ) {
        return node.id;
      }
    }
    return null;
  };

  const getLocalCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocalCoords(e);
    pointerPosRef.current = { x, y };

    const drag = dragRef.current;
    if (drag) {
      const dx = x - drag.startX;
      const dy = y - drag.startY;
      if (Math.hypot(dx, dy) > 4) {
        drag.moved = true;
      }
      const nodeState = physicsRef.current.get(drag.nodeId);
      if (nodeState) {
        nodeState.offsetX = drag.startOffsetX + dx;
        nodeState.offsetY = drag.startOffsetY + dy;
      }
      e.currentTarget.style.cursor = "grabbing";
      return;
    }

    const hitId = hitTestNode(x, y);
    hoveredNodeIdRef.current = hitId;
    e.currentTarget.style.cursor = hitId ? "pointer" : "default";
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocalCoords(e);
    const hitId = hitTestNode(x, y);
    if (!hitId) return;

    const nodeState = physicsRef.current.get(hitId);
    if (!nodeState) return;

    dragRef.current = {
      nodeId: hitId,
      startX: x,
      startY: y,
      startOffsetX: nodeState.offsetX,
      startOffsetY: nodeState.offsetY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      if (!drag.moved) {
        propsRef.current.onSelectNode(drag.nodeId);
      }
      dragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    }
    const { x, y } = getLocalCoords(e);
    const hitId = hitTestNode(x, y);
    hoveredNodeIdRef.current = hitId;
    e.currentTarget.style.cursor = hitId ? "pointer" : "default";
  };

  const handlePointerLeave = () => {
    hoveredNodeIdRef.current = null;
    pointerPosRef.current = null;
    dragRef.current = null;
  };

  return (
    <div
      ref={containerRef}
      className="relative h-full w-full overflow-hidden rounded-xl"
    >
      <canvas
        ref={canvasRef}
        onPointerMove={handlePointerMove}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerLeave}
        onPointerCancel={handlePointerLeave}
        aria-label="Synapse Live Architecture Digital Twin Canvas"
        className="block h-full w-full touch-none select-none"
      />
    </div>
  );
}
