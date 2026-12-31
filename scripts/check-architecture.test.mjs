import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { dump, load } from 'js-yaml';

import {
  check,
  freshness,
  grownLists,
  loadBlueprint,
  renderRules,
  summaryLine,
} from './check-architecture.mjs';

const OPENAPI = (paths) =>
  `openapi: 3.0.3\npaths:\n${Object.entries(paths)
    .map(([route, method]) => `  ${route}:\n    ${method}:\n      summary: x\n`)
    .join('')}`;

/** data-model.md "Full blueprint" with every exception list empty and no outside folder. */
const BLUEPRINT = {
  version: 1,
  files: {
    roots: ['src'],
    extensions: ['.js'],
    skip: { folders: ['__tests__', '__mocks__'], endings: ['.spec.js'] },
  },
  areas: {
    routes: { path: 'src/routes', purpose: 'wires paths and middlewares' },
    controllers: { path: 'src/controllers', purpose: 'translates HTTP input/output' },
    services: { path: 'src/services', purpose: 'owns business flow and orchestration' },
    repositories: {
      path: 'src/repositories',
      purpose: 'talks to data sources or external providers',
    },
    infrastructure: {
      path: 'src/infrastructure',
      purpose: 'holds the shared technical clients for data sources and external providers',
    },
    resources: { path: 'src/resources', purpose: 'shapes public API payloads' },
    constants: { path: 'src/constants', purpose: 'holds shared static data' },
  },
  outside: [],
  rules: [
    {
      id: 'layers',
      kind: 'imports',
      label: 'layers',
      statement:
        'A file never requires a layer above its own, a resource or a constant never requires the flow, and a controller reaches data sources through a service.',
      fix: 'A file never requires a layer above its own. Move the logic down, or pass the value in from the caller.',
      flow: ['routes', 'controllers', 'services', ['repositories', 'infrastructure']],
      bans: [
        { from: 'controllers', to: ['repositories', 'infrastructure'] },
        {
          from: 'resources',
          to: ['routes', 'controllers', 'services', 'repositories', 'infrastructure'],
        },
        {
          from: 'constants',
          to: ['routes', 'controllers', 'services', 'repositories', 'infrastructure', 'resources'],
        },
      ],
      exceptionsNote: 'Requires that break the rule today.',
      exceptions: [],
    },
    {
      id: 'outbound',
      kind: 'text',
      label: 'outbound',
      statement:
        'A file that opens a network client (axios, fetch, a Solana Connection, Umi) also goes through `providerCall` or `createBudgetedConnection`, which carry the budget, the breaker, the rate limit and the metrics.',
      fix: 'This file opens a network client outside providerCall. Wrap the call in providerCall (src/infrastructure/providers/provider-client.js) with a profile from profiles.js.',
      match: [
        {
          pattern: `require\\(\\s*['"]axios['"]\\s*\\)`,
          matches: "const http = require('axios');",
          doesNotMatch: "const retry = require('axios-retry');",
        },
        {
          pattern: '\\bnew Connection\\(',
          matches: 'const connection = new Connection(url);',
          doesNotMatch: 'const pool = new ConnectionPool(url);',
        },
        {
          pattern: '\\bcreateUmi\\(',
          matches: 'const umi = createUmi(url);',
          doesNotMatch: 'const umi = recreateUmi(url);',
        },
        {
          pattern: '\\bfetch\\(',
          matches: 'const response = await fetch(url);',
          doesNotMatch: 'prefetch(url);',
        },
      ],
      unless: [
        {
          pattern: '\\bproviderCall\\(',
          matches: "providerCall('rates', () => http.get(url));",
          doesNotMatch: 'const call = providerCalls[name];',
        },
        {
          pattern: '\\bcreateBudgetedConnection\\(',
          matches: 'const connection = createBudgetedConnection(url);',
          doesNotMatch: 'const connection = createConnection(url);',
        },
      ],
      exceptionsNote: 'Files that open a network client outside providerCall today.',
      exceptions: [],
    },
    {
      id: 'undocumentedRoutes',
      kind: 'custom',
      label: 'undocumented route',
      statement: 'Every route in `src/routes` is a path in `docs/openapi.yaml`.',
      fix: 'Add the path to docs/openapi.yaml: it is the public description the website publishes.',
      finder: 'undocumentedRoutes',
      exceptionsNote: 'Routes with no path in docs/openapi.yaml yet.',
      exceptions: [],
    },
    {
      id: 'pathsWithNoRoute',
      kind: 'custom',
      label: 'documented path with no route',
      statement: 'Every path in `docs/openapi.yaml` is a route in `src/routes`.',
      fix: 'docs/openapi.yaml describes a path src/routes does not serve. Remove it, or fix the path.',
      finder: 'pathsWithNoRoute',
      exceptionsNote:
        'Paths in docs/openapi.yaml served by another Lambda function (the analytics ingest, `src/analytics/handler.js`), which `src/routes` does not mount.',
      exceptions: [],
    },
  ],
};

const copy = (blueprint = BLUEPRINT) => JSON.parse(JSON.stringify(blueprint));
const ruleOf = (blueprint, id) => blueprint.rules.find((rule) => rule.id === id);

/** A copy of `BLUEPRINT` with the fields of rule `id` replaced by `change`. */
const withRule = (id, change) => {
  const blueprint = copy();
  Object.assign(ruleOf(blueprint, id), change);
  return blueprint;
};

let root;
afterEach(() => root && rmSync(root, { recursive: true, force: true }));

/**
 * A repo with one documented route and `blueprint` as its architecture.yaml; `files` adds to it
 * or replaces a file. Each area gets a placeholder file and each outside folder exists, so a
 * valid blueprint passes its folder checks; a malformed area or outside list is skipped.
 */
const repo = (files = {}, blueprint = BLUEPRINT) => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = mkdtempSync(path.join(tmpdir(), 'arch-'));
  const all = {
    'src/index.js': "app.use('/v1', require('./routes/shared/thing-router'));\n",
    'src/routes/shared/thing-router.js': "router.get('/thing/:id', safe(controller.show));\n",
    'docs/openapi.yaml': OPENAPI({ '/v1/thing/{thingId}': 'get' }),
    'architecture.yaml': dump(blueprint),
    ...files,
  };
  for (const area of Object.values(blueprint.areas ?? {})) {
    if (area && typeof area.path === 'string')
      all[`${area.path}/placeholder.js`] ??= 'module.exports = {};\n';
  }
  for (const [file, content] of Object.entries(all)) {
    mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  if (Array.isArray(blueprint.outside)) {
    for (const item of blueprint.outside) {
      if (item && typeof item.path === 'string')
        mkdirSync(path.join(root, item.path), { recursive: true });
    }
  }
  return root;
};

test('a repo that obeys the three rules has no finding', () => {
  assert.deepEqual(check(repo(), []), []);
});

test('a resource that requires a service is a layer finding', () => {
  const files = {
    'src/services/solana/price-service.js': 'module.exports = {};\n',
    'src/resources/solana/token-resource.js':
      "const price = require('../../services/solana/price-service');\n",
  };
  const [error, ...rest] = check(repo(files), []);
  assert.match(
    error,
    /^layers: src\/resources\/solana\/token-resource\.js -> src\/services\/solana\/price-service\.js/
  );
  assert.deepEqual(rest, []);
});

test('a service that requires a repository is the allowed direction', () => {
  const files = {
    'src/repositories/solana/price-repository.js': 'module.exports = {};\n',
    'src/services/solana/price-service.js':
      "require('../../repositories/solana/price-repository');\n",
  };
  assert.deepEqual(check(repo(files), []), []);
});

test('a listed layer edge passes, and fails once the code no longer has it', () => {
  const edge = 'src/controllers/a-controller.js -> src/repositories/a-repository.js';
  const files = {
    'src/repositories/a-repository.js': 'module.exports = {};\n',
    'src/controllers/a-controller.js': "require('../repositories/a-repository');\n",
  };
  const listed = withRule('layers', { exceptions: [edge] });
  assert.deepEqual(check(repo(files, listed), []), []);

  const [error] = check(repo({}, listed), []);
  assert.match(error, /is fixed\. Delete it from the list in architecture\.yaml\./);
});

test('a file that opens a client without providerCall is an outbound finding', () => {
  const bare = {
    'src/services/shared/rates-service.js': "const http = require('axios');\nhttp.get(url);\n",
  };
  const [error] = check(repo(bare), []);
  assert.match(error, /^outbound: src\/services\/shared\/rates-service\.js/);

  const wrapped = {
    'src/services/shared/rates-service.js':
      "const http = require('axios');\nproviderCall('rates', () => http.get(url));\n",
  };
  assert.deepEqual(check(repo(wrapped), []), []);
});

test('a route with no path in openapi.yaml is a finding, through nested mounts and template paths', () => {
  const files = {
    'src/routes/solana/index.js': "router.use('/account', require('./solana-account-router'));\n",
    'src/routes/solana/solana-account-router.js':
      "router.get('/:address/stakes', safe(c.stakes));\nrouter.post(\n  `/${networkPath()}/burn`,\n  safe(c.burn)\n);\n",
    'docs/openapi.yaml': OPENAPI({
      '/v1/thing/{thingId}': 'get',
      '/v1/solana-{env}/account/{networkId}/burn': 'post',
    }),
  };
  const errors = check(repo(files), ['solana']);
  assert.equal(errors.length, 1);
  assert.match(
    errors[0],
    /^undocumented route: GET \/v1\/solana-\{env\}\/account\/\{address\}\/stakes/
  );
});

test('a path in openapi.yaml with no route is a finding unless another function serves it', () => {
  const files = {
    'docs/openapi.yaml': OPENAPI({ '/v1/thing/{thingId}': 'get', '/v1/events': 'post' }),
  };
  const [error] = check(repo(files), []);
  assert.match(error, /^documented path with no route: POST \/v1\/events/);
  const elsewhere = withRule('pathsWithNoRoute', { exceptions: ['POST /v1/events'] });
  assert.deepEqual(check(repo(files, elsewhere), []), []);
});

const DOOR = {
  entry: 'src/resources/a-resource.js -> src/services/a-service.js',
  why: 'The one file that loads related data on request.',
};
const DOOR_FILES = {
  'src/services/a-service.js': 'module.exports = {};\n',
  'src/resources/a-resource.js': "require('../services/a-service');\n",
};

test('an allowed entry passes, fails once the code no longer has it, and is not counted as left to fix', () => {
  const allowed = withRule('layers', { allowed: [DOOR], exceptions: ['a -> b'] });
  assert.deepEqual(check(repo(DOOR_FILES, withRule('layers', { allowed: [DOOR] })), []), []);

  const [error] = check(repo({}, withRule('layers', { allowed: [DOOR] })), []);
  assert.match(error, /is fixed\. Delete it from the list in architecture\.yaml\./);
  assert.ok(summaryLine(allowed).includes('(1 layers,'));
});

test('the page lists what is allowed by design with its reason', () => {
  assert.ok(!renderRules(BLUEPRINT).includes('Allowed by design'));
  const page = renderRules(withRule('layers', { allowed: [DOOR] }));
  assert.ok(page.includes('Allowed by design (1)'));
  assert.ok(page.split('\n').some((line) => line.includes(DOOR.entry) && line.includes(DOOR.why)));
});

test('format: an allowed entry needs its reason, once, and outside the exceptions', () => {
  const errorsOf = (change) => loadBlueprint(repo({}, withRule('layers', change))).errors;
  const start = 'architecture.yaml rules.layers.allowed';
  assert.ok(errorsOf({ allowed: [{ entry: DOOR.entry }] })[0].startsWith(start));
  assert.ok(errorsOf({ allowed: [DOOR.entry] })[0].startsWith(start));
  assert.ok(errorsOf({ allowed: [DOOR, DOOR] })[0].startsWith(start));
  assert.ok(errorsOf({ allowed: [DOOR], exceptions: [DOOR.entry] })[0].startsWith(start));
  assert.ok(errorsOf({ allowed: [{ ...DOOR, why: 'one\ntwo' }] })[0].startsWith(start));
  assert.ok(errorsOf({ allowed: [{ ...DOOR, why: ' ' }] })[0].startsWith(start));
});

const NAMES = {
  id: 'names',
  kind: 'names',
  label: 'name',
  statement: "A file's ending names its area.",
  fix: 'Rename the file, or move it to the area its ending names.',
  endings: { controllers: '-controller', services: '-service', resources: '-resource' },
  every: ['controllers', 'resources'],
  free: ['index', 'placeholder'],
  exceptionsNote: 'Files named another way today.',
  exceptions: [],
};
const withNames = (change = {}) => {
  const blueprint = copy();
  blueprint.rules.push({ ...NAMES, ...change });
  return blueprint;
};

test('names: a file in an area where every file carries the ending, named another way, is a finding', () => {
  const files = { 'src/controllers/solana/token.js': 'module.exports = {};\n' };
  assert.deepEqual(check(repo(files, withNames()), []), [
    `name: src/controllers/solana/token.js\n  ${NAMES.fix}`,
  ]);
});

test("names: a file that carries another area's ending is a finding", () => {
  const files = { 'src/services/solana/token-controller.js': 'module.exports = {};\n' };
  const [error, ...rest] = check(repo(files, withNames()), []);
  assert.match(error, /^name: src\/services\/solana\/token-controller\.js/);
  assert.deepEqual(rest, []);
});

test('names: the ending in its area, a free name, and any other name where not every file carries one all pass', () => {
  const files = {
    'src/controllers/solana/token-controller.js': 'module.exports = {};\n',
    'src/controllers/index.js': 'module.exports = {};\n',
    'src/services/solana/token-service.js': 'module.exports = {};\n',
    'src/services/solana/page-size.js': 'module.exports = {};\n',
    'src/services/controller.js': 'module.exports = {};\n',
  };
  assert.deepEqual(check(repo(files, withNames()), []), []);
});

test('names: a listed file passes, and fails once it is renamed', () => {
  const listed = withNames({ exceptions: ['src/resources/content-urls.js'] });
  const files = { 'src/resources/content-urls.js': 'module.exports = {};\n' };
  assert.deepEqual(check(repo(files, listed), []), []);
  assert.match(check(repo({}, listed), [])[0], /is fixed\. Delete it from the list/);
});

test('names format: endings and every name areas, and an ending is text that is not empty', () => {
  const errorsOf = (change) => loadBlueprint(repo({}, withNames(change))).errors;
  const starts = (errors, start) => assert.ok(errors[0]?.startsWith(start), errors.join('\n'));
  starts(errorsOf({ endings: { nowhere: '-x' } }), 'architecture.yaml rules.names.endings');
  starts(errorsOf({ endings: { services: '' } }), 'architecture.yaml rules.names.endings');
  starts(errorsOf({ endings: { services: 7 } }), 'architecture.yaml rules.names.endings');
  starts(errorsOf({ endings: {} }), 'architecture.yaml rules.names.endings');
  starts(errorsOf({ every: ['routes'] }), 'architecture.yaml rules.names.every');
  starts(errorsOf({ every: 'controllers' }), 'architecture.yaml rules.names.every');
  starts(errorsOf({ free: [7] }), 'architecture.yaml rules.names.free');
  starts(errorsOf({ free: [''] }), 'architecture.yaml rules.names.free');
  starts(errorsOf({ free: ['index', 'index'] }), 'architecture.yaml rules.names.free');
  starts(
    errorsOf({ every: ['controllers', 'controllers'] }),
    'architecture.yaml rules.names.every'
  );
  starts(errorsOf({ endings: null }), 'architecture.yaml rules.names.endings');
  starts(
    errorsOf({ endings: { services: ' -service' } }),
    'architecture.yaml rules.names.endings.services'
  );
  starts(
    errorsOf({ endings: { services: '-a`b' } }),
    'architecture.yaml rules.names.endings.services'
  );
  starts(errorsOf({ sizes: 1 }), 'architecture.yaml rules.names');
  const missing = withNames();
  delete ruleOf(missing, 'names').endings;
  starts(loadBlueprint(repo({}, missing)).errors, 'architecture.yaml rules.names');
});

test('names format: an ending another ending ends with is refused, the same ending twice included', () => {
  const errorsOf = (endings) =>
    loadBlueprint(repo({}, withNames({ endings, every: [] }))).errors.join('\n');
  assert.match(
    errorsOf({ services: '-service', resources: '-data-service' }),
    /^architecture\.yaml rules\.names\.endings\.services: is also how the ending of resources ends/
  );
  assert.match(
    errorsOf({ services: '-x', resources: '-x' }),
    /rules\.names\.endings\.services:[^]*rules\.names\.endings\.resources:/
  );
});

test('names: a free name still may not carry the ending of another area', () => {
  const files = { 'src/services/a-controller.js': 'module.exports = {};\n' };
  const [error] = check(
    repo(files, withNames({ free: ['index', 'placeholder', 'a-controller'] })),
    []
  );
  assert.match(error, /^name: src\/services\/a-controller\.js/);
});

test('names: the name is the file name without the longest extension the rules read', () => {
  for (const extensions of [
    ['.js', '.d.js'],
    ['.d.js', '.js'],
  ]) {
    const blueprint = withNames();
    blueprint.files.extensions = extensions;
    const files = {
      'src/controllers/a-controller.d.js': 'module.exports = {};\n',
      'src/controllers/b-controller.test.js': 'module.exports = {};\n',
    };
    assert.deepEqual(check(repo(files, blueprint), []), [
      `name: src/controllers/b-controller.test.js\n  ${NAMES.fix}`,
    ]);
  }
});

test('names: a file in an area nested in another belongs to both', () => {
  const blueprint = withNames({ endings: { services: '-service', shared: '-shared' }, every: [] });
  blueprint.areas.shared = { path: 'src/services/shared', purpose: 'x' };
  const files = {
    'src/services/shared/a-service.js': 'module.exports = {};\n',
    'src/services/shared/placeholder.js': 'module.exports = {};\n',
    'src/services/b-shared.js': 'module.exports = {};\n',
  };
  assert.deepEqual(check(repo(files, blueprint), []), [
    `name: src/services/b-shared.js\n  ${NAMES.fix}`,
  ]);
});

test('names: the page says which ending each area has and where every file carries it', () => {
  const page = renderRules(withNames());
  assert.ok(page.includes('| `controllers` | `-controller` | yes |'));
  assert.ok(page.includes('| `services` | `-service` | no |'));
  assert.ok(
    page.includes('Names that need no ending where every file carries one: `index`, `placeholder`.')
  );
});

/** Exactly one blueprint finding, starting `start`, with its fix on a second line. */
const oneFinding = (errors, start, message) => {
  assert.equal(errors.length, 1, `${message ?? start}:\n${errors.join('\n')}`);
  assert.ok(errors[0].startsWith(start), `${message ?? start}: ${errors[0]}`);
  assert.match(errors[0].split('\n')[1] ?? '', /^ {2}\S/, message ?? start);
};

const withArea = (name, area) => {
  const blueprint = copy();
  blueprint.areas[name] = area;
  return blueprint;
};

test('FR-008 file missing: no architecture.yaml is a file finding', () => {
  const root = repo();
  rmSync(path.join(root, 'architecture.yaml'));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml file:');
});

test('FR-008 not valid YAML: a file finding', () => {
  const root = repo();
  writeFileSync(path.join(root, 'architecture.yaml'), 'version: [1\n');
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml file:');
});

test('FR-008 version other than 1: a version finding', () => {
  const root = repo({}, { ...copy(), version: 2 });
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml version:');
});

test("FR-008 an area's path not a folder: an areas.<name>.path finding", () => {
  const root = repo({}, withArea('ghost', { path: 'src/ghost', purpose: 'x' }));
  rmSync(path.join(root, 'src/ghost'), { recursive: true, force: true });
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml areas.ghost.path:');
});

test("FR-008 an area's path holding no file the rules read: an areas.<name>.path finding", () => {
  const root = repo(
    { 'src/empty/__tests__/x.spec.js': 'module.exports = {};\n' },
    withArea('empty', { path: 'src/empty', purpose: 'x' })
  );
  rmSync(path.join(root, 'src/empty/placeholder.js'));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml areas.empty.path:');
});

test('FR-008 a duplicated exception entry: a rules.<id>.exceptions finding', () => {
  const edge = 'src/controllers/a.js -> src/repositories/b.js';
  const root = repo({}, withRule('layers', { exceptions: [edge, edge] }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.layers.exceptions:');
});

test('FR-008 a pattern that does not compile: a rules.<id>.match[<n>] finding', () => {
  const match = [{ pattern: '(', matches: 'x', doesNotMatch: 'y' }];
  const root = repo({}, withRule('outbound', { match }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.outbound.match[0]:');
});

test('FR-008 a pattern that is not text: a rules.<id>.match[<n>] finding', () => {
  const match = [{ pattern: 5, matches: '5', doesNotMatch: 'x' }];
  const root = repo({}, withRule('outbound', { match }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.outbound.match[0]:');
});

test('FR-008 an example the pattern does not hold: a rules.<id>.match[<n>] finding', () => {
  const match = [{ pattern: 'axios', matches: 'fetch(url)', doesNotMatch: 'x' }];
  const root = repo({}, withRule('outbound', { match }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.outbound.match[0]:');
});

test('FR-008 a folder under the root that is not covered: an outside finding', () => {
  const root = repo({ 'src/extra/a.js': 'module.exports = {};\n' });
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml outside:');
});

test('FR-008 an outside path not a folder (a stale entry): an outside[<n>] finding', () => {
  const blueprint = { ...copy(), outside: [{ path: 'src/gone', reason: 'x' }] };
  const root = repo({}, blueprint);
  rmSync(path.join(root, 'src/gone'), { recursive: true, force: true });
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml outside[0]:');
});

test('FR-008 a key the kind does not have (a misspelt key): a rules.<id> finding', () => {
  const root = repo({}, withRule('layers', { exceptionNote: 'x' }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.layers:');
});

/** Every finding starts `start`, and there is at least one. */
const allFindings = (errors, start) => {
  assert.ok(errors.length > 0, `no finding starting ${start}`);
  for (const error of errors) assert.ok(error.startsWith(start), error);
};

test('format: an empty flow is a rules.<id>.flow finding', () => {
  const root = repo({}, withRule('layers', { flow: [] }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.layers.flow:');
});

test('format: an empty bans list is a rules.<id>.bans finding', () => {
  const root = repo({}, withRule('layers', { bans: [] }));
  oneFinding(loadBlueprint(root).errors, 'architecture.yaml rules.layers.bans:');
});

test('format: an imports rule with neither flow nor bans is a rules.<id> finding', () => {
  const blueprint = copy();
  const layers = ruleOf(blueprint, 'layers');
  delete layers.flow;
  delete layers.bans;
  oneFinding(loadBlueprint(repo({}, blueprint)).errors, 'architecture.yaml rules.layers');
});

test('format: an outside path not directly under a root is an outside[<n>] finding', () => {
  const outside = [
    { path: 'src/jobs', reason: 'x' },
    { path: 'src/jobs/nested', reason: 'x' },
  ];
  const root = repo({}, { ...copy(), outside });
  allFindings(loadBlueprint(root).errors, 'architecture.yaml outside[1]:');
});

test('format: an outside path equal to an area is an outside[<n>] finding', () => {
  const root = repo({}, { ...copy(), outside: [{ path: 'src/services', reason: 'x' }] });
  allFindings(loadBlueprint(root).errors, 'architecture.yaml outside[0]:');
});

test('format: a skipped folder under the root needs no outside entry', () => {
  const root = repo({ 'src/__tests__/a.spec.js': 'module.exports = {};\n' });
  assert.deepEqual(loadBlueprint(root).errors, []);
});

test('format: a root inside an area is covered whole', () => {
  const blueprint = {
    version: 1,
    files: { roots: ['src/services'], extensions: ['.js'], skip: { folders: [], endings: [] } },
    areas: { services: { path: 'src/services', purpose: 'x' } },
    outside: [],
    rules: [ruleOf(copy(), 'outbound')],
  };
  const root = repo({ 'src/services/a/b.js': 'module.exports = {};\n' }, blueprint);
  assert.deepEqual(loadBlueprint(root).errors, []);
});

test('every other row of the validation table gives one finding naming its field', () => {
  const layers = (blueprint) => ruleOf(blueprint, 'layers');
  const outbound = (blueprint) => ruleOf(blueprint, 'outbound');
  const cases = [
    { row: 'top-level key unknown', change: (b) => (b.extra = 1), field: 'extra' },
    { row: 'top-level key missing', change: (b) => delete b.outside, field: 'outside' },
    {
      row: 'roots not a non-empty list',
      change: (b) => (b.files.roots = []),
      field: 'files.roots',
    },
    {
      row: 'skip.folders not a list of text',
      change: (b) => (b.files.skip.folders = 'x'),
      field: 'files.skip.folders',
    },
    { row: 'files key unknown', change: (b) => (b.files.extra = 1), field: 'files.' },
    {
      row: 'area not a mapping',
      change: (b) => (b.areas.routes = 'src/routes'),
      field: 'areas.routes',
    },
    {
      row: 'two areas on one path',
      change: (b) => (b.areas.routes2 = { path: 'src/routes', purpose: 'x' }),
      field: 'areas.routes2',
    },
    {
      row: 'outside item without reason',
      change: (b) => (b.outside = [{ path: 'src/jobs' }]),
      field: 'outside[0]',
    },
    {
      row: 'outside path listed twice',
      change: (b) =>
        (b.outside = [
          { path: 'src/jobs', reason: 'x' },
          { path: 'src/jobs', reason: 'x' },
        ]),
      field: 'outside[1]',
    },
    { row: 'rules empty', change: (b) => (b.rules = []), field: 'rules' },
    {
      row: 'id duplicated',
      change: (b) => b.rules.push(copy(layers(b))),
      field: 'rules',
    },
    { row: 'kind unknown', change: (b) => (layers(b).kind = 'other'), field: 'rules.layers' },
    { row: 'common field missing', change: (b) => delete layers(b).fix, field: 'rules.layers' },
    { row: 'label not text', change: (b) => (layers(b).label = 5), field: 'rules.layers.label' },
    {
      row: 'flow name not an area',
      change: (b) => layers(b).flow.push('ghost'),
      field: 'rules.layers.flow',
    },
    {
      row: 'flow name there twice',
      change: (b) => layers(b).flow.push('services'),
      field: 'rules.layers.flow',
    },
    {
      row: 'ban with an extra key',
      change: (b) => (layers(b).bans[0].extra = 1),
      field: 'rules.layers.bans[0]',
    },
    {
      row: 'ban from not an area',
      change: (b) => (layers(b).bans[0].from = 'ghost'),
      field: 'rules.layers.bans[0]',
    },
    {
      row: 'ban to empty',
      change: (b) => (layers(b).bans[0].to = []),
      field: 'rules.layers.bans[0]',
    },
    {
      row: 'ban from inside its own to',
      change: (b) => layers(b).bans[0].to.push(layers(b).bans[0].from),
      field: 'rules.layers.bans[0]',
    },
    {
      row: 'finder not a finder of the script',
      change: (b) => (ruleOf(b, 'undocumentedRoutes').finder = 'other'),
      field: 'rules.undocumentedRoutes.finder',
    },
    {
      row: 'a root that is not a folder',
      change: (b) => (b.files.roots = ['src', 'nope']),
      field: 'files.roots',
    },
    {
      row: 'unless pattern does not compile',
      change: (b) => (outbound(b).unless[0].pattern = '('),
      field: 'rules.outbound.unless[0]',
    },
    {
      row: 'pattern not a mapping of three strings',
      change: (b) => delete outbound(b).match[0].matches,
      field: 'rules.outbound.match[0]',
    },
    {
      row: 'an example does not hold',
      change: (b) => (outbound(b).match[0].doesNotMatch = outbound(b).match[0].matches),
      field: 'rules.outbound.match[0]',
    },
    { row: 'match empty', change: (b) => (outbound(b).match = []), field: 'rules.outbound.match' },
    {
      row: 'unless not a list',
      change: (b) => (outbound(b).unless = 'x'),
      field: 'rules.outbound.unless',
    },
    {
      row: 'an outside path inside an area',
      change: (b) => {
        b.areas.all = { path: 'src', purpose: 'x' };
        b.outside = [{ path: 'src/jobs', reason: 'x' }];
      },
      field: 'outside[0]',
    },
    {
      row: 'an extension that does not start with .',
      change: (b) => (b.files.extensions = ['js']),
      field: 'files.extensions[0]',
    },
    {
      row: 'an extension that holds a /',
      change: (b) => (b.files.extensions = ['.j/s']),
      field: 'files.extensions[0]',
    },
    {
      row: 'a skipped ending that does not start with .',
      change: (b) => (b.files.skip.endings = ['spec.js']),
      field: 'files.skip.endings[0]',
    },
    {
      row: 'a skipped folder that holds a /',
      change: (b) => (b.files.skip.folders = ['a/b']),
      field: 'files.skip.folders[0]',
    },
    {
      row: 'a skipped folder that is ..',
      change: (b) => (b.files.skip.folders = ['..']),
      field: 'files.skip.folders[0]',
    },
    {
      row: 'an absolute root',
      change: (b) => (b.files.roots = ['/src']),
      field: 'files.roots[0]',
    },
    {
      row: 'a root with a .. segment',
      change: (b) => (b.files.roots = ['../src']),
      field: 'files.roots[0]',
    },
    {
      row: 'a root with a leading ./',
      change: (b) => (b.files.roots = ['./src']),
      field: 'files.roots[0]',
    },
    {
      row: 'a root with a trailing /',
      change: (b) => (b.files.roots = ['src/']),
      field: 'files.roots[0]',
    },
    {
      row: 'an area path not in its normalised form',
      change: (b) => (b.areas.routes.path = 'src//routes'),
      field: 'areas.routes.path',
    },
    {
      row: 'an outside path with a .. segment',
      change: (b) => (b.outside = [{ path: 'src/../src/jobs', reason: 'x' }]),
      field: 'outside[0].path',
    },
    { row: 'label empty', change: (b) => (layers(b).label = ''), field: 'rules.layers.label' },
    {
      row: 'label repeated',
      change: (b) => (outbound(b).label = 'layers'),
      field: 'rules.outbound.label',
    },
    {
      row: 'matches empty',
      change: (b) => (outbound(b).match[0] = { pattern: '^$', matches: '', doesNotMatch: 'a' }),
      field: 'rules.outbound.match[0]',
    },
    {
      row: 'doesNotMatch empty',
      change: (b) => (outbound(b).match[0].doesNotMatch = ''),
      field: 'rules.outbound.match[0]',
    },
    {
      row: 'purpose with a line break',
      change: (b) => (b.areas.routes.purpose = 'wires\npaths'),
      field: 'areas.routes.purpose',
    },
    {
      row: 'reason with a line break',
      change: (b) => (b.outside = [{ path: 'src/jobs', reason: 'two\nlines' }]),
      field: 'outside[0].reason',
    },
    {
      row: 'label with a line break',
      change: (b) => (layers(b).label = 'lay\ners'),
      field: 'rules.layers.label',
    },
    {
      row: 'statement with a line break',
      change: (b) => (layers(b).statement = 'one\ntwo'),
      field: 'rules.layers.statement',
    },
    {
      row: 'fix with a line break',
      change: (b) => (layers(b).fix = 'one\ntwo'),
      field: 'rules.layers.fix',
    },
    {
      row: 'exceptionsNote with a line break',
      change: (b) => (layers(b).exceptionsNote = 'one\ntwo'),
      field: 'rules.layers.exceptionsNote',
    },
    {
      row: 'an exception entry with a line break',
      change: (b) => (layers(b).exceptions = ['src/a.js\n-> src/b.js']),
      field: 'rules.layers.exceptions',
    },
  ];
  for (const { row, change, field } of cases) {
    const blueprint = copy();
    change(blueprint);
    oneFinding(loadBlueprint(repo({}, blueprint)).errors, `architecture.yaml ${field}`, row);
  }
});

/** FR-005: a blueprint of two areas the script never names, under one rule. */
const ORDER = {
  version: 1,
  files: BLUEPRINT.files,
  areas: {
    alpha: { path: 'src/alpha', purpose: 'comes first' },
    beta: { path: 'src/beta', purpose: 'comes second' },
  },
  outside: [{ path: 'src/routes', reason: 'not judged here' }],
  rules: [
    {
      id: 'order',
      kind: 'imports',
      label: 'order',
      statement: 'beta never requires alpha.',
      fix: 'Move the logic into alpha.',
      flow: ['alpha', 'beta'],
      exceptionsNote: 'Requires that break the rule today.',
      exceptions: [],
    },
  ],
};

test('the clean line names every rule by its label with its exception count', () => {
  assert.equal(
    summaryLine(withRule('layers', { exceptions: ['a -> b', 'c -> d'] })),
    'architecture: no new finding (2 layers, 0 outbound, 0 undocumented route and 0 documented path with no route entries left to fix)'
  );
  assert.equal(summaryLine(ORDER), 'architecture: no new finding (0 order entries left to fix)');
});

test('FR-005: a flow of areas the script never names is judged under its own label', () => {
  const back = {
    'src/alpha/a.js': 'module.exports = {};\n',
    'src/beta/b.js': "require('../alpha/a');\n",
  };
  assert.deepEqual(check(repo(back, ORDER), []), [
    'order: src/beta/b.js -> src/alpha/a.js\n  Move the logic into alpha.',
  ]);

  const forward = {
    'src/beta/y.js': 'module.exports = {};\n',
    'src/alpha/x.js': "require('../beta/y');\n",
  };
  assert.deepEqual(check(repo(forward, ORDER), []), []);
});

test('a blueprint finding stops the check before any code is judged', () => {
  const files = {
    'src/services/a-service.js': 'module.exports = {};\n',
    'src/resources/a-resource.js': "require('../services/a-service');\n",
  };
  const root = repo(files, { ...copy(), version: 2 });
  const errors = check(root, []);
  assert.equal(errors.length, 1);
  assert.deepEqual(errors, loadBlueprint(root).errors);
});

test('a written ban adds a layer finding', () => {
  const files = {
    'src/infrastructure/i.js': 'module.exports = {};\n',
    'src/repositories/r.js': "require('../infrastructure/i');\n",
  };
  assert.deepEqual(check(repo(files), []), []);

  const bans = [
    ...ruleOf(BLUEPRINT, 'layers').bans,
    { from: 'repositories', to: ['infrastructure'] },
  ];
  const [error, ...rest] = check(repo(files, withRule('layers', { bans })), []);
  assert.match(error, /^layers: src\/repositories\/r\.js -> src\/infrastructure\/i\.js/);
  assert.deepEqual(rest, []);
});

test('a nested area keeps every ban of the area that holds it', () => {
  const blueprint = copy();
  blueprint.areas.solanaServices = { path: 'src/services/solana', purpose: 'x' };
  const files = {
    'src/controllers/c.js': 'module.exports = {};\n',
    'src/services/solana/s.js': "require('../../controllers/c');\n",
  };
  const [error, ...rest] = check(repo(files, blueprint), []);
  assert.match(error, /^layers: src\/services\/solana\/s\.js -> src\/controllers\/c\.js/);
  assert.deepEqual(rest, []);
});

test('a cross-layer require inside a comment is a layer finding', () => {
  const files = {
    'src/services/a-service.js': 'module.exports = {};\n',
    'src/resources/a-resource.js': "// const a = require('../services/a-service');\n",
  };
  const [error, ...rest] = check(repo(files), []);
  assert.match(error, /^layers: src\/resources\/a-resource\.js -> src\/services\/a-service\.js/);
  assert.deepEqual(rest, []);
});

test('a second imports rule and a second text rule report under their own labels', () => {
  const blueprint = copy();
  const common = { statement: 'x', fix: 'x', exceptionsNote: 'x', exceptions: [] };
  blueprint.rules.push(
    {
      id: 'noConstants',
      kind: 'imports',
      label: 'constants',
      ...common,
      bans: [{ from: 'services', to: ['constants'] }],
    },
    {
      id: 'noConsole',
      kind: 'text',
      label: 'console',
      ...common,
      match: [
        {
          pattern: 'console\\.log\\(',
          matches: 'console.log(x);',
          doesNotMatch: 'console.error(x);',
        },
      ],
    }
  );
  const files = {
    'src/constants/k.js': 'module.exports = {};\n',
    'src/services/k-service.js': "require('../constants/k');\n",
    'src/services/log-service.js': "console.log('x');\n",
  };
  const errors = check(repo(files, blueprint), []);
  assert.deepEqual(
    errors.map((error) => error.split('\n')[0]),
    [
      'constants: src/services/k-service.js -> src/constants/k.js',
      'console: src/services/log-service.js',
    ]
  );
});

const PAGE = 'docs/ARCHITECTURE-RULES.md';
const MISSING = `generated: ${PAGE} is missing.\n  Run npm run generate:architecture and commit the result.`;
const DIFFERS = `generated: ${PAGE} differs from what architecture.yaml renders.\n  Run npm run generate:architecture and commit the result. Never edit a generated page by hand.`;
const RESOURCE_REQUIRES_SERVICE = {
  'src/services/a-service.js': 'module.exports = {};\n',
  'src/resources/a-resource.js': "require('../services/a-service');\n",
};

test('the page is the same on every render, with no date and no machine path', () => {
  const page = renderRules(loadBlueprint(repo()).blueprint);
  assert.equal(page, renderRules(BLUEPRINT));
  assert.ok(page.endsWith('\n'));
  assert.doesNotMatch(page, /\d{4}-\d{2}-\d{2}/);
  assert.ok(!page.includes(root));
});

test('the page has its sections in order and answers from the blueprint alone', () => {
  const page = renderRules(BLUEPRINT);
  assert.deepEqual(
    page.split('\n').filter((line) => line.startsWith('#')),
    [
      '# Architecture rules',
      '## Areas',
      '## Folders outside the areas',
      '## Files the rules read',
      '## Rules',
      '### layers',
      '### outbound',
      '### undocumented route',
      '### documented path with no route',
    ]
  );
  assert.ok(page.includes('architecture.yaml'));
  assert.ok(page.includes('npm run generate:architecture'));
  for (const rule of BLUEPRINT.rules) assert.ok(page.includes(rule.statement), rule.id);
  assert.ok(
    page.includes('`routes` → `controllers` → `services` → `repositories` / `infrastructure`')
  );
  assert.ok(page.includes('Side areas, outside the flow: `resources`, `constants`.'));
  assert.ok(page.includes('| Area | May not require |'));
  const resources = page
    .split('\n')
    .find((line) => line.startsWith('| `resources` |') && line.includes('`routes`'));
  assert.ok(resources?.includes('`services`'), 'the resources row bans services');
  assert.ok(
    page.includes(
      'A step never requires an earlier step, and may require a later one unless the table below bans it.'
    )
  );
  assert.ok(
    page.includes(
      'a new folder under a root must join one of the two tables unless its name is listed under skipped folders below.'
    )
  );
  assert.ok(
    page.includes(
      '- Roots: `src`\n- Extensions: `.js`\n- Skipped folders: `__tests__`, `__mocks__`\n- Skipped endings: `.spec.js`'
    )
  );
});

test('the page shows an empty file list as none', () => {
  const blueprint = copy();
  blueprint.files.skip.endings = [];
  assert.ok(renderRules(blueprint).includes('- Skipped endings: none'));
});

test('a | in blueprint text stays inside its table cell', () => {
  const blueprint = copy();
  blueprint.areas.routes.purpose = 'wires paths | middlewares';
  const row = renderRules(blueprint)
    .split('\n')
    .find((line) => line.startsWith('| `routes` |'));
  assert.equal(row, '| `routes` | `src/routes` | wires paths \\| middlewares |');
});

test('the page counts each exception list and lists its entries', () => {
  const empty = renderRules(BLUEPRINT);
  assert.ok(empty.includes('Exceptions (0)'));
  assert.ok(empty.includes('None.'));
  const page = renderRules(withRule('layers', { exceptions: ['src/a.js -> src/b.js'] }));
  assert.ok(page.includes('Exceptions (1)'));
  assert.ok(
    page.split('\n').some((line) => line.startsWith('- ') && line.includes('src/a.js -> src/b.js'))
  );
});

/** A repo whose page was written from its own blueprint. */
const pagedRepo = (files = {}, blueprint = BLUEPRINT) => {
  const dir = repo(files, blueprint);
  mkdirSync(path.join(dir, 'docs'), { recursive: true });
  writeFileSync(path.join(dir, PAGE), renderRules(loadBlueprint(dir).blueprint));
  return dir;
};

test('freshness: a page written from the blueprint has no finding', () => {
  const dir = pagedRepo();
  assert.deepEqual(freshness(dir, loadBlueprint(dir).blueprint), []);
});

test('freshness: a missing page is a generated finding, and check does not judge it', () => {
  const dir = pagedRepo();
  rmSync(path.join(dir, PAGE));
  assert.deepEqual(freshness(dir, loadBlueprint(dir).blueprint), [MISSING]);
  assert.deepEqual(check(dir, []), []);
});

test('freshness: a blueprint changed without regenerating is a generated finding', () => {
  const dir = pagedRepo();
  const changed = copy();
  changed.areas.routes.purpose = 'wires paths';
  writeFileSync(path.join(dir, 'architecture.yaml'), dump(changed));
  assert.deepEqual(freshness(dir, loadBlueprint(dir).blueprint), [DIFFERS]);
});

test('freshness: a hand edit of the page is a generated finding', () => {
  const dir = pagedRepo();
  appendFileSync(path.join(dir, PAGE), 'hand edit\n');
  assert.deepEqual(freshness(dir, loadBlueprint(dir).blueprint), [DIFFERS]);
});

const SCRIPT = fileURLToPath(new URL('./check-architecture.mjs', import.meta.url));
const NODE_MODULES = fileURLToPath(new URL('../node_modules', import.meta.url));

/** A copy of the script inside the fixture, so the CLI judges the fixture as its root. */
const cli = (dir, ...args) => {
  mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  copyFileSync(SCRIPT, path.join(dir, 'scripts', 'check-architecture.mjs'));
  symlinkSync(NODE_MODULES, path.join(dir, 'node_modules'));
  return spawnSync(
    process.execPath,
    [path.join(dir, 'scripts', 'check-architecture.mjs'), ...args],
    {
      encoding: 'utf8',
    }
  );
};
const CHAINS = { 'src/constants/blockchains.js': 'module.exports = { BLOCKCHAINS: [] };\n' };

test('CLI --write writes the page even while the code has a finding', () => {
  const dir = repo({ ...CHAINS, ...RESOURCE_REQUIRES_SERVICE });
  const { status, stdout } = cli(dir, '--write');
  assert.equal(status, 0);
  assert.ok(stdout.includes('architecture: wrote docs/ARCHITECTURE-RULES.md.'));
  assert.equal(
    readFileSync(path.join(dir, PAGE), 'utf8'),
    renderRules(loadBlueprint(dir).blueprint)
  );
});

test('CLI --write with a blueprint finding writes nothing', () => {
  const dir = repo(CHAINS, { ...copy(), version: 2 });
  const { status, stderr } = cli(dir, '--write');
  assert.equal(status, 1);
  assert.ok(stderr.trimEnd().endsWith('architecture: 1 finding(s), nothing written.'), stderr);
  assert.ok(!existsSync(path.join(dir, PAGE)));
});

test('CLI with a stale page fails with the generated finding', () => {
  const dir = pagedRepo(CHAINS);
  appendFileSync(path.join(dir, PAGE), 'hand edit\n');
  const { status, stderr } = cli(dir);
  assert.equal(status, 1);
  assert.ok(stderr.includes(DIFFERS), stderr);
});

test('CLI on a clean fixture with its page prints the summary line', () => {
  const dir = pagedRepo(CHAINS);
  const { status, stdout } = cli(dir);
  assert.equal(status, 0);
  assert.equal(stdout.trim(), summaryLine(BLUEPRINT));
});

const lists = ({
  outside = [],
  exceptions = [],
  allowed,
  free = [],
  unless = [],
  skip = [],
} = {}) => ({
  files: { skip: { folders: skip, endings: [] } },
  outside: outside.map((item) => ({ path: item, reason: 'a reason' })),
  rules: [
    {
      id: 'outbound',
      label: 'outbound calls',
      exceptions,
      free,
      unless: unless.map((pattern) => ({ pattern })),
      ...(allowed && { allowed: allowed.map((entry) => ({ entry, why: 'a reason' })) }),
    },
  ],
});

test('grownLists: an entry added to any list of exemptions is named with its list', () => {
  const base = lists({ outside: ['src/jobs'], exceptions: ['src/a.js'], allowed: ['src/b.js'] });
  const head = lists({
    skip: ['controllers'],
    outside: ['src/jobs', 'src/extra'],
    exceptions: ['src/a.js', 'src/c.js'],
    allowed: ['src/b.js', 'src/d.js'],
    free: ['helper'],
    unless: ['.'],
  });

  assert.deepEqual(grownLists(base, head), [
    'skipped folders: controllers',
    'outside: src/extra',
    'outbound exceptions: src/c.js',
    'outbound allowed: src/d.js',
    'outbound free: helper',
    'outbound unless: .',
  ]);
});

test('grownLists: the same lists, a shorter one, a renamed label, and an entry moved to allowed', () => {
  const base = lists({ outside: ['src/jobs'], exceptions: ['src/a.js', 'src/b.js'] });
  const renamed = lists({ outside: ['src/jobs'], exceptions: ['src/a.js', 'src/b.js'] });
  renamed.rules[0].label = 'calls out';

  assert.deepEqual(grownLists(base, base), []);
  assert.deepEqual(grownLists(base, renamed), []);
  assert.deepEqual(grownLists(base, lists({ exceptions: ['src/a.js'] })), []);
  assert.deepEqual(grownLists(base, lists({ exceptions: ['src/a.js'], allowed: ['src/b.js'] })), [
    'outbound allowed: src/b.js',
  ]);
});

test('grownLists: a rule the base does not have brings every entry as new', () => {
  assert.deepEqual(grownLists({ rules: [] }, lists({ exceptions: ['src/a.js'] })), [
    'outbound exceptions: src/a.js',
  ]);
});

test('--grown-since: 1 and the entry when a list grew, 0 when none did, 1 when it cannot tell', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'grown-'));
  const base = path.join(dir, 'base.yaml');
  const script = fileURLToPath(new URL('./check-architecture.mjs', import.meta.url));
  const run = (...args) =>
    spawnSync(process.execPath, [script, '--grown-since', ...args], { encoding: 'utf8' });
  const current = readFileSync(new URL('../architecture.yaml', import.meta.url), 'utf8');
  try {
    writeFileSync(base, current);
    assert.equal(run(base).status, 0);

    // The blueprint as it is, minus the first folder it keeps outside the areas.
    const earlier = load(current);
    const [{ path: dropped }] = earlier.outside.splice(0, 1);
    writeFileSync(base, dump(earlier));
    const grew = run(base);
    assert.equal(grew.status, 1);
    assert.ok(grew.stderr.includes(`outside: ${dropped}`), grew.stderr);

    writeFileSync(base, 'rules: [unclosed');
    assert.match(run(base).stderr, /cannot read the earlier blueprint/);
    writeFileSync(base, '- a list');
    assert.match(run(base).stderr, /not a mapping/);
    for (const args of [[], [path.join(dir, 'missing.yaml')]]) {
      const unreadable = run(...args);
      assert.equal(unreadable.status, 1);
      assert.match(unreadable.stderr, /cannot read the earlier blueprint/);
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
