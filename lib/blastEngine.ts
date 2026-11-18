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
  let out = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    const next = i + 1 < sql.length ? sql[i + 1] : "";

    if (inSingleQuote) {
      out += ch;
      if (ch === "'" && next === "'") {
        out += next;
        i += 2;
        continue;
      }
      if (ch === "'") inSingleQuote = false;
      i += 1;
      continue;
    }

    if (inDoubleQuote) {
      out += ch;
      if (ch === '"' && next === '"') {
        out += next;
        i += 2;
        continue;
      }
      if (ch === '"') inDoubleQuote = false;
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "-" && next === "-") {
      out += " ";
      i += 2;
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") {
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += " ";
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        if (sql[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function scanCodeWithCommentMask(
  code: string,
  preserveLength: boolean
): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let escaped = false;
  let i = 0;

  while (i < code.length) {
    const ch = code[i];
    const next = i + 1 < code.length ? code[i + 1] : "";

    if (inSingle || inDouble || inBacktick) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inBacktick && ch === "`") {
        inBacktick = false;
      }
      i += 1;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "/") {
      out += preserveLength ? "  " : " ";
      i += 2;
      while (i < code.length && code[i] !== "\n" && code[i] !== "\r") {
        if (preserveLength) out += " ";
        i += 1;
      }
      continue;
    }
    if (ch === "/" && next === "*") {
      out += preserveLength ? "  " : " ";
      i += 2;
      while (i < code.length && !(code[i] === "*" && code[i + 1] === "/")) {
        out += code[i] === "\n" ? "\n" : preserveLength ? " " : "";
        i += 1;
      }
      if (i < code.length) {
        if (preserveLength) out += "  ";
        i += 2;
      }
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

function stripCodeComments(code: string): string {
  return scanCodeWithCommentMask(code, false);
}

function maskCodeComments(code: string): string {
  return scanCodeWithCommentMask(code, true);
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
  let escaped = false;

  for (let i = openIndex; i < text.length; i += 1) {
    const ch = text[i];

    if (inSingleQuote || inDoubleQuote || inBacktick) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (inSingleQuote && ch === "'") {
        inSingleQuote = false;
      } else if (inDoubleQuote && ch === '"') {
        inDoubleQuote = false;
      } else if (inBacktick && ch === "`") {
        inBacktick = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      continue;
    }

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

function splitTopLevelCommas(
  body: string,
  options: { trackAngles?: boolean } = {}
): string[] {
  const trackAngles = options.trackAngles ?? true;
  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let angleDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let escaped = false;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const prev = i > 0 ? body[i - 1] : "";

    if (inSingleQuote || inDoubleQuote) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (inSingleQuote && ch === "'") {
        inSingleQuote = false;
      } else if (inDoubleQuote && ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
      continue;
    }
    if (ch === '"') {
      inDoubleQuote = true;
      current += ch;
      continue;
    }

    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    else if (trackAngles && ch === "<") angleDepth += 1;
    else if (trackAngles && ch === ">" && prev !== "=" && angleDepth > 0) angleDepth -= 1;
    else if (
      ch === "," &&
      parenDepth === 0 &&
      angleDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0
    ) {
      if (current.trim()) parts.push(current.trim());
      current = "";
      continue;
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

interface SqlForeignKeyRef {
  targetTable: string;
  localCol: string;
  refCol: string;
}

interface ParsedSqlTable {
  node: ArchNode;
  foreignKeys: SqlForeignKeyRef[];
}

function parseSqlColumnDef(
  entry: string
): { field: ArchField; fk?: SqlForeignKeyRef } | null {
  const trimmed = entry.trim();
  if (!trimmed) return null;
  if (
    /^(?:PRIMARY\s+KEY|FOREIGN\s+KEY|CONSTRAINT|UNIQUE|CHECK|INDEX|KEY|EXCLUDE)\b/i.test(
      trimmed
    )
  ) {
    return null;
  }

  const colMatch =
    /^[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s+([\s\S]+)$/.exec(trimmed);
  if (!colMatch) return null;

  const colName = colMatch[1];
  const remainder = colMatch[2].trim();
  const normalizedRemainder = remainder.replace(
    /^\[([A-Za-z][A-Za-z0-9_]*)\]/,
    "$1"
  );

  const typeMatch =
    /^([A-Za-z][A-Za-z0-9_]*(?:\s+precision|\s+varying)?(?:\s*\([^)]*\))?(?:\s+with(?:out)?\s+time\s+zone)?(?:\[\])?)/i.exec(
      normalizedRemainder
    );
  let sqlType = typeMatch
    ? typeMatch[1].replace(/\s+/g, " ").trim()
    : "text";
  if (/^(?:not|null|primary|default|references|unique|check)$/i.test(sqlType)) {
    sqlType = "text";
  }

  const isNotNull =
    /\bNOT\s+NULL\b/i.test(remainder) || /\bPRIMARY\s+KEY\b/i.test(remainder);

  const refMatch =
    /\bREFERENCES\s+((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s*\(\s*[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s*\)/i.exec(
      remainder
    );

  return {
    field: {
      name: colName,
      type: sqlType.toLowerCase(),
      nullable: !isNotNull,
    },
    fk: refMatch
      ? {
          targetTable: cleanSqlIdentifier(refMatch[1]),
          localCol: colName,
          refCol: refMatch[2],
        }
      : undefined,
  };
}

function parseSqlTables(sqlText: string, usedIds: Set<string>): ParsedSqlTable[] {
  if (!sqlText.trim()) return [];
  const cleanSql = stripSqlComments(sqlText);
  const parsedTables: ParsedSqlTable[] = [];
  const tableByNormName = new Map<string, ParsedSqlTable>();

  const createRegex =
    /CREATE\s+(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s*\(/gi;

  let match: RegExpExecArray | null;
  while ((match = createRegex.exec(cleanSql)) !== null) {
    const tableName = cleanSqlIdentifier(match[1]);
    const openParenIdx = createRegex.lastIndex - 1;
    const group = extractBalancedGroup(cleanSql, openParenIdx, "(", ")");
    if (!group) continue;

    const columnEntries = splitTopLevelCommas(group.content, {
      trackAngles: false,
    });
    const fields: ArchField[] = [];
    const seenCols = new Set<string>();
    const pkCols = new Set<string>();
    const foreignKeys: SqlForeignKeyRef[] = [];

    for (const entry of columnEntries) {
      const trimmed = entry.trim();
      if (!trimmed) continue;

      const pkMatch =
        /^(?:CONSTRAINT\s+[\["`]?[A-Za-z0-9_]+[\]"`]?\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)/i.exec(
          trimmed
        );
      if (pkMatch) {
        for (const rawCol of pkMatch[1].split(",")) {
          const cleanCol = cleanSqlIdentifier(rawCol);
          if (cleanCol) pkCols.add(normalizeIdentifier(cleanCol));
        }
        continue;
      }

      const fkMatch =
        /^(?:CONSTRAINT\s+[\["`]?[A-Za-z0-9_]+[\]"`]?\s+)?FOREIGN\s+KEY\s*\(\s*[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s*\)\s*REFERENCES\s+((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s*\(\s*[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s*\)/i.exec(
          trimmed
        );
      if (fkMatch) {
        foreignKeys.push({
          localCol: fkMatch[1],
          targetTable: cleanSqlIdentifier(fkMatch[2]),
          refCol: fkMatch[3],
        });
        continue;
      }

      const parsedCol = parseSqlColumnDef(trimmed);
      if (!parsedCol) continue;

      const norm = normalizeIdentifier(parsedCol.field.name);
      if (seenCols.has(norm)) continue;
      seenCols.add(norm);
      fields.push(parsedCol.field);
      if (parsedCol.fk) foreignKeys.push(parsedCol.fk);
    }

    for (const f of fields) {
      if (pkCols.has(normalizeIdentifier(f.name))) {
        f.nullable = false;
      }
    }

    const tableEntry: ParsedSqlTable = {
      node: {
        id: makeUniqueId("db", tableName, usedIds),
        label: tableName,
        layer: "database",
        fileHint: `db/migrations/${tableName}.sql`,
        fields,
      },
      foreignKeys,
    };
    parsedTables.push(tableEntry);
    tableByNormName.set(normalizeIdentifier(tableName), tableEntry);

    createRegex.lastIndex = group.endIndex + 1;
  }

  // Support ALTER TABLE ... ADD [COLUMN] ... and ADD CONSTRAINT ... FOREIGN KEY ...
  const alterRegex =
    /ALTER\s+TABLE\s+(?:ONLY\s+)?((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s+([\s\S]+?)(?:;|$)/gi;
  while ((match = alterRegex.exec(cleanSql)) !== null) {
    const tableName = cleanSqlIdentifier(match[1]);
    const targetTable = tableByNormName.get(normalizeIdentifier(tableName));
    if (!targetTable) continue;

    const actions = splitTopLevelCommas(match[2], { trackAngles: false });
    for (const action of actions) {
      const addColMatch =
        /^\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?([\s\S]+)$/i.exec(
          action
        );
      if (addColMatch) {
        const clause = addColMatch[1].trim();
        const fkMatch =
          /^(?:CONSTRAINT\s+[\["`]?[A-Za-z0-9_]+[\]"`]?\s+)?FOREIGN\s+KEY\s*\(\s*[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s*\)\s*REFERENCES\s+((?:[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?\s*\.\s*)?[\["`]?[A-Za-z_][A-Za-z0-9_]*[\]"`]?)\s*\(\s*[\["`]?([A-Za-z_][A-Za-z0-9_]*)[\]"`]?\s*\)/i.exec(
            clause
          );
        if (fkMatch) {
          targetTable.foreignKeys.push({
            localCol: fkMatch[1],
            targetTable: cleanSqlIdentifier(fkMatch[2]),
            refCol: fkMatch[3],
          });
          continue;
        }
        const parsedCol = parseSqlColumnDef(clause);
        if (
          parsedCol &&
          !targetTable.node.fields.some(
            (f) =>
              normalizeIdentifier(f.name) ===
              normalizeIdentifier(parsedCol.field.name)
          )
        ) {
          targetTable.node.fields.push(parsedCol.field);
          if (parsedCol.fk) targetTable.foreignKeys.push(parsedCol.fk);
        }
      }
    }
  }

  return parsedTables;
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

function splitTsBodyMembers(body: string): string[] {
  const members: string[] = [];
  let current = "";
  let parenDepth = 0;
  let angleDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let escaped = false;

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    const prev = i > 0 ? body[i - 1] : "";

    if (inSingle || inDouble || inBacktick) {
      current += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (inSingle && ch === "'") {
        inSingle = false;
      } else if (inDouble && ch === '"') {
        inDouble = false;
      } else if (inBacktick && ch === "`") {
        inBacktick = false;
      }
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      current += ch;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      current += ch;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      current += ch;
      continue;
    }

    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === "<") angleDepth += 1;
    else if (ch === ">" && prev !== "=" && angleDepth > 0) angleDepth -= 1;

    const atTopLevel =
      parenDepth === 0 &&
      angleDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0;

    if (atTopLevel && (ch === ";" || ch === "," || ch === "\n" || ch === "\r")) {
      if (current.trim()) members.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim()) members.push(current.trim());
  return members;
}

function isTopLevelArrowType(typeExpr: string): boolean {
  let parenDepth = 0;
  let angleDepth = 0;
  let braceDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < typeExpr.length - 1; i += 1) {
    const ch = typeExpr[i];
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "{") braceDepth += 1;
    else if (ch === "}" && braceDepth > 0) braceDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;
    else if (ch === "<") angleDepth += 1;
    else if (ch === ">" && (i === 0 || typeExpr[i - 1] !== "=") && angleDepth > 0) {
      angleDepth -= 1;
    } else if (
      ch === "=" &&
      typeExpr[i + 1] === ">" &&
      parenDepth === 0 &&
      angleDepth === 0 &&
      braceDepth === 0 &&
      bracketDepth === 0
    ) {
      return true;
    }
  }
  return false;
}

function parseTsMemberDeclaration(
  member: string,
  strictTypeContext: boolean
): ArchField | null {
  const match =
    /^\s*(?:(readonly|public|private|protected)\s+)*([A-Za-z_][A-Za-z0-9_]*)\s*(\?)?\s*:\s*([\s\S]+?)\s*[;,]?\s*$/.exec(
      member
    );
  if (!match) return null;

  const hasModifier = Boolean(match[1]);
  const propName = match[2].trim();
  const optional = Boolean(match[3]);
  let propType = match[4].trim();

  if (
    NON_FIELD_KEYWORDS.has(propName.toLowerCase()) ||
    /^\s*['"]/.test(member) ||
    isTopLevelArrowType(propType)
  ) {
    return null;
  }

  // Outside explicit interface/type blocks, reject runtime object-literal expressions like `email: row.email` or `id: "1"`
  if (!strictTypeContext && !hasModifier) {
    const looksLikeRuntimeLiteral =
      /^['"`\d]/.test(propType) && !propType.includes("|");
    const looksLikeRuntimeExpr =
      /^[a-z_][A-Za-z0-9_]*\.[A-Za-z0-9_.]*$/.test(propType) ||
      /^[A-Za-z_][A-Za-z0-9_.]*\(/.test(propType);
    if (looksLikeRuntimeLiteral || looksLikeRuntimeExpr) {
      return null;
    }
  }

  // Handle TS class field with initializer e.g. `public id: string = ""`
  if (propType.includes("=")) {
    const eqIdx = propType.indexOf("=");
    if (eqIdx > 0 && propType[eqIdx + 1] !== ">") {
      propType = propType.slice(0, eqIdx).trim();
    }
  }

  const nullable = optional || /\|\s*(?:null|undefined)\b/.test(propType);
  const cleanedType =
    propType.replace(/\|\s*(?:null|undefined)\b/g, "").trim() || "unknown";

  return {
    name: propName,
    type: cleanedType,
    nullable,
  };
}

function extractCSharpAndTsFields(
  blockText: string,
  knownSqlColumns: Map<string, ArchField>
): ArchField[] {
  const fieldMap = new Map<string, ArchField>();
  const codeWithoutComments = stripCodeComments(blockText);

  // 1. C# properties: public Type PropName { get; set; }
  const csPropRegex =
    /(?:public|internal|protected|private)\s+(?:required\s+|virtual\s+|override\s+|readonly\s+)?([A-Za-z_][A-Za-z0-9_<>\[\].,\s]*\??)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{\s*get\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = csPropRegex.exec(codeWithoutComments)) !== null) {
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

  // 2. C# positional record parameters: record [class|struct] Foo([attr(...)] Guid Id, string? Email)
  const csRecordRegex =
    /\brecord(?:\s+(?:class|struct))?\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>]+>)?\s*\(/g;
  while ((m = csRecordRegex.exec(codeWithoutComments)) !== null) {
    const openParenIdx = csRecordRegex.lastIndex - 1;
    const group = extractBalancedGroup(
      codeWithoutComments,
      openParenIdx,
      "(",
      ")"
    );
    if (!group) continue;
    const params = splitTopLevelCommas(group.content);
    for (const p of params) {
      let rest = p.trim();
      while (rest.startsWith("[")) {
        const attrGroup = extractBalancedGroup(rest, 0, "[", "]");
        if (!attrGroup) break;
        rest = rest.slice(attrGroup.endIndex + 1).trim();
      }
      const pMatch =
        /^([A-Za-z_][A-Za-z0-9_<>\[\]?]*)\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(
          rest
        );
      if (!pMatch) continue;
      const rawType = pMatch[1].trim();
      const propName = pMatch[2].trim();
      addOrUpgradeField(fieldMap, {
        name: propName,
        type: rawType.replace(/\?$/, ""),
        nullable: rawType.endsWith("?"),
      });
    }
    csRecordRegex.lastIndex = group.endIndex + 1;
  }

  // 3a. TypeScript interface / type object literal bodies (supports nested generics & inline objects)
  const tsTypeBodyRegex =
    /\b(?:interface|type)\s+[A-Za-z_][A-Za-z0-9_]*(?:\s*<[^>]+>)?\s*(?:=\s*)?\{/g;
  while ((m = tsTypeBodyRegex.exec(codeWithoutComments)) !== null) {
    const openBraceIdx = tsTypeBodyRegex.lastIndex - 1;
    const group = extractBalancedGroup(
      codeWithoutComments,
      openBraceIdx,
      "{",
      "}"
    );
    if (!group) continue;
    for (const member of splitTsBodyMembers(group.content)) {
      const parsed = parseTsMemberDeclaration(member, true);
      if (parsed) addOrUpgradeField(fieldMap, parsed);
    }
    tsTypeBodyRegex.lastIndex = group.endIndex + 1;
  }

  // 3b. Line-level TypeScript class fields & simple annotations
  const lines = codeWithoutComments.split(/\r?\n/);
  for (const line of lines) {
    const parsed = parseTsMemberDeclaration(line, false);
    if (parsed) addOrUpgradeField(fieldMap, parsed);
  }

  // 4. Embedded SQL SELECT columns (also inspects original blockText so `// SELECT ...` hints work)
  const selectRegex = /\bSELECT\s+(?:DISTINCT\s+(?:ON\s*\([^)]*\)\s*)?)?([\s\S]+?)\s+FROM\s+/gi;
  while ((m = selectRegex.exec(blockText)) !== null) {
    const colsRaw = m[1].trim();
    if (colsRaw === "*") continue;
    const parts = splitTopLevelCommas(colsRaw, { trackAngles: false });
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

  // 5. Destructured or property access identifiers matching SQL columns (comment-free)
  for (const [normCol, sqlField] of knownSqlColumns.entries()) {
    const exactWordRegex = new RegExp(`\\b${escapeRegExp(sqlField.name)}\\b`);
    if (exactWordRegex.test(codeWithoutComments)) {
      addOrUpgradeField(fieldMap, {
        name: sqlField.name,
        type: sqlField.type,
        nullable: sqlField.nullable,
      });
      continue;
    }
    const identifierTokens =
      codeWithoutComments.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? [];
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
  const apiUrlRegex = /['"`](?:https?:\/\/[^'"`\s]+)?(\/api\/[A-Za-z0-9_\-/{}:.$]+)['"`]/gi;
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
  const normalized = route
    .toLowerCase()
    .replace(/\$\{[^}]+\}/g, ":param")
    .replace(/\{[^}]+\}/g, ":param")
    .replace(/\/:[a-z0-9_]+/gi, "/:param")
    .replace(/\/+$/, "");
  return normalized || "/";
}

function routesMatch(sr: string, dr: string): boolean {
  const sNorm = normalizeRouteStem(sr);
  const dNorm = normalizeRouteStem(dr);
  if (sNorm === "/" || dNorm === "/") {
    return sNorm === dNorm;
  }
  if (sNorm === "/:param" || dNorm === "/:param") {
    return false;
  }
  return (
    sNorm === dNorm ||
    sNorm.startsWith(`${dNorm}/`) ||
    dNorm.startsWith(`${sNorm}/`)
  );
}

function unwrapAvroType(avroType: unknown): { type: string; nullable: boolean } {
  if (typeof avroType === "string") {
    return { type: avroType, nullable: avroType === "null" };
  }
  if (Array.isArray(avroType)) {
    const nullable = avroType.some(
      (t) => t === "null" || (typeof t === "object" && t !== null && (t as { type?: unknown }).type === "null")
    );
    const nonNull = avroType.find(
      (t) => t !== "null" && !(typeof t === "object" && t !== null && (t as { type?: unknown }).type === "null")
    );
    const resolved = nonNull ? unwrapAvroType(nonNull) : { type: "unknown", nullable: true };
    return { type: resolved.type, nullable: nullable || resolved.nullable };
  }
  if (typeof avroType === "object" && avroType !== null) {
    const rec = avroType as Record<string, unknown>;
    if (typeof rec.logicalType === "string") {
      return { type: rec.logicalType, nullable: false };
    }
    if (typeof rec.type === "string") {
      return { type: rec.type, nullable: false };
    }
  }
  return { type: "unknown", nullable: false };
}

function parseJsonOrAvroSchemas(
  maskedText: string,
  originalText: string,
  coveredRanges: Array<{ start: number; end: number }>
): Array<{
  name: string;
  text: string;
  layer: NodeLayer;
  fileHint: string;
  label: string;
  fields: ArchField[];
}> {
  const found: Array<{
    name: string;
    text: string;
    layer: NodeLayer;
    fileHint: string;
    label: string;
    fields: ArchField[];
  }> = [];

  const isCovered = (idx: number): boolean =>
    coveredRanges.some((r) => idx >= r.start && idx <= r.end);

  let i = 0;
  while (i < maskedText.length) {
    if (maskedText[i] === "{" && !isCovered(i)) {
      const group = extractBalancedGroup(maskedText, i, "{", "}");
      if (group) {
        const rawJson = originalText.slice(i, group.endIndex + 1);
        try {
          const parsed = JSON.parse(rawJson) as Record<string, unknown>;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            if (
              parsed.type === "record" &&
              typeof parsed.name === "string" &&
              Array.isArray(parsed.fields)
            ) {
              const fields: ArchField[] = [];
              for (const f of parsed.fields) {
                if (f && typeof f === "object" && typeof (f as { name?: unknown }).name === "string") {
                  const rec = f as { name: string; type?: unknown };
                  const unwrapped = unwrapAvroType(rec.type);
                  fields.push({
                    name: rec.name,
                    type: unwrapped.type,
                    nullable: unwrapped.nullable,
                  });
                }
              }
              coveredRanges.push({ start: i, end: group.endIndex + 1 });
              found.push({
                name: parsed.name,
                text: rawJson,
                layer: "worker",
                label: `${parsed.name}.avsc`,
                fileHint: `schemas/events/${parsed.name}.avsc`,
                fields,
              });
              i = group.endIndex + 1;
              continue;
            }

            if (
              parsed.properties &&
              typeof parsed.properties === "object" &&
              !Array.isArray(parsed.properties)
            ) {
              const requiredSet = new Set(
                Array.isArray(parsed.required)
                  ? parsed.required.filter((r): r is string => typeof r === "string")
                  : []
              );
              const fields: ArchField[] = [];
              for (const [propName, propDef] of Object.entries(
                parsed.properties as Record<string, unknown>
              )) {
                const defObj =
                  propDef && typeof propDef === "object"
                    ? (propDef as Record<string, unknown>)
                    : {};
                const typeStr =
                  typeof defObj.format === "string"
                    ? defObj.format
                    : typeof defObj.type === "string"
                    ? defObj.type
                    : Array.isArray(defObj.type)
                    ? String(defObj.type.find((t) => t !== "null") ?? "unknown")
                    : "unknown";
                const nullable =
                  !requiredSet.has(propName) ||
                  (Array.isArray(defObj.type) && defObj.type.includes("null"));
                fields.push({ name: propName, type: typeStr, nullable });
              }
              const schemaName =
                typeof parsed.title === "string" && parsed.title.trim()
                  ? parsed.title.trim()
                  : typeof parsed.$id === "string" && parsed.$id.trim()
                  ? cleanSqlIdentifier(parsed.$id.split("/").pop() || "EventSchema").replace(/\.json$/i, "")
                  : "EventSchema";
              const isEvent = /\b(?:event|kafka|topic|stream|message|avro|command)\b/i.test(
                `${schemaName} ${rawJson}`
              );
              const layer: NodeLayer = isEvent ? "worker" : "api";
              coveredRanges.push({ start: i, end: group.endIndex + 1 });
              found.push({
                name: schemaName,
                text: rawJson,
                layer,
                label: `${schemaName}.schema.json`,
                fileHint: `schemas/${schemaName}.schema.json`,
                fields,
              });
              i = group.endIndex + 1;
              continue;
            }
          }
        } catch {
          // Not valid JSON; continue scanning
        }
      }
    }
    i += 1;
  }

  return found;
}

function findDeclBodyStart(text: string, startIndex: number): number {
  let parenDepth = 0;
  let angleDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inBacktick = false;
  let escaped = false;

  for (let i = startIndex; i < text.length; i += 1) {
    const ch = text[i];
    const prev = i > 0 ? text[i - 1] : "";

    if (inSingle || inDouble || inBacktick) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (inSingle && ch === "'") inSingle = false;
      else if (inDouble && ch === '"') inDouble = false;
      else if (inBacktick && ch === "`") inBacktick = false;
      continue;
    }

    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inBacktick = true;
      continue;
    }

    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "<") angleDepth += 1;
    else if (ch === ">" && prev !== "=" && angleDepth > 0) angleDepth -= 1;
    else if (parenDepth === 0 && angleDepth === 0 && (ch === "{" || ch === ";")) {
      return i;
    }
  }
  return -1;
}

interface ParsedBlockMeta {
  node: ArchNode;
  rawText: string;
  routes: string[];
  mentionedSqlTables: Set<string>;
  foreignKeys?: SqlForeignKeyRef[];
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

  const maskedBackend = maskCodeComments(backendCode);

  const rawBlocks: Array<{
    name: string;
    text: string;
    isDtoOnly: boolean;
    explicitLayer?: NodeLayer;
    explicitFields?: ArchField[];
    explicitLabel?: string;
    explicitFileHint?: string;
  }> = [];

  // Capture top-level class / record / interface / struct declarations (skipping commented-out declarations)
  const declRegex =
    /(?:^|\n)[ \t]*(?:\[(?:[^\[\]]|"[^"]*"|'[^']*')*\]\s*)*(?:(?:export|default|public|internal|private|protected|sealed|abstract|partial|static)\s+)*(class|record(?:\s+(?:class|struct))?|interface|struct)\s+([A-Za-z_][A-Za-z0-9_]*)/g;

  const coveredRanges: Array<{ start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = declRegex.exec(maskedBackend)) !== null) {
    const kind = m[1].toLowerCase().split(/\s+/)[0];
    const name = m[2];
    const declStart = m.index;
    const afterHeader = declRegex.lastIndex;

    const delimIndex = findDeclBodyStart(maskedBackend, afterHeader);
    if (delimIndex === -1) continue;

    let blockEnd = delimIndex + 1;
    if (maskedBackend[delimIndex] === "{") {
      const group = extractBalancedGroup(maskedBackend, delimIndex, "{", "}");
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
  while ((m = routeFnRegex.exec(maskedBackend)) !== null) {
    if (isCovered(m.index)) continue;
    const routePath = m[1];
    const openParen = maskedBackend.indexOf("(", m.index);
    const callGroup =
      openParen >= 0 ? extractBalancedGroup(maskedBackend, openParen, "(", ")") : null;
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
  while ((m = nextHandlerRegex.exec(maskedBackend)) !== null) {
    if (isCovered(m.index)) continue;
    const braceIdx = maskedBackend.indexOf("{", nextHandlerRegex.lastIndex);
    const group =
      braceIdx >= 0 ? extractBalancedGroup(maskedBackend, braceIdx, "{", "}") : null;
    const blockEnd = group ? group.endIndex + 1 : backendCode.length;
    const text = backendCode.slice(m.index, blockEnd).trim();
    coveredRanges.push({ start: m.index, end: blockEnd });
    const routes = extractRoutePaths(stripCodeComments(text));
    rawBlocks.push({
      name: routes[0] || `RouteHandler.${m[1]}`,
      text,
      isDtoOnly: false,
      explicitLayer: "api",
    });
  }

  // Capture standalone Avro / JSON Schema blocks
  const jsonSchemas = parseJsonOrAvroSchemas(
    maskedBackend,
    backendCode,
    coveredRanges
  );
  for (const schema of jsonSchemas) {
    rawBlocks.push({
      name: schema.name,
      text: schema.text,
      isDtoOnly: false,
      explicitLayer: schema.layer,
      explicitFields: schema.fields,
      explicitLabel: schema.label,
      explicitFileHint: schema.fileHint,
    });
  }

  // Fallback: raw snippet without formal class/route/schema blocks
  if (rawBlocks.length === 0) {
    const cleanSnippet = stripCodeComments(backendCode).trim();
    if (!cleanSnippet) return [];
    const routes = extractRoutePaths(cleanSnippet);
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
      const consumers = activeBlocks.filter((b) =>
        refRegex.test(stripCodeComments(b.text))
      );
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
    const commentFreeText = stripCodeComments(block.text);
    const controllerStem = block.name
      .replace(/Controller$/i, "")
      .toLowerCase();
    const resolvedBlockText = commentFreeText.replace(
      /\[controller\]/gi,
      controllerStem || "resource"
    );
    const routes = extractRoutePaths(resolvedBlockText);
    const isCSharp =
      /\b(?:namespace|Guid|decimal|IActionResult|ActionResult|Task<|BackgroundService|DbConnection)\b/.test(
        commentFreeText
      ) || /\{\s*get\s*;/.test(commentFreeText);

    let layer: NodeLayer = block.explicitLayer ?? "repository";
    if (!block.explicitLayer) {
      if (
        /\b(?:BackgroundService|IHostedService|Worker|Consumer|Kafka|RabbitMQ|EventHandler|ExecuteAsync|Queue|Subscribe)\b/i.test(
          `${block.name} ${commentFreeText}`
        )
      ) {
        layer = "worker";
      } else if (
        routes.length > 0 ||
        /\b(?:Controller|ControllerBase|ApiController|HttpGet|HttpPost|HttpPut|HttpDelete|HttpPatch|IActionResult|ActionResult|NextResponse|Response\.json|res\.json|Gateway)\b/i.test(
          `${block.name} ${commentFreeText}`
        )
      ) {
        layer = "api";
      } else {
        layer = "repository";
      }
    }

    const ext = isCSharp ? ".cs" : ".ts";
    const label =
      block.explicitLabel ??
      (block.name.startsWith("/")
        ? block.name
        : block.name.includes(".")
        ? block.name
        : `${block.name}${ext}`);

    const fileHint =
      block.explicitFileHint ??
      (block.name.startsWith("/")
        ? `src/api${block.name}/route${ext}`
        : layer === "worker"
        ? `src/workers/${label}`
        : layer === "api"
        ? `src/api/${label}`
        : `src/repositories/${label}`);

    const fields =
      block.explicitFields ?? extractCSharpAndTsFields(block.text, knownSqlColumns);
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
  if (!cleanCode.trim()) return [];

  // Extract React components
  const compRegex =
    /(?:^|\n)[ \t]*(?:export\s+(?:default\s+)?)?(?:(?:async\s+)?function\s+([A-Z][A-Za-z0-9_]*)\s*\(|const\s+([A-Z][A-Za-z0-9_]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:\([^)]*\)|[A-Za-z_][A-Za-z0-9_]*)\s*=>)/g;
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
      /\b(?:kafka|cdc|debezium|stream|event|queue|pubsub|avro|record)\b/i.test(
        textHint
      )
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
  const parsedSqlTables = parseSqlTables(sqlText, usedIds);
  const sqlNodes = parsedSqlTables.map((t) => t.node);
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
    ...parsedSqlTables.map((tbl) => ({
      node: tbl.node,
      rawText: "",
      routes: [],
      mentionedSqlTables: new Set<string>(),
      foreignKeys: tbl.foreignKeys,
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

  // 0. Database -> Database (Foreign Key dependencies: referenced parent -> referencing child)
  const dbMetaByNormName = new Map<string, ParsedBlockMeta>();
  for (const meta of allMetas) {
    if (meta.node.layer === "database") {
      dbMetaByNormName.set(normalizeIdentifier(meta.node.label), meta);
    }
  }
  for (const childMeta of allMetas) {
    if (childMeta.node.layer !== "database" || !childMeta.foreignKeys) continue;
    for (const fk of childMeta.foreignKeys) {
      const parentMeta = dbMetaByNormName.get(normalizeIdentifier(fk.targetTable));
      if (!parentMeta || parentMeta.node.id === childMeta.node.id) continue;
      addEdge(parentMeta, childMeta, [fk.refCol, fk.localCol]);
    }
  }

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
      const domainStem = srcStem.replace(/(?:Repository|Repo|Store|Service)$/i, "");
      const mentionsRepo = new RegExp(`\\b${escapeRegExp(srcStem)}\\b`, "i").test(
        dst.rawText
      );
      const stemMatch =
        domainStem.length >= 3 &&
        dst.node.label.toLowerCase().includes(singularize(domainStem));

      if (mentionsRepo || nonTrivial.length > 0 || (shared.length > 0 && stemMatch)) {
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
      const routeMatchesTable = dst.routes.some(
        (r) =>
          r.includes(src.node.label.toLowerCase()) ||
          r.includes(singularize(src.node.label))
      );

      if (
        mentionsTable ||
        nonTrivial.length > 0 ||
        (!hasRepositoryNodes && (routeMatchesTable || (shared.length > 0 && dst.node.label.toLowerCase().includes(singularize(src.node.label)))))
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
        dst.routes.some((dr) => routesMatch(sr, dr))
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
        const stemMatch = dst.node.label
          .toLowerCase()
          .includes(singularize(src.node.label.replace(/\.(cs|ts)$/i, "")));
        if (nonTrivial.length > 0 || (shared.length > 0 && stemMatch)) {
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
  if (/\b(uuid|uniqueidentifier|guid)\b/.test(t)) {
    return "uuid";
  }
  if (/\b(bool|boolean|bit)\b/.test(t)) {
    return "boolean";
  }
  if (
    /\b(timestamp|timestamptz|datetime|datetime2|smalldatetime|datetimeoffset|date|dateonly|time|timeonly)\b/.test(
      t
    )
  ) {
    return "datetime";
  }
  if (/\b(json|jsonb)\b/.test(t)) {
    return "json";
  }
  if (
    /\b(int|int2|int4|int8|int16|int32|int64|uint16|uint32|uint64|integer|smallint|tinyint|mediumint|bigint|long|short|ushort|ulong|byte|sbyte|serial|bigserial)\b/.test(
      t
    )
  ) {
    return "integer";
  }
  if (
    /\b(numeric|decimal|money|float|float4|float8|float32|float64|double|real|single|binary_float|binary_double|number)\b/.test(
      t
    )
  ) {
    return "decimal";
  }
  if (
    /\b(text|ntext|clob|varchar|varchar2|nvarchar|nvarchar2|char|nchar|character|string|citext|str)\b/.test(
      t
    )
  ) {
    return "string";
  }
  return "unknown";
}

function toCSharpType(sqlType: string): string {
  const cat = classifyTypeCategory(sqlType);
  switch (cat) {
    case "integer":
      return /\b(bigint|int8|long|int64|bigserial)\b/i.test(sqlType)
        ? "long"
        : "int";
    case "decimal":
      return /\b(float|float4|float8|double|real)\b/i.test(sqlType)
        ? "double"
        : "decimal";
    case "uuid":
      return "Guid";
    case "boolean":
      return "bool";
    case "datetime":
      return "DateTimeOffset";
    default:
      return "string";
  }
}

function toTsType(sqlType: string): string {
  const cat = classifyTypeCategory(sqlType);
  if (cat === "integer" || cat === "decimal") return "number";
  if (cat === "boolean") return "boolean";
  return "string";
}

function isNarrowingTypeChange(oldType: string, newType: string): boolean {
  const o = oldType.toLowerCase().trim();
  const n = newType.toLowerCase().trim();
  if (
    /\b(bigint|int8|long|int64)\b/.test(o) &&
    /\b(tinyint|smallint|int2|int4|int|integer|int16|int32|short|byte)\b/.test(n)
  ) {
    return true;
  }
  if (
    /\b(int|int4|int32|integer)\b/.test(o) &&
    /\b(tinyint|smallint|int2|int16|short|byte)\b/.test(n)
  ) {
    return true;
  }
  if (
    /\b(float8|float64|double|decimal|numeric)\b/.test(o) &&
    /\b(float4|float32|real|single|smallint|int|int2|int4|integer)\b/.test(n)
  ) {
    return true;
  }
  if (
    /\b(text|ntext|clob)\b/.test(o) &&
    /\b(varchar|nvarchar|char|nchar|varchar2|nvarchar2)\b/.test(n)
  ) {
    return true;
  }
  if (
    /\b(timestamptz|datetimeoffset|datetime|datetime2|timestamp)\b/.test(o) &&
    /\b(date|smalldatetime)\b/.test(n)
  ) {
    return true;
  }
  const oParams = /\(\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/.exec(o);
  const nParams = /\(\s*(\d+)(?:\s*,\s*(\d+))?\s*\)/.exec(n);
  if (oParams && nParams) {
    const oPrec = Number(oParams[1]);
    const nPrec = Number(nParams[1]);
    if (nPrec < oPrec) return true;
    const oScale = oParams[2] !== undefined ? Number(oParams[2]) : undefined;
    const nScale = nParams[2] !== undefined ? Number(nParams[2]) : undefined;
    if (
      oScale !== undefined &&
      nScale !== undefined &&
      nPrec === oPrec &&
      nScale < oScale
    ) {
      return true;
    }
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
    const csType = toCSharpType(newType);
    const oldCsType = toCSharpType(oldType);
    const tsType = toTsType(newType);

    return [
      {
        phase: "Phase 1: Expand",
        title: `Add '${expandCol}' (${newType}) & Dual-Write Trigger`,
        sqlOrCode: `-- 1. Non-blocking schema expansion on ${table}
ALTER TABLE ${table}
  ADD COLUMN IF NOT EXISTS ${expandCol} ${newType.toUpperCase()};

-- 2. Keep legacy '${field}' and '${expandCol}' synchronized on every insert/update
CREATE OR REPLACE FUNCTION fn_sync_${table}_${expandCol}()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.${field} IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.${field} IS DISTINCT FROM OLD.${field} OR NEW.${expandCol} IS NULL) THEN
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
public sealed record ${toPascalCase(table)}Row(Guid Id, ${csType} ${toPascalCase(expandCol)}, ${oldCsType} ${toPascalCase(field)});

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
    const csType = toCSharpType(oldType);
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
  IF TG_OP = 'UPDATE' AND NEW.${newCol} IS DISTINCT FROM OLD.${newCol} THEN
    NEW.${field} := NEW.${newCol};
  ELSIF TG_OP = 'UPDATE' AND NEW.${field} IS DISTINCT FROM OLD.${field} THEN
    NEW.${newCol} := NEW.${field};
  ELSIF NEW.${newCol} IS NULL AND NEW.${field} IS NOT NULL THEN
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
public sealed record PayloadDto(${csType} ${newCol}, ${csType}? ${field});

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
    const hasIdCol = targetNode.fields.some(
      (f) => normalizeIdentifier(f.name) === "id"
    );
    const rowIdExpr = hasIdCol ? "id::text" : "ctid::text";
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
      SELECT ctid, ${rowIdExpr} AS row_id, ${field}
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
  const csType = toCSharpType(oldType);
  const tsType = toTsType(oldType);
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
public required ${csType} ${field} { get; init; }

// 2. ASP.NET API Validation (${apiName})
[Required] public ${csType} ${field} { get; init; } = default!;

// 3. Frontend Form & TypeScript Type (${feName})
export interface StrictContract {
  ${field}: ${tsType}; // required non-null contract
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
  const normField = normalizeIdentifier(mutation.fieldName ?? "");

  if (!targetNode || !mutation.fieldName?.trim() || !normField) {
    const safeFieldName = mutation.fieldName?.trim() || "field";
    const fallbackField: ArchField = {
      name: safeFieldName,
      type: "unknown",
      nullable: true,
    };
    const dummyNode: ArchNode = targetNode ?? {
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
        { ...mutation, fieldName: safeFieldName },
        []
      ),
    };
  }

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
