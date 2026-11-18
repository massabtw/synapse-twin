import type {
  ArchEdge,
  ArchField,
  ArchNode,
  BlastSimulationResult,
  ChangeMutation,
  ImpactedItem,
  ImpactSeverity,
  MigrationPlanStep,
  NodeLayer,
  RelationType,
} from "./types";

const LAYER_RANK: Record<NodeLayer, number> = {
  database: 0,
  repository: 1,
  worker: 2,
  api: 3,
  frontend: 4,
};

const SEVERITY_RANK: Record<ImpactSeverity, number> = {
  SAFE_ADAPT: 1,
  HIGH_RISK: 2,
  BREAKING: 3,
};

const NON_FIELD_KEYWORDS = new Set([
  "return",
  "const",
  "let",
  "var",
  "function",
  "async",
  "await",
  "export",
  "import",
  "from",
  "class",
  "interface",
  "type",
  "public",
  "private",
  "protected",
  "internal",
  "static",
  "readonly",
  "override",
  "virtual",
  "sealed",
  "new",
  "if",
  "else",
  "for",
  "while",
  "switch",
  "case",
  "default",
  "true",
  "false",
  "null",
  "undefined",
  "void",
  "this",
  "super",
  "try",
  "catch",
  "throw",
  "get",
  "set",
  "select",
  "where",
  "join",
  "on",
  "as",
  "and",
  "or",
  "not",
  "into",
  "values",
  "update",
  "delete",
  "create",
  "table",
  "constraint",
  "primary",
  "foreign",
  "key",
  "references",
  "unique",
  "check",
  "index",
]);

type TypeCategory =
  | "integer"
  | "decimal"
  | "string"
  | "uuid"
  | "boolean"
  | "datetime"
  | "json"
  | "unknown";

function normalizeIdentifier(name: string): string {
  return name.trim().replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
}

function toPascalCase(name: string): string {
  return name
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
}

function singularize(word: string): string {
  const clean = word.trim().toLowerCase();
  if (clean.endsWith("ies") && clean.length > 4) {
    return `${clean.slice(0, -3)}y`;
  }
  if (clean.endsWith("ses") && clean.length > 4) {
    return clean.slice(0, -2);
  }
  if (clean.endsWith("s") && !clean.endsWith("ss") && clean.length > 2) {
    return clean.slice(0, -1);
  }
  return clean;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function makeUniqueId(prefix: string, rawName: string, usedIds: Set<string>): string {
  const baseSlug = rawName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const candidateBase = baseSlug ? `${prefix}-${baseSlug}` : prefix;
  let candidate = candidateBase;
  let counter = 2;
  while (usedIds.has(candidate)) {
    candidate = `${candidateBase}-${counter}`;
    counter += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n\r]*/g, " ");
}

function stripCodeComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n\r]*/g, " ");
}

function extractBalancedGroup(
  text: string,
  openIndex: number,
  openChar: string,
  closeChar: string
): { content: string; endIndex: number } | null {
  if (text[openIndex] !== openChar) return null;
  let depth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktick = false;

  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];
    const prev = i > 0 ? text[i - 1] : "";

    if (ch === "'" && !inDoubleQuote && !inBacktick && prev !== "\\") {
      inSingleQuote = !inSingleQuote;
      continue;
    }
    if (ch === '"' && !inSingleQuote && !inBacktick && prev !== "\\") {
      inDoubleQuote = !inDoubleQuote;
      continue;
    }
    if (ch === "`" && !inSingleQuote && !inDoubleQuote && prev !== "\\") {
      inBacktick = !inBacktick;
      continue;
    }

    if (inSingleQuote || inDoubleQuote || inBacktick) continue;

    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) {
        return {
          content: text.slice(openIndex + 1, i),
          endIndex: i,
        };
      }
    }
  }
  return null;
}

function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let angleDepth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const prev = i > 0 ? body[i - 1] : "";

    if (ch === "'" && !inDoubleQuote && prev !== "\\") {
      inSingleQuote = !inSingleQuote;
      current += ch;
      continue;
    }
    if (ch === '"' && !inSingleQuote && prev !== "\\") {
      inDoubleQuote = !inDoubleQuote;
      current += ch;
      continue;
    }
    if (!inSingleQuote && !inDoubleQuote) {
      if (ch === "(") parenDepth += 1;
      else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
      else if (ch === "<") angleDepth += 1;
      else if (ch === ">" && angleDepth > 0) angleDepth -= 1;
      else if (ch === "," && parenDepth === 0 && angleDepth === 0) {
        if (current.trim()) parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }

  if (current.trim()) parts.push(current.trim());
  return parts;
}

function cleanSqlIdentifier(raw: string): string {
  const parts = raw
    .trim()
    .split(".")
    .map((p) => p.replace(/^[\["`]+|[\]"`]+$/g, "").trim())
    .filter(Boolean);
  return parts[parts.length - 1] || raw.trim();
}

function parseSqlTables(sqlText: string, usedIds: Set<string>): ArchNode[] {
  if (!sqlText.trim()) return [];
  const cleanSql = stripSqlComments(sqlText);
  const nodes: ArchNode[] = [];
  const createRegex =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s*\(/gi;

  let match: RegExpExecArray | null;
  while ((match = createRegex.exec(cleanSql)) !== null) {
    const tableName = cleanSqlIdentifier(match[1]);
    const openParenIdx = createRegex.lastIndex - 1;
    const group = extractBalancedGroup(cleanSql, openParenIdx, "(", ")");
    if (!group) continue;

    const columnEntries = splitTopLevelCommas(group.content);
    const fields: ArchField[] = [];
    const seenCols = new Set<string>();

    for (const entry of columnEntries) {
      const trimmed = entry.trim();
      if (!trimmed) continue;
      if (
        /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|CONSTRAINT|UNIQUE|CHECK|INDEX|KEY|EXCLUDE)\b/i.test(
          trimmed
        )
      ) {
        continue;
      }

      const colMatch =
        /^[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s+([\s\S]+)$/.exec(trimmed);
      if (!colMatch) continue;

      const colName = colMatch[1];
      const remainder = colMatch[2].trim();
      const norm = normalizeIdentifier(colName);
      if (seenCols.has(norm)) continue;
      seenCols.add(norm);

      const typeMatch =
        /^([A-Za-z][A-Za-z0-9_]*(?:\s+precision|\s+varying)?(?:\s*\([^)]*\))?(?:\[\])?)/i.exec(
          remainder
        );
      let sqlType = typeMatch ? typeMatch[1].replace(/\s+/g, " ").trim() : "text";
      if (/^(?:not|null|primary|default|references|unique|check)$/i.test(sqlType)) {
        sqlType = "text";
      }

      const isNotNull =
        /\bNOT\s+NULL\b/i.test(remainder) || /\bPRIMARY\s+KEY\b/i.test(remainder);

      fields.push({
        name: colName,
        type: sqlType.toLowerCase(),
        nullable: !isNotNull,
      });
    }

    nodes.push({
      id: makeUniqueId("db", tableName, usedIds),
      label: tableName,
      layer: "database",
      fileHint: `db/migrations/${tableName}.sql`,
      fields,
    });

    createRegex.lastIndex = group.endIndex + 1;
  }

  return nodes;
}

function addOrUpgradeField(
  fieldMap: Map<string, ArchField>,
  candidate: ArchField
): void {
  const norm = normalizeIdentifier(candidate.name);
  if (!norm || NON_FIELD_KEYWORDS.has(norm)) return;

  const existing = fieldMap.get(norm);
  if (!existing) {
    fieldMap.set(norm, candidate);
    return;
  }

  const nextType =
    existing.type === "unknown" && candidate.type !== "unknown"
      ? candidate.type
      : existing.type;
  const nextNullable =
    existing.nullable === undefined ? candidate.nullable : existing.nullable;

  fieldMap.set(norm, {
    name: existing.name,
    type: nextType,
    nullable: nextNullable,
  });
}

function extractCSharpAndTsFields(
  blockText: string,
  knownSqlColumns: Map<string, ArchField>
): ArchField[] {
  const fieldMap = new Map<string, ArchField>();

  // 1. C# properties: public Type PropName { get; set; }
  const csPropRegex =
    /(?:public|internal|protected|private)\s+(?:required\s+|virtual\s+|override\s+|readonly\s+)?([A-Za-z_][A-Za-z0-9_<>\[\].,\s]*\??)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*get\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = csPropRegex.exec(blockText)) !== null) {
    const rawType = m[1].trim();
    const propName = m[2].trim();
    if (/^(?:class|record|interface|struct|void|Task)$/i.test(rawType)) continue;
    const nullable = rawType.endsWith("?") || /\bNullable</i.test(rawType);
    addOrUpgradeField(fieldMap, {
      name: propName,
      type: rawType.replace(/\?$/, "").trim(),
      nullable,
    });
  }

  // 2. C# positional record parameters: record Foo(Guid Id, string? Email)
  const csRecordRegex = /\brecord\s+[A-Za-z_][A-Za-z0-9_]*\s*\(([^)]+)\)/g;
  while ((m = csRecordRegex.exec(blockText)) !== null) {
    const params = splitTopLevelCommas(m[1]);
    for (const p of params) {
      const pMatch = /^\s*(?:\[[^\]]+\]\s*)*([A-Za-z_][A-Za-z0-9_<>\[\]?]*)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(p);
      if (!pMatch) continue;
      const rawType = pMatch[1].trim();
      const propName = pMatch[2].trim();
      addOrUpgradeField(fieldMap, {
        name: propName,
        type: rawType.replace(/\?$/, ""),
        nullable: rawType.endsWith("?"),
      });
    }
  }

  // 3. TypeScript interface / type / class fields: fieldName?: type;
  const lines = blockText.split(/\r?\n/);
  for (const line of lines) {
    const tsFieldMatch =
      /^\s*(?:readonly\s+|public\s+|private\s+|protected\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*(\?)?\s*:\s*([^;,{}=]+?)\s*[;,]?\s*$/.exec(
        line
      );
    if (!tsFieldMatch) continue;
    const propName = tsFieldMatch[1].trim();
    const optional = Boolean(tsFieldMatch[2]);
    const propType = tsFieldMatch[3].trim();
    if (
      NON_FIELD_KEYWORDS.has(propName.toLowerCase()) ||
      propType.includes("=>") ||
      /^\s*['"]/.test(line)
    ) {
      continue;
    }
    const nullable = optional || /\|\s*(?:null|undefined)\b/.test(propType);
    addOrUpgradeField(fieldMap, {
      name: propName,
      type: propType.replace(/\|\s*(?:null|undefined)/g, "").trim() || "unknown",
      nullable,
    });
  }

  // 4. Embedded SQL SELECT columns
  const selectRegex = /\bSELECT\s+([\s\S]+?)\s+FROM\s+/gi;
  while ((m = selectRegex.exec(blockText)) !== null) {
    const colsRaw = m[1].trim();
    if (colsRaw === "*") continue;
    const parts = splitTopLevelCommas(colsRaw);
    for (const part of parts) {
      const aliasMatch = /\bAS\s+["`\[]?([A-Za-z_][A-Za-z0-9_]*)["`\]]?\s*$/i.exec(
        part
      );
      const colExpr = aliasMatch ? aliasMatch[1] : part.trim();
      if (/^[A-Za-z_][A-Za-z0-9_.]*$/.test(colExpr)) {
        const cleanCol = cleanSqlIdentifier(colExpr);
        const sqlCol = knownSqlColumns.get(normalizeIdentifier(cleanCol));
        addOrUpgradeField(fieldMap, {
          name: cleanCol,
          type: sqlCol?.type ?? "unknown",
          nullable: sqlCol?.nullable,
        });
      }
    }
  }

  // 5. Destructured or property access identifiers matching SQL columns
  for (const [normCol, sqlField] of knownSqlColumns.entries()) {
    const exactWordRegex = new RegExp(`\\b${escapeRegExp(sqlField.name)}\\b`);
    if (exactWordRegex.test(blockText)) {
      addOrUpgradeField(fieldMap, {
        name: sqlField.name,
        type: sqlField.type,
        nullable: sqlField.nullable,
      });
      continue;
    }
    const identifierTokens = blockText.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
    for (const token of identifierTokens) {
      if (normalizeIdentifier(token) === normCol) {
        addOrUpgradeField(fieldMap, {
          name: token,
          type: sqlField.type,
          nullable: sqlField.nullable,
        });
        break;
      }
    }
  }

  return Array.from(fieldMap.values());
}

function extractRoutePaths(text: string): string[] {
  const routes = new Set<string>();
  const apiUrlRegex = /['"`](\/api\/[A-Za-z0-9_\-/{}:.$]+)['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = apiUrlRegex.exec(text)) !== null) {
    routes.add(m[1].toLowerCase());
  }

  const attrRouteRegex =
    /\[(?:Route|HttpGet|HttpPost|HttpPut|HttpPatch|HttpDelete)\s*\(\s*["']([^"']+)["']\s*\)\]/gi;
  while ((m = attrRouteRegex.exec(text)) !== null) {
    const raw = m[1].trim().toLowerCase();
    routes.add(raw.startsWith("/") ? raw : `/${raw}`);
  }

  const bareApiRegex = /(\/api\/[A-Za-z0-9_\-/{}:]+)/gi;
  while ((m = bareApiRegex.exec(text)) !== null) {
    routes.add(m[1].toLowerCase());
  }

  return Array.from(routes);
}

function normalizeRouteStem(route: string): string {
  return route
    .toLowerCase()
    .replace(/\$\{[^}]+\}/g, ":param")
    .replace(/\{[^}]+\}/g, ":param")
    .replace(/\/:[a-z0-9_]+/gi, "/:param")
    .replace(/\/+$/, "");
}

interface ParsedBlockMeta {
  node: ArchNode;
  rawText: string;
  routes: string[];
  mentionedSqlTables: Set<string>;
}

function parseBackendBlocks(
  backendCode: string,
  sqlNodes: ArchNode[],
  usedIds: Set<string>
): ParsedBlockMeta[] {
  if (!backendCode.trim()) return [];

  const knownSqlColumns = new Map<string, ArchField>();
  for (const dbNode of sqlNodes) {
    for (const field of dbNode.fields) {
      const norm = normalizeIdentifier(field.name);
      if (!knownSqlColumns.has(norm)) {
        knownSqlColumns.set(norm, field);
      }
    }
  }

  const rawBlocks: Array<{
    name: string;
    text: string;
    isDtoOnly: boolean;
    explicitLayer?: NodeLayer;
  }> = [];

  // Capture top-level class / record / interface / struct declarations
  const declRegex =
    /(?:^|\n)[ \t]*(?:\[(?:[^\[\]]|"[^"]*"|'[^']*')*\]\s*)*(?:export\s+(?:default\s+)?)?(?:public\s+|internal\s+|private\s+)?(?:sealed\s+|abstract\s+|partial\s+)?(class|record|interface|struct)\s+([A-Za-z_][A-Za-z0-9_]*)/g;

  const coveredRanges: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = declRegex.exec(backendCode)) !== null) {
    const kind = m[1].toLowerCase();
    const name = m[2];
    const declStart = m.index;
    const afterHeader = declRegex.lastIndex;

    const restSlice = backendCode.slice(afterHeader);
    const braceOffset = restSlice.search(/[{;]/);
    if (braceOffset === -1) continue;

    const delimIndex = afterHeader + braceOffset;
    let blockEnd = delimIndex + 1;
    if (backendCode[delimIndex] === "{") {
      const group = extractBalancedGroup(backendCode, delimIndex, "{", "}");
      if (group) {
        blockEnd = group.endIndex + 1;
      }
    }

    const text = backendCode.slice(declStart, blockEnd).trim();
    coveredRanges.push({ start: declStart, end: blockEnd });
    const isDtoOnly =
      (kind === "record" || kind === "interface" || kind === "struct") &&
      /(?:Dto|Payload|Request|Response|Model|Row|Event|Contract)$/i.test(name);
    rawBlocks.push({ name, text, isDtoOnly });
    declRegex.lastIndex = blockEnd;
  }

  // Capture standalone Express / Fastify / Next.js route handlers not covered by a class
  const isCovered = (idx: number): boolean =>
    coveredRanges.some((r) => idx >= r.start && idx <= r.end);

  const routeFnRegex =
    /(?:app|router)\.(?:get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/gi;
  while ((m = routeFnRegex.exec(backendCode)) !== null) {
    if (isCovered(m.index)) continue;
    const routePath = m[1];
    const openParen = backendCode.indexOf("(", m.index);
    const callGroup =
      openParen >= 0 ? extractBalancedGroup(backendCode, openParen, "(", ")") : null;
    const blockEnd = callGroup ? callGroup.endIndex + 1 : m.index + m[0].length;
    const text = backendCode.slice(m.index, blockEnd).trim();
    coveredRanges.push({ start: m.index, end: blockEnd });
    rawBlocks.push({
      name: routePath,
      text,
      isDtoOnly: false,
      explicitLayer: "api",
    });
  }

  const nextHandlerRegex =
    /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/g;
  while ((m = nextHandlerRegex.exec(backendCode)) !== null) {
    if (isCovered(m.index)) continue;
    const braceIdx = backendCode.indexOf("{", nextHandlerRegex.lastIndex);
    const group =
      braceIdx >= 0 ? extractBalancedGroup(backendCode, braceIdx, "{", "}") : null;
    const blockEnd = group ? group.endIndex + 1 : backendCode.length;
    const text = backendCode.slice(m.index, blockEnd).trim();
    coveredRanges.push({ start: m.index, end: blockEnd });
    const routes = extractRoutePaths(text);
    rawBlocks.push({
      name: routes[0] || `RouteHandler.${m[1]}`,
      text,
      isDtoOnly: false,
      explicitLayer: "api",
    });
  }

  // Fallback: raw snippet without formal class/route blocks
  if (rawBlocks.length === 0) {
    const routes = extractRoutePaths(backendCode);
    rawBlocks.push({
      name: routes[0] || "BackendService",
      text: backendCode.trim(),
      isDtoOnly: false,
    });
  }

  // Merge standalone DTO definitions into referencing service/controller blocks when present
  const nonDtoBlocks = rawBlocks.filter((b) => !b.isDtoOnly);
  const dtoBlocks = rawBlocks.filter((b) => b.isDtoOnly);
  const activeBlocks = nonDtoBlocks.length > 0 ? [...nonDtoBlocks] : [...rawBlocks];

  if (nonDtoBlocks.length > 0) {
    for (const dto of dtoBlocks) {
      const refRegex = new RegExp(`\\b${escapeRegExp(dto.name)}\\b`);
      const consumers = activeBlocks.filter((b) => refRegex.test(b.text));
      if (consumers.length > 0) {
        for (const consumer of consumers) {
          consumer.text = `${consumer.text}\n${dto.text}`;
        }
      } else {
        activeBlocks.push(dto);
      }
    }
  }

  return activeBlocks.map((block) => {
    const controllerStem = block.name
      .replace(/Controller$/i, "")
      .toLowerCase();
    const resolvedBlockText = block.text.replace(
      /\[controller\]/gi,
      controllerStem || "resource"
    );
    const routes = extractRoutePaths(resolvedBlockText);
    const isCSharp =
      /\b(?:namespace|Guid|decimal|IActionResult|ActionResult|Task<|BackgroundService|DbConnection)\b/.test(
        block.text
      ) || /\{\s*get\s*;/.test(block.text);

    let layer: NodeLayer = block.explicitLayer ?? "repository";
    if (!block.explicitLayer) {
      if (
        /\b(?:BackgroundService|IHostedService|Worker|Consumer|Kafka|RabbitMQ|EventHandler|ExecuteAsync|Queue|Subscribe)\b/i.test(
          `${block.name} ${block.text}`
        )
      ) {
        layer = "worker";
      } else if (
        routes.length > 0 ||
        /\b(?:Controller|ControllerBase|ApiController|HttpGet|HttpPost|HttpPut|HttpDelete|HttpPatch|IActionResult|ActionResult|NextResponse|Response\.json|res\.json|Gateway)\b/i.test(
          `${block.name} ${block.text}`
        )
      ) {
        layer = "api";
      } else {
        layer = "repository";
      }
    }

    const ext = isCSharp ? ".cs" : ".ts";
    const label = block.name.startsWith("/")
      ? block.name
      : block.name.includes(".")
      ? block.name
      : `${block.name}${ext}`;

    const fileHint = block.name.startsWith("/")
      ? `src/api${block.name}/route${ext}`
      : layer === "worker"
      ? `src/workers/${label}`
      : layer === "api"
      ? `src/api/${label}`
      : `src/repositories/${label}`;

    const fields = extractCSharpAndTsFields(block.text, knownSqlColumns);
    const mentionedSqlTables = new Set<string>();
    for (const dbNode of sqlNodes) {
      const tableRegex = new RegExp(`\\b${escapeRegExp(dbNode.label)}\\b`, "i");
      if (tableRegex.test(block.text)) {
        mentionedSqlTables.add(dbNode.id);
      }
    }

    return {
      node: {
        id: makeUniqueId(layer, block.name, usedIds),
        label,
        layer,
        fileHint,
        fields,
      },
      rawText: block.text,
      routes,
      mentionedSqlTables,
    };
  });
}

function parseFrontendBlocks(
  frontendCode: string,
  upstreamFields: Map<string, ArchField>,
  usedIds: Set<string>
): ParsedBlockMeta[] {
  if (!frontendCode.trim()) return [];

  const blocks: Array<{ name: string; text: string; isInterface: boolean }> = [];
  const cleanCode = stripCodeComments(frontendCode);

  // Extract React components
  const compRegex =
    /(?:^|\n)[ \t]*(?:export\s+(?:default\s+)?)?(?:function\s+([A-Z][A-Za-z0-9_]*)\s*\(|const\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:\([^)]*\)|[A-Za-z_][A-Za-z0-9_]*)\s*=>)/g;
  let m: RegExpExecArray | null;
  while ((m = compRegex.exec(cleanCode)) !== null) {
    const name = m[1] || m[2];
    const startIdx = m.index;
    let cursor = compRegex.lastIndex;
    let endIdx = cleanCode.length;

    if (m[1]) {
      // function Component(...) { ... }
      const openParen = cleanCode.indexOf("(", startIdx);
      const paramGroup =
        openParen !== -1
          ? extractBalancedGroup(cleanCode, openParen, "(", ")")
          : null;
      const searchFrom = paramGroup ? paramGroup.endIndex + 1 : cursor;
      const bodyBrace = cleanCode.indexOf("{", searchFrom);
      if (bodyBrace !== -1) {
        const group = extractBalancedGroup(cleanCode, bodyBrace, "{", "}");
        if (group) endIdx = group.endIndex + 1;
      }
    } else {
      // const Component = (...) => { ... } or (...) => ( ... )
      while (cursor < cleanCode.length && /\s/.test(cleanCode[cursor])) {
        cursor += 1;
      }
      if (cleanCode[cursor] === "{") {
        const group = extractBalancedGroup(cleanCode, cursor, "{", "}");
        if (group) endIdx = group.endIndex + 1;
      } else if (cleanCode[cursor] === "(") {
        const group = extractBalancedGroup(cleanCode, cursor, "(", ")");
        if (group) endIdx = group.endIndex + 1;
      }
    }

    blocks.push({
      name,
      text: cleanCode.slice(startIdx, endIdx).trim(),
      isInterface: false,
    });
    if (endIdx < cleanCode.length) compRegex.lastIndex = endIdx;
  }

  // Extract TS interfaces & type aliases
  const ifaceRegex =
    /(?:^|\n)[ \t]*(?:export\s+)?(?:interface|type)\s+([A-Z][A-Za-z0-9_]*)\s*(?:=\s*)?\{/g;
  while ((m = ifaceRegex.exec(cleanCode)) !== null) {
    const name = m[1];
    const openBrace = ifaceRegex.lastIndex - 1;
    const group = extractBalancedGroup(cleanCode, openBrace, "{", "}");
    if (!group) continue;
    blocks.push({
      name,
      text: cleanCode.slice(m.index, group.endIndex + 1).trim(),
      isInterface: true,
    });
    ifaceRegex.lastIndex = group.endIndex + 1;
  }

  const components = blocks.filter((b) => !b.isInterface);
  const interfaces = blocks.filter((b) => b.isInterface);
  const activeBlocks = components.length > 0 ? [...components] : [...interfaces];

  if (components.length > 0) {
    for (const iface of interfaces) {
      const refRegex = new RegExp(`\\b${escapeRegExp(iface.name)}\\b`);
      const consumers = activeBlocks.filter(
        (c) =>
          refRegex.test(c.text) ||
          iface.name.toLowerCase().startsWith(c.name.toLowerCase())
      );
      if (consumers.length > 0) {
        for (const c of consumers) {
          c.text = `${iface.text}\n${c.text}`;
        }
      } else {
        activeBlocks.push(iface);
      }
    }
  }

  if (activeBlocks.length === 0) {
    activeBlocks.push({
      name: "FrontendView",
      text: cleanCode.trim(),
      isInterface: false,
    });
  }

  return activeBlocks.map((block) => {
    const fields = extractCSharpAndTsFields(block.text, upstreamFields);
    const label = block.name.endsWith(".tsx") || block.name.endsWith(".ts")
      ? block.name
      : `${block.name}.tsx`;

    return {
      node: {
        id: makeUniqueId("fe", block.name, usedIds),
        label,
        layer: "frontend",
        fileHint: `apps/web/components/${label}`,
        fields,
      },
      rawText: block.text,
      routes: extractRoutePaths(block.text),
      mentionedSqlTables: new Set<string>(),
    };
  });
}

function resolveRelationType(
  source: ArchNode,
  target: ArchNode,
  textHint: string
): RelationType {
  if (source.layer === "database") {
    if (
      target.layer === "worker" &&
      /\b(?:kafka|cdc|debezium|stream|event|queue|pubsub)\b/i.test(textHint)
    ) {
      return "event-stream";
    }
    return "sql-query";
  }
  if (source.layer === "worker" || target.layer === "worker") {
    return "event-stream";
  }
  if (target.layer === "frontend") {
    return "http-contract";
  }
  return "dto-mapping";
}

export function parseCustomArtifactsToGraph(
  sqlText: string,
  backendCode: string,
  frontendCode: string
): { nodes: ArchNode[]; edges: ArchEdge[] } {
  const usedIds = new Set<string>();
  const sqlNodes = parseSqlTables(sqlText, usedIds);
  const backendMetas = parseBackendBlocks(backendCode, sqlNodes, usedIds);

  const upstreamFields = new Map<string, ArchField>();
  for (const node of [...sqlNodes, ...backendMetas.map((b) => b.node)]) {
    for (const f of node.fields) {
      const norm = normalizeIdentifier(f.name);
      if (!upstreamFields.has(norm)) {
        upstreamFields.set(norm, f);
      }
    }
  }

  const frontendMetas = parseFrontendBlocks(frontendCode, upstreamFields, usedIds);

  const allMetas: ParsedBlockMeta[] = [
    ...sqlNodes.map((node) => ({
      node,
      rawText: "",
      routes: [],
      mentionedSqlTables: new Set<string>(),
    })),
    ...backendMetas,
    ...frontendMetas,
  ];

  const nodes = allMetas.map((m) => m.node);
  const edges: ArchEdge[] = [];
  const edgeKeys = new Set<string>();

  const hasRepositoryNodes = nodes.some((n) => n.layer === "repository");
  const hasApiNodes = nodes.some((n) => n.layer === "api");
  const hasWorkerNodes = nodes.some((n) => n.layer === "worker");

  const getSharedContractFields = (src: ArchNode, dst: ArchNode): string[] => {
    const dstNormSet = new Set(dst.fields.map((f) => normalizeIdentifier(f.name)));
    const matched = src.fields
      .filter((f) => dstNormSet.has(normalizeIdentifier(f.name)))
      .map((f) => f.name);
    return Array.from(new Set(matched));
  };

  const addEdge = (
    srcMeta: ParsedBlockMeta,
    dstMeta: ParsedBlockMeta,
    contractFields: string[]
  ) => {
    const key = `${srcMeta.node.id}->${dstMeta.node.id}`;
    if (edgeKeys.has(key) || srcMeta.node.id === dstMeta.node.id) return;
    edgeKeys.add(key);

    const effectiveFields =
      contractFields.length > 0
        ? contractFields
        : srcMeta.node.fields.map((f) => f.name);

    edges.push({
      id: `edge-${srcMeta.node.id}-to-${dstMeta.node.id}`,
      source: srcMeta.node.id,
      target: dstMeta.node.id,
      contractFields: Array.from(new Set(effectiveFields)),
      relationType: resolveRelationType(
        srcMeta.node,
        dstMeta.node,
        dstMeta.rawText
      ),
    });
  };

  // Track which downstream nodes are already bridged via intermediate layers
  const dbBridgedToTarget = new Set<string>();

  // 1. Database -> Repository
  for (const src of allMetas) {
    if (src.node.layer !== "database") continue;
    for (const dst of allMetas) {
      if (dst.node.layer !== "repository") continue;
      const shared = getSharedContractFields(src.node, dst.node);
      const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
      const mentionsTable = dst.mentionedSqlTables.has(src.node.id);
      const stemMatch = dst.node.label
        .toLowerCase()
        .includes(singularize(src.node.label));

      if (mentionsTable || nonTrivial.length > 0 || (shared.length > 0 && stemMatch)) {
        addEdge(src, dst, shared);
        dbBridgedToTarget.add(`${src.node.id}:${dst.node.id}`);
      }
    }
  }

  // 2. Repository -> Worker / API
  const repoTargets = new Map<string, Set<string>>();
  for (const src of allMetas) {
    if (src.node.layer !== "repository") continue;
    for (const dst of allMetas) {
      if (dst.node.layer !== "worker" && dst.node.layer !== "api") continue;
      const shared = getSharedContractFields(src.node, dst.node);
      const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
      const srcStem = src.node.label.replace(/\.(cs|ts)$/i, "");
      const mentionsRepo = new RegExp(`\\b${escapeRegExp(srcStem)}\\b`, "i").test(
        dst.rawText
      );

      if (mentionsRepo || nonTrivial.length > 0 || shared.length > 0) {
        addEdge(src, dst, shared);
        if (!repoTargets.has(src.node.id)) repoTargets.set(src.node.id, new Set());
        repoTargets.get(src.node.id)?.add(dst.node.id);
      }
    }
  }

  // 3. Database -> Worker / API (when direct or no repository bridges them)
  for (const src of allMetas) {
    if (src.node.layer !== "database") continue;
    for (const dst of allMetas) {
      if (dst.node.layer !== "worker" && dst.node.layer !== "api") continue;

      const bridgedViaRepo = allMetas.some(
        (repo) =>
          repo.node.layer === "repository" &&
          dbBridgedToTarget.has(`${src.node.id}:${repo.node.id}`) &&
          repoTargets.get(repo.node.id)?.has(dst.node.id)
      );
      if (bridgedViaRepo) continue;

      const shared = getSharedContractFields(src.node, dst.node);
      const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
      const mentionsTable = dst.mentionedSqlTables.has(src.node.id);
      const routeMatchesTable = dst.routes.some((r) =>
        r.includes(src.node.label.toLowerCase()) ||
        r.includes(singularize(src.node.label))
      );

      if (
        mentionsTable ||
        nonTrivial.length > 0 ||
        (!hasRepositoryNodes && (shared.length > 0 || routeMatchesTable))
      ) {
        addEdge(src, dst, shared);
      }
    }
  }

  // 4. Worker -> API (only when they share explicit domain/event fields)
  for (const src of allMetas) {
    if (src.node.layer !== "worker") continue;
    for (const dst of allMetas) {
      if (dst.node.layer !== "api") continue;
      const shared = getSharedContractFields(src.node, dst.node);
      const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
      if (nonTrivial.length > 0) {
        addEdge(src, dst, shared);
      }
    }
  }

  // 5. API / Worker / Repository / Database -> Frontend
  for (const dst of allMetas) {
    if (dst.node.layer !== "frontend") continue;

    let linkedFromApiOrWorker = false;

    for (const src of allMetas) {
      if (src.node.layer !== "api" && src.node.layer !== "worker") continue;
      const shared = getSharedContractFields(src.node, dst.node);
      const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
      const routeMatch = src.routes.some((sr) =>
        dst.routes.some((dr) => {
          const sNorm = normalizeRouteStem(sr);
          const dNorm = normalizeRouteStem(dr);
          return (
            sNorm === dNorm ||
            sNorm.startsWith(`${dNorm}/`) ||
            dNorm.startsWith(`${sNorm}/`)
          );
        })
      );

      if (routeMatch || nonTrivial.length > 0) {
        addEdge(src, dst, shared);
        linkedFromApiOrWorker = true;
      }
    }

    if (!linkedFromApiOrWorker && !hasApiNodes && !hasWorkerNodes) {
      for (const src of allMetas) {
        if (LAYER_RANK[src.node.layer] >= LAYER_RANK.frontend) continue;
        const shared = getSharedContractFields(src.node, dst.node);
        const nonTrivial = shared.filter((f) => normalizeIdentifier(f) !== "id");
        if (nonTrivial.length > 0 || shared.length > 0) {
          addEdge(src, dst, shared);
        }
      }
    }
  }

  return { nodes, edges };
}

function classifyTypeCategory(typeName: string): TypeCategory {
  const t = typeName.toLowerCase().trim();
  if (!t || t === "unknown") return "unknown";
  if (
    /\b(uuid|uniqueidentifier|guid)\b/.test(t)
  ) {
    return "uuid";
  }
  if (
    /\b(bool|boolean|bit)\b/.test(t)
  ) {
    return "boolean";
  }
  if (
    /\b(timestamp|timestamptz|datetime|datetimeoffset|date|time)\b/.test(t)
  ) {
    return "datetime";
  }
  if (
    /\b(json|jsonb)\b/.test(t)
  ) {
    return "json";
  }
  if (
    /\b(int|int2|int4|int8|integer|smallint|bigint|long|int32|int64|serial|bigserial)\b/.test(
      t
    )
  ) {
    return "integer";
  }
  if (
    /\b(numeric|decimal|money|float|float4|float8|double|real|number)\b/.test(t)
  ) {
    return "decimal";
  }
  if (
    /\b(text|varchar|nvarchar|char|nchar|string|citext|str)\b/.test(t)
  ) {
    return "string";
  }
  return "unknown";
}

function isNarrowingTypeChange(oldType: string, newType: string): boolean {
  const o = oldType.toLowerCase();
  const n = newType.toLowerCase();
  if (/\bbigint|int8|long\b/.test(o) && /\b(smallint|int2|int4|integer|int32)\b/.test(n)) {
    return true;
  }
  if (/\b(float8|double)\b/.test(o) && /\b(float4|real|smallint|int)\b/.test(n)) {
    return true;
  }
  if (/\btext\b/.test(o) && /\bvarchar\b/.test(n)) {
    return true;
  }
  const oLen = /\((\d+)/.exec(o);
  const nLen = /\((\d+)/.exec(n);
  if (oLen && nLen && Number(nLen[1]) < Number(oLen[1])) {
    return true;
  }
  return false;
}

function describeRelation(rel: RelationType): string {
  switch (rel) {
    case "sql-query":
      return "SQL query / Dapper projection";
    case "dto-mapping":
      return "DTO property mapping";
    case "http-contract":
      return "HTTP JSON contract";
    case "event-stream":
      return "Event stream / message payload";
  }
}

function evaluateConsumingNodeImpact(
  targetNode: ArchNode,
  targetField: ArchField,
  downstreamNode: ArchNode,
  downstreamField: ArchField | undefined,
  viaEdge: ArchEdge,
  mutation: ChangeMutation
): { severity: ImpactSeverity; reason: string; suggestedFix: string } {
  const field = mutation.fieldName;
  const relDesc = describeRelation(viaEdge.relationType);

  if (mutation.operation === "remove") {
    const reasonByLayer: Record<NodeLayer, string> = {
      database: `Dependent table/view '${downstreamNode.label}' references '${targetNode.label}.${field}' via ${relDesc}.`,
      repository: `${relDesc} in '${downstreamNode.label}' explicitly selects or maps '${field}'. Dropping it causes runtime SQL column-not-found exceptions.`,
      worker: `Background worker '${downstreamNode.label}' consumes '${field}' from ${relDesc}; missing field breaks deserialization and dead-letters jobs.`,
      api: `API contract in '${downstreamNode.label}' serializes/exposes '${field}' (${downstreamField?.type ?? "contract field"}). Dropping it breaks downstream clients.`,
      frontend: `UI component '${downstreamNode.label}' renders/reads '${field}' from API payload; removing it yields undefined values and broken UI formatting.`,
    };
    const fixByLayer: Record<NodeLayer, string> = {
      database: `Remove foreign/view references to '${field}' before executing ALTER TABLE DROP COLUMN.`,
      repository: `Stop selecting '${field}' in '${downstreamNode.label}' SQL queries and remove the property from the repository model.`,
      worker: `Deploy consumer update in '${downstreamNode.label}' ignoring '${field}' before dropping the upstream column.`,
      api: `Mark '${field}' deprecated in DTO, release backwards-compatible schema version, and remove after client telemetry reaches zero.`,
      frontend: `Remove JSX/TypeScript references to '${field}' in '${downstreamNode.label}' and deploy UI before backend contract removal.`,
    };
    return {
      severity: "BREAKING",
      reason: reasonByLayer[downstreamNode.layer],
      suggestedFix: fixByLayer[downstreamNode.layer],
    };
  }

  if (mutation.operation === "rename") {
    const newName = mutation.newValue?.trim() || `${field}_v2`;
    if (normalizeIdentifier(newName) === normalizeIdentifier(field)) {
      return {
        severity: "SAFE_ADAPT",
        reason: `Case/identifier normalization from '${field}' to '${newName}' preserves contract compatibility for '${downstreamNode.label}'.`,
        suggestedFix: `Verify case-sensitivity in SQL/JSON serializers for '${downstreamNode.label}'.`,
      };
    }

    const reasonByLayer: Record<NodeLayer, string> = {
      database: `Database dependency '${downstreamNode.label}' references '${field}', which will break when renamed to '${newName}'.`,
      repository: `Dapper/SQL mapping in '${downstreamNode.label}' queries '${field}'; renaming column to '${newName}' without an alias fails materialization.`,
      worker: `Event payload consumer '${downstreamNode.label}' expects key '${field}'; unaliased rename to '${newName}' silently drops data or throws.`,
      api: `API endpoint '${downstreamNode.label}' binds & serializes '${field}' as JSON; renaming to '${newName}' breaks HTTP consumers.`,
      frontend: `React component '${downstreamNode.label}' accesses '${field}' on response DTO; renaming to '${newName}' leaves UI properties undefined.`,
    };
    const fixByLayer: Record<NodeLayer, string> = {
      database: `Use dual-write trigger syncing '${field}' <-> '${newName}' during Expand & Contract.`,
      repository: `Project '${newName} AS ${field}' temporarily in '${downstreamNode.label}', then migrate model property to '${newName}'.`,
      worker: `Support dual-key deserialization ('${newName}' ?? '${field}') in '${downstreamNode.label}' prior to cutover.`,
      api: `Emit both '${field}' and '${newName}' (or apply [JsonPropertyName]) in '${downstreamNode.label}' during transition window.`,
      frontend: `Update TypeScript interface and JSX in '${downstreamNode.label}' to read '${newName}' (with '${field}' fallback during rollout).`,
    };
    return {
      severity: "BREAKING",
      reason: reasonByLayer[downstreamNode.layer],
      suggestedFix: fixByLayer[downstreamNode.layer],
    };
  }

  if (mutation.operation === "change-type") {
    const oldType = targetField.type || "unknown";
    const newType = mutation.newValue?.trim() || "text";
    const oldCat = classifyTypeCategory(oldType);
    const newCat = classifyTypeCategory(newType);

    if (oldType.toLowerCase() === newType.toLowerCase()) {
      return {
        severity: "SAFE_ADAPT",
        reason: `'${field}' retains equivalent type '${newType}' across '${downstreamNode.label}'.`,
        suggestedFix: `No type changes required in '${downstreamNode.label}'.`,
      };
    }

    // Decimal <-> Integer (e.g. numeric(12,2) -> bigint cents or float8 -> smallint)
    const isScaleShift =
      (oldCat === "decimal" && newCat === "integer") ||
      (oldCat === "integer" && newCat === "decimal");

    if (isScaleShift) {
      if (downstreamNode.layer === "frontend") {
        return {
          severity: "HIGH_RISK",
          reason: `Type shift on '${field}' (${oldType} -> ${newType}) alters numeric representation/unit scaling in '${downstreamNode.label}' (e.g., decimal dollars vs integer cents or 64-bit precision loss).`,
          suggestedFix: `Update currency/unit formatters in '${downstreamNode.label}' to match '${newType}' semantics or introduce a versioned '${field}_v2' property.`,
        };
      }
      return {
        severity: "BREAKING",
        reason: `Strongly-typed ${relDesc} in '${downstreamNode.label}' expects '${downstreamField?.type ?? oldType}' for '${field}'; changing to '${newType}' causes InvalidCastException / truncation or 100x unit mismatch.`,
        suggestedFix: `Add dual-write shadow column '${field}_v2 (${newType})', update '${downstreamNode.label}' mapper/DTO types, and validate unit conversion.`,
      };
    }

    const isCrossCategoryIncompatible =
      oldCat !== "unknown" && newCat !== "unknown" && oldCat !== newCat;

    if (isCrossCategoryIncompatible) {
      return {
        severity: "BREAKING",
        reason: `Incompatible type change on '${field}' (${oldType} -> ${newType}) breaks ${relDesc} parsing and type contracts in '${downstreamNode.label}' (expects '${downstreamField?.type ?? oldType}').`,
        suggestedFix: `Expand with '${field}_v2 ${newType}', migrate '${downstreamNode.label}' parsers/DTOs, and retire legacy '${field}' after backfill.`,
      };
    }

    const narrowing = isNarrowingTypeChange(oldType, newType);
    if (narrowing) {
      return {
        severity: "HIGH_RISK",
        reason: `Narrowing '${field}' from '${oldType}' to '${newType}' risks overflow, precision loss, or string truncation in '${downstreamNode.label}'.`,
        suggestedFix: `Audit max observed values before altering column and add range guards in '${downstreamNode.label}'.`,
      };
    }

    // Same compatible category widening (e.g., int -> bigint, varchar(32) -> text)
    if (downstreamNode.layer === "frontend") {
      return {
        severity: "SAFE_ADAPT",
        reason: `Widening '${field}' (${oldType} -> ${newType}) remains compatible with TypeScript '${downstreamField?.type ?? "string/number"}' in '${downstreamNode.label}' (verify >2^53 precision if 64-bit integer).`,
        suggestedFix: `Verify display formatting and max-length assumptions in '${downstreamNode.label}'.`,
      };
    }

    return {
      severity: "HIGH_RISK",
      reason: `Widening '${field}' (${oldType} -> ${newType}) may trigger strict C#/SQL driver cast mismatches in '${downstreamNode.label}' (currently '${downstreamField?.type ?? oldType}').`,
      suggestedFix: `Update '${downstreamNode.label}' property type to match '${newType}' and deploy reader before contracting.`,
    };
  }

  // make-non-null
  const wasNullable = targetField.nullable !== false;
  const downstreamNullable = downstreamField?.nullable === true;

  if (!wasNullable && !downstreamNullable) {
    return {
      severity: "SAFE_ADAPT",
      reason: `'${targetNode.label}.${field}' is already constrained non-null; '${downstreamNode.label}' already models it as non-nullable.`,
      suggestedFix: `Confirm database NOT NULL constraint metadata matches DTO validation in '${downstreamNode.label}'.`,
    };
  }

  if (downstreamNode.layer === "repository" || downstreamNode.layer === "worker") {
    return {
      severity: "BREAKING",
      reason: `Enforcing NOT NULL on '${field}' breaks inserts/upserts or stream handlers in '${downstreamNode.label}' whenever legacy payloads emit null (Postgres 23502 not_null_violation).`,
      suggestedFix: `Backfill NULL rows first, deploy default-populating logic in '${downstreamNode.label}', then apply CHECK NOT VALID -> VALIDATE CONSTRAINT.`,
    };
  }

  if (downstreamNullable) {
    return {
      severity: "HIGH_RISK",
      reason: `'${downstreamNode.label}' explicitly allows nullable '${field}'; enforcing NOT NULL upstream risks HTTP 400/500 rejection on omitted payloads.`,
      suggestedFix: `Make '${field}' required in '${downstreamNode.label}' schema/validation and enforce client-side defaults before tightening DB constraint.`,
    };
  }

  return {
    severity: "HIGH_RISK",
    reason: `Enforcing NOT NULL on '${field}' requires '${downstreamNode.label}' to guarantee non-empty values across all write/read paths.`,
    suggestedFix: `Audit optional request/form paths in '${downstreamNode.label}' before validating NOT NULL constraint.`,
  };
}

function buildMigrationPlanSteps(
  targetNode: ArchNode,
  targetField: ArchField,
  mutation: ChangeMutation,
  impacted: ImpactedItem[]
): MigrationPlanStep[] {
  const table = targetNode.label;
  const field = mutation.fieldName;
  const oldType = targetField.type || "text";
  const repoNodes = impacted
    .filter((i) => i.layer === "repository")
    .map((i) => i.nodeLabel);
  const apiOrWorkerNodes = impacted
    .filter((i) => i.layer === "api" || i.layer === "worker")
    .map((i) => i.nodeLabel);
  const frontendNodes = impacted
    .filter((i) => i.layer === "frontend")
    .map((i) => i.nodeLabel);

  const repoName = repoNodes[0] ?? "OrderRepository.cs";
  const apiName = apiOrWorkerNodes[0] ?? "ApiController.cs";
  const feName = frontendNodes[0] ?? "ClientView.tsx";

  if (mutation.operation === "change-type") {
    const newType = mutation.newValue?.trim() || "bigint";
    const oldCat = classifyTypeCategory(oldType);
    const newCat = classifyTypeCategory(newType);
    const isDecimalToCents =
      oldCat === "decimal" && newCat === "integer" && /amount|total|price|fee/i.test(field);
    const expandCol = isDecimalToCents ? `${field}_cents` : `${field}_v2`;
    const conversionExpr = isDecimalToCents
      ? `ROUND(NEW.${field} * 100)::BIGINT`
      : `NEW.${field}::${newType.toUpperCase()}`;
    const backfillExpr = isDecimalToCents
      ? `ROUND(${field} * 100)::BIGINT`
      : `${field}::${newType.toUpperCase()}`;
    const csType = newCat === "integer" ? "long" : newCat === "uuid" ? "Guid" : newCat === "decimal" ? "decimal" : "string";
    const tsType = newCat === "integer" || newCat === "decimal" ? "number" : newCat === "boolean" ? "boolean" : "string";

    return [
      {
        phase: "Phase 1: Expand",
        title: `Add '${expandCol}' (${newType}) & Dual-Write Trigger`,
        sqlOrCode: `-- 1. Non-blocking schema expansion on ${table}
ALTER TABLE ${table}
  ADD COLUMN IF NOT EXISTS ${expandCol} ${newType.toUpperCase()};

-- 2. Keep legacy '${field}' and '${expandCol}' synchronized on every write
CREATE OR REPLACE FUNCTION fn_sync_${table}_${expandCol}()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.${field} IS NOT NULL AND NEW.${expandCol} IS NULL THEN
    NEW.${expandCol} := ${conversionExpr};
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_sync_${table}_${expandCol} ON ${table};
CREATE TRIGGER trg_sync_${table}_${expandCol}
  BEFORE INSERT OR UPDATE ON ${table}
  FOR EACH ROW EXECUTE FUNCTION fn_sync_${table}_${expandCol}();`,
      },
      {
        phase: "Phase 2: Backfill",
        title: `Batched ctid Backfill (${field} -> ${expandCol})`,
        sqlOrCode: `-- Chunked zero-lock backfill avoiding long ACCESS EXCLUSIVE or WAL spikes
DO $$
DECLARE
  rows_updated INTEGER;
BEGIN
  LOOP
    WITH batch AS (
      SELECT ctid
      FROM ${table}
      WHERE ${expandCol} IS NULL
        AND ${field} IS NOT NULL
      LIMIT 5000
      FOR UPDATE SKIP LOCKED
    )
    UPDATE ${table} t
    SET ${expandCol} = ${backfillExpr}
    WHERE t.ctid IN (SELECT ctid FROM batch);

    GET DIAGNOSTICS rows_updated = ROW_COUNT;
    EXIT WHEN rows_updated = 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
END $$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_${table}_${expandCol}
  ON ${table} (${expandCol});`,
      },
      {
        phase: "Phase 3: Switch Readers",
        title: `Dual-Read Rollout (${repoName}, ${apiName}, ${feName})`,
        sqlOrCode: `// 1. C# Dapper Repository (${repoName})
const sql = @"SELECT id, ${expandCol} AS ${field}_typed, ${field} FROM ${table} WHERE id = @Id";
public sealed record ${toPascalCase(table)}Row(Guid Id, ${csType} ${toPascalCase(expandCol)}, ${oldType === "uuid" ? "Guid" : "decimal"} ${toPascalCase(field)});

// 2. ASP.NET Controller / Worker (${apiName})
public sealed record ContractDto(Guid Id, ${csType} ${field}, ${csType} ${expandCol});

// 3. Frontend TypeScript Consumer (${feName})
export interface ViewPayload {
  id: string;
  ${field}: ${tsType};
  ${expandCol}?: ${tsType};
}`,
      },
      {
        phase: "Phase 4: Contract",
        title: `Verify 0% Drift & Swap/Drop Legacy '${field}'`,
        sqlOrCode: `-- 1. Assert zero parity drift across live rows before contracting
SELECT COUNT(*) AS drift_count
FROM ${table}
WHERE ${field} IS NOT NULL
  AND ${expandCol} IS DISTINCT FROM ${backfillExpr};

-- 2. Remove dual-write trigger & safely retire legacy column
DROP TRIGGER IF EXISTS trg_sync_${table}_${expandCol} ON ${table};
DROP FUNCTION IF EXISTS fn_sync_${table}_${expandCol}();

ALTER TABLE ${table}
  ALTER COLUMN ${expandCol} SET NOT NULL;

ALTER TABLE ${table}
  DROP COLUMN IF EXISTS ${field};`,
      },
    ];
  }

  if (mutation.operation === "rename") {
    const newCol = mutation.newValue?.trim() || `${field}_new`;
    return [
      {
        phase: "Phase 1: Expand",
        title: `Expand Column '${newCol}' & Dual-Write Mirror`,
        sqlOrCode: `-- 1. Add target column '${newCol}' with identical type (${oldType})
ALTER TABLE ${table}
  ADD COLUMN IF NOT EXISTS ${newCol} ${oldType.toUpperCase()};

-- 2. Bidirectional dual-write trigger for zero-downtime rolling deploys
CREATE OR REPLACE FUNCTION fn_mirror_${table}_${field}_to_${newCol}()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.${newCol} IS NULL AND NEW.${field} IS NOT NULL THEN
    NEW.${newCol} := NEW.${field};
  ELSIF NEW.${field} IS NULL AND NEW.${newCol} IS NOT NULL THEN
    NEW.${field} := NEW.${newCol};
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_mirror_${table}_${field} ON ${table};
CREATE TRIGGER trg_mirror_${table}_${field}
  BEFORE INSERT OR UPDATE ON ${table}
  FOR EACH ROW EXECUTE FUNCTION fn_mirror_${table}_${field}_to_${newCol}();`,
      },
      {
        phase: "Phase 2: Backfill",
        title: `Batched ctid Copy ('${field}' -> '${newCol}')`,
        sqlOrCode: `-- Copy historical rows in 5,000-row ctid chunks without locking table writes
DO $$
DECLARE
  rows_updated INTEGER;
BEGIN
  LOOP
    WITH batch AS (
      SELECT ctid
      FROM ${table}
      WHERE ${newCol} IS DISTINCT FROM ${field}
      LIMIT 5000
      FOR UPDATE SKIP LOCKED
    )
    UPDATE ${table} t
    SET ${newCol} = t.${field}
    WHERE t.ctid IN (SELECT ctid FROM batch);

    GET DIAGNOSTICS rows_updated = ROW_COUNT;
    EXIT WHEN rows_updated = 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
END $$;`,
      },
      {
        phase: "Phase 3: Switch Readers",
        title: `Cut Over Readers to '${newCol}' (${repoName} -> ${feName})`,
        sqlOrCode: `// 1. C# Dapper Repository (${repoName}) — alias during canary rollout
const sql = @"SELECT COALESCE(${newCol}, ${field}) AS ${newCol} FROM ${table} WHERE id = @Id";

// 2. API DTO Compatibility (${apiName})
public sealed record PayloadDto(string ${newCol}, string? ${field});

// 3. React / TypeScript UI (${feName})
const value = payload.${newCol} ?? payload.${field};`,
      },
      {
        phase: "Phase 4: Contract",
        title: `Verify Parity & Drop Legacy '${field}'`,
        sqlOrCode: `-- 1. Confirm 0 mismatches before dropping '${field}'
SELECT COUNT(*) AS mismatched_rows
FROM ${table}
WHERE ${field} IS DISTINCT FROM ${newCol};

-- 2. Retire trigger and drop legacy column
DROP TRIGGER IF EXISTS trg_mirror_${table}_${field} ON ${table};
DROP FUNCTION IF EXISTS fn_mirror_${table}_${field}_to_${newCol}();

ALTER TABLE ${table}
  DROP COLUMN IF EXISTS ${field};`,
      },
    ];
  }

  if (mutation.operation === "remove") {
    return [
      {
        phase: "Phase 1: Expand",
        title: `Decouple Writes & Relax NOT NULL on '${field}'`,
        sqlOrCode: `-- 1. Relax constraint so new code versions can stop writing '${field}' immediately
ALTER TABLE ${table}
  ALTER COLUMN ${field} DROP NOT NULL;

-- 2. Optional compatibility view for legacy read replicas during drain
CREATE OR REPLACE VIEW v_${table}_legacy_compat AS
  SELECT * FROM ${table};

COMMENT ON COLUMN ${table}.${field} IS 'DEPRECATED: scheduled for removal after reader cutover';`,
      },
      {
        phase: "Phase 2: Backfill",
        title: `Archive Legacy '${field}' Values via ctid Batches`,
        sqlOrCode: `-- Snapshot / scrub deprecated column in safe ctid batches prior to removal
CREATE TABLE IF NOT EXISTS _archive_${table}_${field} (
  row_id TEXT PRIMARY KEY,
  archived_value ${oldType.toUpperCase()},
  archived_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE
  batch_count INTEGER;
BEGIN
  LOOP
    WITH batch AS (
      SELECT ctid, id::text AS row_id, ${field}
      FROM ${table}
      WHERE ${field} IS NOT NULL
      LIMIT 5000
      FOR UPDATE SKIP LOCKED
    ),
    ins AS (
      INSERT INTO _archive_${table}_${field} (row_id, archived_value)
      SELECT row_id, ${field} FROM batch
      ON CONFLICT (row_id) DO NOTHING
    )
    UPDATE ${table} t
    SET ${field} = NULL
    WHERE t.ctid IN (SELECT ctid FROM batch);

    GET DIAGNOSTICS batch_count = ROW_COUNT;
    EXIT WHEN batch_count = 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
END $$;`,
      },
      {
        phase: "Phase 3: Switch Readers",
        title: `Remove '${field}' Reads (${repoName}, ${apiName}, ${feName})`,
        sqlOrCode: `// 1. C# Dapper Repository (${repoName}) — remove '${field}' from SELECT projection
const sql = @"SELECT id FROM ${table} WHERE id = @Id";

// 2. API Controller (${apiName}) — stop mapping '${field}' in response DTO
// Remove property '${field}' after confirming zero client usage in logs

// 3. Frontend Component (${feName})
// Delete UI bindings referencing data.${field} before Phase 4 DROP COLUMN`,
      },
      {
        phase: "Phase 4: Contract",
        title: `Confirm Zero Active References & Drop '${field}'`,
        sqlOrCode: `-- 1. Verify no active queries in pg_stat_statements reference '${field}'
SELECT query, calls
FROM pg_stat_statements
WHERE query ILIKE '%${table}%' AND query ILIKE '%${field}%';

-- 2. Drop compatibility view & execute physical column removal
DROP VIEW IF EXISTS v_${table}_legacy_compat;
ALTER TABLE ${table} DROP COLUMN IF EXISTS ${field};`,
      },
    ];
  }

  // make-non-null
  const defaultLiteral =
    classifyTypeCategory(oldType) === "integer" ||
    classifyTypeCategory(oldType) === "decimal"
      ? "0"
      : classifyTypeCategory(oldType) === "boolean"
      ? "false"
      : classifyTypeCategory(oldType) === "datetime"
      ? "now()"
      : "'UNKNOWN'";

  return [
    {
      phase: "Phase 1: Expand",
      title: `Add NOT VALID Check Constraint on '${field}'`,
      sqlOrCode: `-- 1. Attach NOT VALID constraint instantly without scanning existing rows
ALTER TABLE ${table}
  ADD CONSTRAINT chk_${table}_${field}_not_null
  CHECK (${field} IS NOT NULL) NOT VALID;

-- 2. Guard incoming legacy writes missing '${field}'
ALTER TABLE ${table}
  ALTER COLUMN ${field} SET DEFAULT ${defaultLiteral};`,
    },
    {
      phase: "Phase 2: Backfill",
      title: `Batched ctid Backfill of NULL '${field}' Rows`,
      sqlOrCode: `-- Clean up historical NULLs in 5,000-row ctid chunks before validating constraint
DO $$
DECLARE
  rows_updated INTEGER;
BEGIN
  LOOP
    WITH batch AS (
      SELECT ctid
      FROM ${table}
      WHERE ${field} IS NULL
      LIMIT 5000
      FOR UPDATE SKIP LOCKED
    )
    UPDATE ${table} t
    SET ${field} = ${defaultLiteral}
    WHERE t.ctid IN (SELECT ctid FROM batch);

    GET DIAGNOSTICS rows_updated = ROW_COUNT;
    EXIT WHEN rows_updated = 0;
    PERFORM pg_sleep(0.05);
  END LOOP;
END $$;`,
    },
    {
      phase: "Phase 3: Switch Readers",
      title: `Enforce Required '${field}' in ${repoName}, ${apiName} & ${feName}`,
      sqlOrCode: `// 1. C# Repository / Worker (${repoName}) — make property non-nullable
public required string ${field} { get; init; }

// 2. ASP.NET API Validation (${apiName})
[Required] public string ${field} { get; init; } = default!;

// 3. Frontend Form & TypeScript Type (${feName})
export interface StrictContract {
  ${field}: string; // required non-null contract
}`,
    },
    {
      phase: "Phase 4: Contract",
      title: `Validate Constraint & Promote Column to NOT NULL`,
      sqlOrCode: `-- 1. Confirm zero NULL rows remain
SELECT COUNT(*) AS null_rows FROM ${table} WHERE ${field} IS NULL;

-- 2. Validate with SHARE UPDATE EXCLUSIVE lock (allows concurrent reads & writes)
ALTER TABLE ${table}
  VALIDATE CONSTRAINT chk_${table}_${field}_not_null;

ALTER TABLE ${table}
  ALTER COLUMN ${field} SET NOT NULL;`,
    },
  ];
}

export function simulateBlastRadius(
  nodes: ArchNode[],
  edges: ArchEdge[],
  mutation: ChangeMutation
): BlastSimulationResult {
  const nodeMap = new Map<string, ArchNode>(nodes.map((n) => [n.id, n]));
  const targetNode = nodeMap.get(mutation.targetNodeId);

  if (!targetNode) {
    const fallbackField: ArchField = {
      name: mutation.fieldName,
      type: "unknown",
      nullable: true,
    };
    const dummyNode: ArchNode = {
      id: mutation.targetNodeId,
      label: mutation.targetNodeId,
      layer: "database",
      fileHint: "",
      fields: [fallbackField],
    };
    return {
      mutation,
      riskScore: 0,
      totalBrokenNodes: 0,
      impacted: [],
      migrationPlanSteps: buildMigrationPlanSteps(
        dummyNode,
        fallbackField,
        mutation,
        []
      ),
    };
  }

  const normField = normalizeIdentifier(mutation.fieldName);
  const trackedNorms = new Set<string>([normField]);
  if (targetNode.layer === "database" && normField === "id") {
    trackedNorms.add(normalizeIdentifier(`${singularize(targetNode.label)}_id`));
  }

  const matchesTracked = (candidate: string): boolean =>
    trackedNorms.has(normalizeIdentifier(candidate));

  const targetField: ArchField = targetNode.fields.find((f) =>
    matchesTracked(f.name)
  ) ?? {
    name: mutation.fieldName,
    type: "unknown",
    nullable: true,
  };

  const outgoing = new Map<string, ArchEdge[]>();
  for (const edge of edges) {
    const list = outgoing.get(edge.source) ?? [];
    list.push(edge);
    outgoing.set(edge.source, list);
  }

  interface QueueEntry {
    nodeId: string;
    depth: number;
    propagatesField: boolean;
  }

  const bestImpact = new Map<
    string,
    { item: ImpactedItem; propagatesField: boolean }
  >();
  const queue: QueueEntry[] = [
    { nodeId: targetNode.id, depth: 0, propagatesField: true },
  ];
  const processedStates = new Set<string>();

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current) break;

    const stateKey = `${current.nodeId}:${current.propagatesField ? "1" : "0"}`;
    if (processedStates.has(stateKey)) continue;
    processedStates.add(stateKey);

    if (!current.propagatesField || current.depth >= nodes.length) {
      continue;
    }

    const outEdges = outgoing.get(current.nodeId) ?? [];
    for (const edge of outEdges) {
      if (edge.target === targetNode.id) continue;
      const dstNode = nodeMap.get(edge.target);
      if (!dstNode) continue;

      const nextDepth = current.depth + 1;
      const edgeCarriesField = edge.contractFields.some((cf) =>
        matchesTracked(cf)
      );
      const dstField = dstNode.fields.find((f) => matchesTracked(f.name));
      const dstHasField = Boolean(dstField);

      let evaluation: {
        severity: ImpactSeverity;
        reason: string;
        suggestedFix: string;
      };
      let propagatesField = false;

      if (edgeCarriesField || dstHasField) {
        evaluation = evaluateConsumingNodeImpact(
          targetNode,
          targetField,
          dstNode,
          dstField,
          edge,
          mutation
        );
        propagatesField = evaluation.severity !== "SAFE_ADAPT";
      } else {
        const upstreamLabel = nodeMap.get(current.nodeId)?.label ?? current.nodeId;
        evaluation = {
          severity: "SAFE_ADAPT",
          reason: `Connected downstream of '${upstreamLabel}' via ${describeRelation(
            edge.relationType
          )}, but '${dstNode.label}' does not consume '${mutation.fieldName}'.`,
          suggestedFix: `Verify no implicit SELECT * or unmodeled dependency on '${mutation.fieldName}' exists in '${dstNode.label}'.`,
        };
        propagatesField = false;
      }

      const candidateItem: ImpactedItem = {
        nodeId: dstNode.id,
        nodeLabel: dstNode.label,
        layer: dstNode.layer,
        depth: nextDepth,
        severity: evaluation.severity,
        reason: evaluation.reason,
        suggestedFix: evaluation.suggestedFix,
      };

      const existing = bestImpact.get(dstNode.id);
      const shouldUpdate =
        !existing ||
        SEVERITY_RANK[candidateItem.severity] >
          SEVERITY_RANK[existing.item.severity] ||
        (SEVERITY_RANK[candidateItem.severity] ===
          SEVERITY_RANK[existing.item.severity] &&
          candidateItem.depth < existing.item.depth) ||
        (propagatesField && !existing.propagatesField);

      if (shouldUpdate) {
        bestImpact.set(dstNode.id, {
          item: candidateItem,
          propagatesField,
        });
        if (propagatesField) {
          queue.push({
            nodeId: dstNode.id,
            depth: nextDepth,
            propagatesField: true,
          });
        }
      }
    }
  }

  const impacted = Array.from(bestImpact.values())
    .map((entry) => entry.item)
    .sort((a, b) => {
      if (a.depth !== b.depth) return a.depth - b.depth;
      if (SEVERITY_RANK[a.severity] !== SEVERITY_RANK[b.severity]) {
        return SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
      }
      if (LAYER_RANK[a.layer] !== LAYER_RANK[b.layer]) {
        return LAYER_RANK[a.layer] - LAYER_RANK[b.layer];
      }
      return a.nodeLabel.localeCompare(b.nodeLabel);
    });

  const breakingItems = impacted.filter((i) => i.severity === "BREAKING");
  const highRiskItems = impacted.filter((i) => i.severity === "HIGH_RISK");
  const safeAdaptItems = impacted.filter((i) => i.severity === "SAFE_ADAPT");

  const totalBrokenNodes = breakingItems.length;

  let riskScore = 0;
  if (impacted.length > 0) {
    const weightedNodes =
      breakingItems.length * 1.0 +
      highRiskItems.length * 0.55 +
      safeAdaptItems.length * 0.15;

    const nodeImpactPoints = Math.min(52, Math.round(weightedNodes * 6.5));
    const breakingLayers = new Set(breakingItems.map((i) => i.layer));
    const highRiskOnlyLayers = new Set(
      highRiskItems
        .map((i) => i.layer)
        .filter((l) => !breakingLayers.has(l))
    );
    const layerSpreadPoints = Math.min(
      24,
      breakingLayers.size * 6 + highRiskOnlyLayers.size * 3
    );

    const downstreamPool = Math.max(1, nodes.length - 1);
    const coveragePoints = Math.min(
      24,
      Math.round((weightedNodes / downstreamPool) * 22)
    );

    const floor =
      breakingItems.length > 0 ? 35 : highRiskItems.length > 0 ? 18 : 5;
    riskScore = Math.max(
      floor,
      Math.min(100, nodeImpactPoints + layerSpreadPoints + coveragePoints)
    );
  }

  const migrationPlanSteps = buildMigrationPlanSteps(
    targetNode,
    targetField,
    mutation,
    impacted
  );

  return {
    mutation,
    riskScore,
    totalBrokenNodes,
    impacted,
    migrationPlanSteps,
  };
}
