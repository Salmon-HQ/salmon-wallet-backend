#!/usr/bin/env node
/**
 * Three rules about where things live, each with a list of the places that
 * break it today. A list only shrinks: a new entry is a new violation, and an
 * entry that no longer applies fails here until it is deleted.
 *
 * 1. Layers. The flow is routes -> controllers -> services -> repositories /
 *    infrastructure, and resources shape the payload (AGENTS.md, "Repo
 *    shape"). A file never requires a layer above its own, a resource or a
 *    constant never requires the flow, and a controller reaches data sources
 *    through a service.
 * 2. Outbound calls. A file that opens a network client (axios, fetch, a
 *    Solana Connection, Umi) also goes through `providerCall` or
 *    `createBudgetedConnection`, which carry the budget, the breaker, the rate
 *    limit and the metrics (AGENTS.md, "Error responses").
 * 3. Public surface. Every route in `src/routes` is a path in
 *    `docs/openapi.yaml`, and every path there is a route.
 *
 * To fix a finding: move the code to the layer the message names, wrap the
 * call, or document the route. Add to a list only with the owner's agreement.
 *
 * ponytail: rule 2 judges a whole file, so a file with one wrapped call and
 * one bare call passes. Judge each call site if that ever hides a real one.
 *
 * Usage: node scripts/check-architecture.mjs
 */
import { existsSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { load } from 'js-yaml';

export const finding = (id, field, what, fix) => `${id} ${field}: ${what}\n  ${fix}`;
export const isMapping = (value) =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
export const isText = (value) => typeof value === 'string';

export const readYaml = (root, file) => {
  try {
    return { data: load(readFileSync(path.join(root, file), 'utf8')) };
  } catch (error) {
    return { error: error.message.split('\n')[0] };
  }
};

/** `rendered` maps a repository-relative file to the text it must hold. */
export const generatedFindings = (root, rendered, command, source) => {
  const regenerate = `Run ${command} and commit the result.`;
  const errors = [];
  for (const [file, text] of rendered) {
    const full = path.join(root, file);
    if (!existsSync(full)) errors.push(`generated: ${file} is missing.\n  ${regenerate}`);
    else if (readFileSync(full, 'utf8') !== text)
      errors.push(
        `generated: ${file} differs from what ${source}.\n  ${regenerate} Never edit a generated page by hand.`
      );
  }
  return errors;
};

const FORBIDDEN = {
  resources: ['services', 'repositories', 'infrastructure', 'controllers', 'routes'],
  constants: ['resources', 'services', 'repositories', 'infrastructure', 'controllers', 'routes'],
  repositories: ['services', 'controllers', 'routes'],
  infrastructure: ['services', 'controllers', 'routes'],
  services: ['controllers', 'routes'],
  controllers: ['repositories', 'infrastructure', 'routes'],
};

export const KNOWN_LAYER_DEBT = [
  'src/constants/networks.js -> src/infrastructure/triton-client.js',
  'src/controllers/shared/info-controller.js -> src/repositories/data-source.js',
  'src/controllers/solana/solana-account-controller.js -> src/infrastructure/cache/transaction-history-cache.js',
  'src/controllers/solana/solana-skr-controller.js -> src/infrastructure/cache/cache-helper.js',
  'src/repositories/solana/nft-metadata-repository.js -> src/services/shared/dapp-url-guard.js',
  'src/repositories/solana/solana-nft-repository.js -> src/services/solana/providers/index.js',
  'src/resources/bitcoin/bitcoin-transaction-resource.js -> src/services/shared/trustwallet-service.js',
  'src/resources/shared/resource-includes.js -> src/services/shared/scam-service.js',
  'src/resources/shared/resource-includes.js -> src/services/shared/trustwallet-service.js',
  'src/resources/solana/helius-transaction-resource.js -> src/services/solana/nft-image-override-service.js',
  'src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-image-override-service.js',
  'src/resources/solana/solana-nft-resource.js -> src/services/solana/nft-spam-detector.js',
  'src/resources/solana/solana-swap-build-resource.js -> src/services/shared/coingecko-service.js',
  'src/resources/solana/solana-swap-build-resource.js -> src/services/solana/solana-ft-service.js',
  'src/resources/solana/solana-transaction-resource.js -> src/services/solana/nft-image-override-service.js',
];

export const KNOWN_DIRECT_CLIENTS = [
  'src/analytics/sink.js',
  'src/jobs/handler.js',
  'src/repositories/solana/nft-metadata-repository.js',
  'src/services/shared/scam-service.js',
  'src/services/shared/trustwallet-service.js',
  'src/services/solana/burn-service.js',
  'src/services/solana/nft-transfer-service.js',
];

/** Routes with no path in docs/openapi.yaml yet. */
export const KNOWN_UNDOCUMENTED_ROUTES = [];

/** Paths in docs/openapi.yaml served by another Lambda function (the analytics ingest, `src/analytics/handler.js`), which `src/routes` does not mount. */
export const SERVED_ELSEWHERE = ['POST /v1/events'];

const CLIENT = /require\(\s*['"]axios['"]\s*\)|\bnew Connection\(|\bcreateUmi\(|\bfetch\(/;
const WRAPPED = /\bproviderCall\(|\bcreateBudgetedConnection\(/;
/** A file that opens a network client (axios, fetch, a Solana Connection, Umi) outside providerCall. */
export const opensBareClient = (source) => CLIENT.test(source) && !WRAPPED.test(source);

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== '__tests__' && entry.name !== '__mocks__') walk(full, out);
    } else if (entry.name.endsWith('.js') && !entry.name.endsWith('.spec.js')) {
      out.push(full);
    }
  }
  return out;
};

export const resolveModule = (from, request) => {
  const base = path.resolve(path.dirname(from), request);
  return [base, `${base}.js`, path.join(base, 'index.js')].find(
    (p) => existsSync(p) && p.endsWith('.js')
  );
};

/** The same list checked both ways: nothing new, nothing stale. */
export const againstList = (
  found,
  known,
  label,
  fix,
  listFile = 'scripts/check-architecture.mjs'
) => {
  const errors = [];
  for (const item of found) {
    if (!known.includes(item)) errors.push(`${label}: ${item}\n  ${fix}`);
  }
  for (const item of known) {
    if (!found.includes(item))
      errors.push(`${label}: "${item}" is fixed. Delete it from the list in ${listFile}.`);
  }
  return errors;
};

export const layerEdges = (root) => {
  const src = path.join(root, 'src');
  const rel = (file) => path.relative(root, file).split(path.sep).join('/');
  const layerOf = (file) => path.relative(src, file).split(path.sep)[0];
  const edges = new Set();
  for (const file of walk(src)) {
    const banned = FORBIDDEN[layerOf(file)];
    if (!banned) continue;
    for (const match of readFileSync(file, 'utf8').matchAll(
      /require\(\s*['"](\.[^'"]+)['"]\s*\)/g
    )) {
      const target = resolveModule(file, match[1]);
      if (target && banned.includes(layerOf(target))) edges.add(`${rel(file)} -> ${rel(target)}`);
    }
  }
  return [...edges].sort();
};

export const directClients = (root) =>
  walk(path.join(root, 'src'))
    .filter((file) => opensBareClient(readFileSync(file, 'utf8')))
    .map((file) => path.relative(root, file).split(path.sep).join('/'))
    .sort();

const routeKey = (method, route) => {
  const clean = route
    .replace(/\/+/g, '/')
    .replace(/(.)\/$/, '$1')
    .replace(/:(\w+)/g, '{$1}');
  return `${method.toUpperCase()} ${clean}`;
};

/** `GET /v1/x/{a}` and `GET /v1/x/{b}` are the same route: parameter names are not part of the match. */
export const shape = (key) => key.replace(/\{\w+\}/g, '{}');

/** The text of the call that starts at `start`, up to its matching closing parenthesis. */
const callText = (source, start) => {
  let depth = 0;
  for (let i = source.indexOf('(', start); i < source.length; i += 1) {
    if (source[i] === '(') depth += 1;
    else if (source[i] === ')' && (depth -= 1) === 0) return source.slice(start, i + 1);
  }
  return source.slice(start);
};

/** Every route with the file that declares it and the text of its `router.<method>(…)` call. */
export const routeTable = (root, chains) => {
  const src = path.join(root, 'src');
  const rel = (file) => path.relative(root, file).split(path.sep).join('/');
  const table = [];
  const visit = (file, prefix) => {
    const source = readFileSync(file, 'utf8');
    // A path written as a template (`/${networkPath()}/account`) interpolates a parameter.
    for (const m of source.matchAll(
      /\b(?:router|app)\.(get|post|put|patch|delete)\(\s*(['"`])((?:(?!\2).)*)\2/g
    )) {
      table.push({
        key: routeKey(m[1], `${prefix}${m[3].replace(/\$\{[^}]*\}/g, ':param')}`),
        file: rel(file),
        statement: callText(source, m.index),
      });
    }
    for (const m of source.matchAll(
      /\b(?:router|app)\.use\(\s*['"]([^'"]*)['"]\s*,[^;]*?require\(\s*['"](\.[^'"]+)['"]\s*\)/gs
    )) {
      const target = resolveModule(file, m[2]);
      if (target) visit(target, `${prefix}${m[1]}`);
    }
  };
  visit(path.join(src, 'index.js'), '');
  for (const chain of chains) {
    const index = path.join(src, 'routes', chain, 'index.js');
    if (existsSync(index)) visit(index, `/v1/${chain}-{env}`);
  }
  return table;
};

export const codeRoutes = (root, chains) =>
  [...new Set(routeTable(root, chains).map((route) => route.key))].sort();

export const documentedRoutes = (root) => {
  const doc = load(readFileSync(path.join(root, 'docs', 'openapi.yaml'), 'utf8'));
  return Object.entries(doc.paths ?? {})
    .flatMap(([route, item]) =>
      METHODS.filter((method) => item[method]).map((method) => routeKey(method, route))
    )
    .sort();
};

export const check = (root, chains, lists = {}) => {
  const {
    layerDebt = KNOWN_LAYER_DEBT,
    clients = KNOWN_DIRECT_CLIENTS,
    undocumented = KNOWN_UNDOCUMENTED_ROUTES,
    elsewhere = SERVED_ELSEWHERE,
  } = lists;
  const inCode = codeRoutes(root, chains);
  const inDoc = documentedRoutes(root);
  const codeShapes = inCode.map(shape);
  const docShapes = inDoc.map(shape);
  return [
    ...againstList(
      layerEdges(root),
      layerDebt,
      'layers',
      'A file never requires a layer above its own. Move the logic down, or pass the value in from the caller.'
    ),
    ...againstList(
      directClients(root),
      clients,
      'outbound',
      'This file opens a network client outside providerCall. Wrap the call in providerCall (src/infrastructure/providers/provider-client.js) with a profile from profiles.js.'
    ),
    ...againstList(
      inCode.filter((route) => !docShapes.includes(shape(route))),
      undocumented,
      'undocumented route',
      'Add the path to docs/openapi.yaml: it is the public description the website publishes.'
    ),
    ...againstList(
      inDoc.filter((route) => !codeShapes.includes(shape(route))),
      elsewhere,
      'documented path with no route',
      'docs/openapi.yaml describes a path src/routes does not serve. Remove it, or fix the path.'
    ),
  ];
};

// A symlink to this file runs it too.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const { BLOCKCHAINS } = createRequire(import.meta.url)(
    path.join(root, 'src', 'constants', 'blockchains.js')
  );
  const errors = check(root, BLOCKCHAINS);
  if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`\narchitecture: ${errors.length} finding(s).`);
    process.exit(1);
  }
  console.log(
    `architecture: no new finding (${KNOWN_LAYER_DEBT.length} layer, ${KNOWN_DIRECT_CLIENTS.length} outbound and ${KNOWN_UNDOCUMENTED_ROUTES.length} undocumented-route entries left to fix)`
  );
}
