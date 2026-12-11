#!/usr/bin/env node
/**
 * Cross-check with the apps: every route a frontend feature contract says the
 * apps call must be served by a contract here under the same route key, so a
 * route cannot be removed or renamed while the apps still call it.
 *
 * Both sides are generated indexes (`docs/features/index.json`), so neither
 * can be edited to agree. The frontend's is read from its `staging` branch.
 *
 * `FRONTEND_INDEX` overrides where the frontend's index is read from (a URL
 * or a file path), for a frontend change that is not on `staging` yet.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FRONTEND_INDEX_URL =
  'https://raw.githubusercontent.com/Salmon-HQ/salmon-wallet-frontend/staging/docs/features/index.json';

/** One finding per route key the apps call and no contract here serves. */
export function missingRoutes(frontendIndex, backendIndex) {
  const served = new Set(backendIndex.features.flatMap((feature) => feature.triggers));
  const callers = new Map();
  for (const feature of frontendIndex.features) {
    for (const route of feature.backendRoutes ?? []) {
      if (served.has(route)) continue;
      callers.set(route, [...(callers.get(route) ?? []), feature.id]);
    }
  }
  return [...callers.keys()]
    .sort()
    .map(
      (route) =>
        `${route}: the apps call it (${callers.get(route).join(', ')}) and no contract here serves it.`
    );
}

async function readFrontendIndex(source) {
  if (!/^https?:\/\//.test(source)) return JSON.parse(readFileSync(source, 'utf8'));
  const response = await fetch(source, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${source} answered ${response.status}`);
  return response.json();
}

async function main() {
  const backendIndex = JSON.parse(
    readFileSync(path.join(ROOT, 'docs/features/index.json'), 'utf8')
  );
  const source = process.env.FRONTEND_INDEX || FRONTEND_INDEX_URL;
  let frontendIndex;
  try {
    frontendIndex = await readFrontendIndex(source);
  } catch (error) {
    // Unreadable is a failure, not a pass: a check that cannot see the other
    // side has checked nothing.
    console.error(`frontend routes: could not read the frontend's index (${error.message}).`);
    process.exit(1);
  }
  const findings = missingRoutes(frontendIndex, backendIndex);
  for (const finding of findings) console.error(`frontend routes: ${finding}`);
  if (findings.length) {
    console.error(
      'Keep the route in a contract until the apps stop calling it (frontend first, then backend), or point FRONTEND_INDEX at the frontend branch that no longer calls it.'
    );
    process.exit(1);
  }
  const called = new Set(frontendIndex.features.flatMap((feature) => feature.backendRoutes ?? []));
  console.log(
    `frontend routes: no finding (the apps call ${called.size} routes, each served by a contract)`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
