import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const moduleCache = new Map();

/**
 * Resolves relative and `@/` TypeScript module specifiers to local `.ts` / `.tsx` files.
 */
function resolveLocalTsPath(specifier, fromDir) {
  let candidate;
  if (specifier.startsWith("@/")) {
    candidate = path.resolve(__dirname, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    candidate = path.resolve(fromDir, specifier);
  } else {
    return null;
  }

  const attempts = [
    candidate,
    `${candidate}.ts`,
    `${candidate}.tsx`,
    path.join(candidate, "index.ts"),
    path.join(candidate, "index.tsx"),
  ];

  for (const filePath of attempts) {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      return filePath;
    }
  }

  throw new Error(
    `Unable to resolve local TypeScript module '${specifier}' from '${fromDir}'`
  );
}

/**
 * Transpiles and executes a TypeScript module in-process using the local `typescript` compiler.
 */
function loadTsModule(tsFilePath) {
  const absPath = path.resolve(tsFilePath);
  if (moduleCache.has(absPath)) {
    return moduleCache.get(absPath).exports;
  }

  const source = fs.readFileSync(absPath, "utf8");
  const transpiled = ts.transpileModule(source, {
    fileName: absPath,
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      strict: true,
    },
  });

  if (transpiled.diagnostics && transpiled.diagnostics.length > 0) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(
      transpiled.diagnostics,
      {
        getCurrentDirectory: () => __dirname,
        getCanonicalFileName: (f) => f,
        getNewLine: () => "\n",
      }
    );
    throw new Error(`TypeScript transpile diagnostics in ${absPath}:\n${formatted}`);
  }

  const mod = { exports: {} };
  moduleCache.set(absPath, mod);

  const dir = path.dirname(absPath);
  const localRequire = (specifier) => {
    const resolvedTs = resolveLocalTsPath(specifier, dir);
    if (resolvedTs) {
      return loadTsModule(resolvedTs);
    }
    return require(specifier);
  };

  const wrapper = `(function (exports, require, module, __filename, __dirname) {\n${transpiled.outputText}\n})`;
  const compiledFn = vm.runInThisContext(wrapper, { filename: absPath });
  compiledFn(mod.exports, localRequire, mod, absPath, dir);

  return mod.exports;
}

function runVerification() {
  const presetsMod = loadTsModule(path.join(__dirname, "lib", "presets.ts"));
  const engineMod = loadTsModule(path.join(__dirname, "lib", "blastEngine.ts"));

  const { PRESETS } = presetsMod;
  const { simulateBlastRadius, parseCustomArtifactsToGraph } = engineMod;

  assert.ok(Array.isArray(PRESETS) && PRESETS.length >= 2, "Expected at least 2 architecture presets");
  assert.equal(typeof simulateBlastRadius, "function", "simulateBlastRadius must be a function");
  assert.equal(
    typeof parseCustomArtifactsToGraph,
    "function",
    "parseCustomArtifactsToGraph must be a function"
  );

  // Test 1a: OmniPay Core rename mutation on orders.total_amount
  const omnipay = PRESETS.find(
    (p) => p.id === "omnipay-core" || p.name.includes("OmniPay Core")
  );
  assert.ok(omnipay, "OmniPay Core preset must exist");

  const ordersNode = omnipay.nodes.find((n) => n.id === "orders" || n.label === "orders");
  assert.ok(ordersNode, "orders table node must exist in OmniPay Core");
  assert.ok(
    ordersNode.fields.some((f) => f.name === "total_amount"),
    "orders table must expose total_amount field"
  );

  const renameResult = simulateBlastRadius(omnipay.nodes, omnipay.edges, {
    targetNodeId: ordersNode.id,
    fieldName: "total_amount",
    operation: "rename",
    newValue: "total_amount_cents",
  });

  assert.ok(
    renameResult.riskScore > 50,
    `Expected rename riskScore > 50, got ${renameResult.riskScore}`
  );
  assert.ok(
    renameResult.totalBrokenNodes > 0,
    "Expected at least one BREAKING node on rename of orders.total_amount"
  );

  const breakingApiNodes = renameResult.impacted.filter(
    (item) => item.layer === "api" && item.severity === "BREAKING"
  );
  const breakingFrontendNodes = renameResult.impacted.filter(
    (item) => item.layer === "frontend" && item.severity === "BREAKING"
  );

  assert.ok(
    breakingApiNodes.length > 0,
    "Expected BREAKING alerts to propagate to api layer"
  );
  assert.ok(
    breakingFrontendNodes.length > 0,
    "Expected BREAKING alerts to propagate to frontend layer"
  );
  assert.equal(
    renameResult.migrationPlanSteps.length,
    4,
    `Expected 4 migration plan phases on rename, got ${renameResult.migrationPlanSteps.length}`
  );
  for (const step of renameResult.migrationPlanSteps) {
    assert.ok(step.phase && step.title && step.sqlOrCode, "Each migration step must be populated");
  }

  // Test 1b: OmniPay Core remove mutation on orders.total_amount
  const removeResult = simulateBlastRadius(omnipay.nodes, omnipay.edges, {
    targetNodeId: ordersNode.id,
    fieldName: "total_amount",
    operation: "remove",
  });

  assert.ok(
    removeResult.riskScore > 50,
    `Expected remove riskScore > 50, got ${removeResult.riskScore}`
  );
  assert.ok(
    removeResult.impacted.some((i) => i.layer === "api" && i.severity === "BREAKING"),
    "Expected remove mutation to produce BREAKING alert in api layer"
  );
  assert.ok(
    removeResult.impacted.some((i) => i.layer === "frontend" && i.severity === "BREAKING"),
    "Expected remove mutation to produce BREAKING alert in frontend layer"
  );
  assert.equal(
    removeResult.migrationPlanSteps.length,
    4,
    `Expected 4 migration plan phases on remove, got ${removeResult.migrationPlanSteps.length}`
  );

  // Test 2: Custom SQL + Backend API parser & graph linker
  const customSql = "CREATE TABLE users (id uuid, email text);";
  const customApi = `
app.get('/api/users', async (req, res) => {
  const result = await db.query('SELECT id, email FROM users');
  return res.json(result.rows);
});
`;

  const parsedSimple = parseCustomArtifactsToGraph(customSql, customApi, "");
  const usersDbNode = parsedSimple.nodes.find(
    (n) => n.layer === "database" && n.label.toLowerCase() === "users"
  );
  const apiNode = parsedSimple.nodes.find((n) => n.layer === "api");

  assert.ok(usersDbNode, "Expected database node 'users' from SQL DDL");
  assert.ok(apiNode, "Expected backend api node from /api/users snippet");
  assert.ok(
    usersDbNode.fields.some((f) => f.name === "email"),
    "Expected 'email' field extracted on users database node"
  );
  assert.ok(
    apiNode.fields.some((f) => f.name === "email"),
    "Expected 'email' field extracted on backend api node"
  );
  assert.ok(
    parsedSimple.edges.length >= 1,
    "Expected at least one edge linking SQL table and backend API node"
  );
  assert.ok(
    parsedSimple.edges.some(
      (e) =>
        e.source === usersDbNode.id &&
        e.target === apiNode.id &&
        e.contractFields.includes("email")
    ),
    "Expected edge from users table to /api/users carrying contract field 'email'"
  );

  // Test 3: End-to-end simulation on custom parsed 3-tier stack
  const customFrontend = `
export interface UserRow {
  id: string;
  email: string;
}
export function UsersPanel() {
  fetch('/api/users');
  return null;
}
`;
  const parsedFull = parseCustomArtifactsToGraph(customSql, customApi, customFrontend);
  const feNode = parsedFull.nodes.find((n) => n.layer === "frontend");
  const fullDbNode = parsedFull.nodes.find((n) => n.layer === "database");
  assert.ok(feNode && fullDbNode, "Expected frontend and database nodes in full custom parse");
  const customSim = simulateBlastRadius(parsedFull.nodes, parsedFull.edges, {
    targetNodeId: fullDbNode.id,
    fieldName: "email",
    operation: "remove",
  });
  assert.ok(
    customSim.impacted.some((i) => i.layer === "frontend" && i.severity === "BREAKING"),
    "Expected custom parsed stack simulation to cascade BREAKING alert to frontend"
  );

  console.log("[PASS] Synapse Blast-Radius Engine & Custom Parser Verified!");
}

try {
  runVerification();
  process.exit(0);
} catch (err) {
  console.error("[FAIL] Synapse verification failed:", err instanceof Error ? err.stack : err);
  process.exit(1);
}
