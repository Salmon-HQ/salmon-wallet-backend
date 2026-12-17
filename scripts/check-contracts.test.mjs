import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, test } from 'node:test';

import { dump } from 'js-yaml';

import { check, render } from './check-contracts.mjs';

const CONTRACT_PATH = 'src/routes/shared/thing-feature.contract.yaml';
const ROUTER = 'src/routes/shared/thing-router.js';
const CONTROLLER = 'src/controllers/shared/thing-controller.js';
const SERVICE = 'src/services/shared/thing-service.js';

/** A full contract for `GET /v1/thing/{id}`; `overrides` replaces top-level keys (`undefined` removes one). */
const contract = (overrides = {}) => ({
  version: 1,
  owner: 'Ana',
  id: 'thing-feature',
  kind: 'http',
  summary: 'Shows one thing.',
  trigger: 'GET /v1/thing/{id}',
  networks: ['solana-mainnet'],
  availability: 'not-region-gated',
  stageSwitch: { section: 'transactions' },
  files: [ROUTER, CONTROLLER, SERVICE],
  resource: 'src/resources/shared/thing-resource.js',
  outsideSystems: [{ name: 'Alpha', profile: 'alpha', settings: ['ALPHA_URL'] }],
  cache: 'none',
  onFailure: [{ when: 'Alpha fails.', outcome: 'The request is answered 500.' }],
  errors: [{ status: 500, code: 'server_error' }],
  limits: { rateLimit: 'global' },
  transaction: 'none',
  uses: [],
  ...overrides,
});

const AGENTS = (bullets) =>
  `# AGENTS.md\n\n## API contracts\n\n${bullets}\n\nInternal contracts\n\n- \`other\` — not public.\n`;
const THING_BULLET = '- `thing-feature` — shows one thing. [flow](docs/features/thing-feature.md)';

/** A fixture architecture.yaml: the real `files`, no area, and the outbound rule the suite exercises. */
const BLUEPRINT = {
  version: 1,
  files: {
    roots: ['src'],
    extensions: ['.js'],
    skip: { folders: ['__tests__', '__mocks__'], endings: ['.spec.js'] },
  },
  areas: {},
  outside: [],
  rules: [
    {
      id: 'outbound',
      kind: 'text',
      label: 'outbound',
      statement: 'A file that opens a network client also goes through providerCall.',
      fix: 'Wrap the call in providerCall.',
      exceptionsNote: 'Files that open a network client outside providerCall today.',
      exceptions: [],
      match: [
        {
          pattern: `require\\(\\s*['"]axios['"]\\s*\\)`,
          matches: "const http = require('axios');",
          doesNotMatch: "const retry = require('axios-retry');",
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
      ],
    },
  ],
};

let root;
const roots = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/**
 * One minimal valid repository. `files` adds to it or replaces a file; `contracts` maps a
 * path to a contract object (written as YAML) or to raw text.
 */
const repo = (files = {}, contracts = { [CONTRACT_PATH]: contract() }) => {
  root = mkdtempSync(path.join(tmpdir(), 'contracts-'));
  roots.push(root);
  const all = {
    'AGENTS.md': AGENTS(THING_BULLET),
    'src/index.js':
      "app.use('/v1', require('./routes/shared/thing-router'));\napp.use('/v1/solana-:env/nft', txRateLimit);\n",
    [ROUTER]:
      "const controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing/:id', safe(controller.show));\n",
    [CONTROLLER]:
      "const service = require('../../services/shared/thing-service');\nconst resource = require('../../resources/shared/thing-resource');\nmodule.exports = { show: () => resource(service.get()) };\n",
    [SERVICE]:
      "module.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n",
    'src/resources/shared/thing-resource.js': 'module.exports = (thing) => thing;\n',
    'src/infrastructure/providers/profiles.js':
      "module.exports = { PROVIDER_NAMES: ['alpha', 'beta'] };\n",
    'src/constants/networks.js': "module.exports = [{ id: 'solana-mainnet' }];\n",
    'src/network-capabilities/network-capabilities-main.js':
      'module.exports = { sections: { transactions: {} }, powerups: {} };\n',
    'src/middlewares/error-handler.js': "const code = 'server_error';\n",
    'docs/openapi.yaml':
      'openapi: 3.0.3\npaths:\n  /v1/thing/{thingId}:\n    get:\n      summary: x\n',
    'serverless.yml':
      "service: thing\nfunctions:\n  api:\n    handler: src/lambda.handler\n    events:\n      - httpApi: '*'\n",
    'architecture.yaml': BLUEPRINT,
    ...files,
  };
  for (const [file, value] of Object.entries({ ...all, ...contracts })) write(file, value);
  for (const [file, text] of render(root, [])) write(file, text);
  return root;
};

/** Writes one file into the current fixture: a string as is, an object as YAML. */
const write = (file, value) => {
  const target = path.join(root, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, typeof value === 'string' ? value : dump(value));
};

const findings = (files, contracts, uncovered = []) =>
  check(repo(files, contracts), [], { uncovered });

/** One finding names the feature and the field, says what disagrees, and carries a fix line. */
const assertFinding = (errors, id, field, what) => {
  const pattern = new RegExp(`^${id} ${field}: [^\\n]*${what}[^\\n]*\\n {2}\\S`);
  assert.ok(
    errors.some((error) => pattern.test(error)),
    `no finding ${pattern} in:\n${errors.join('\n')}`
  );
};

test('a repository whose contract agrees with the code has no finding', () => {
  assert.deepEqual(findings(), []);
});

test('a contract that is not valid YAML is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: 'id: [unclosed\n' });
  assertFinding(errors, 'thing-feature', 'file', 'not valid YAML');
});

test('a contract that is a YAML list is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: '- id: thing-feature\n' });
  assertFinding(errors, 'thing-feature', 'file', 'not a mapping');
});

test('an unknown top-level key is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: contract({ sumary: 'Typo.' }) });
  assertFinding(errors, 'thing-feature', 'sumary', 'not a contract key');
});

test('a missing required key is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: contract({ errors: undefined }) });
  assertFinding(errors, 'thing-feature', 'errors', 'is missing');
});

test('a missing or unknown format version is a finding that names the known versions', () => {
  const missing = findings({}, { [CONTRACT_PATH]: contract({ version: undefined }) });
  assertFinding(missing, 'thing-feature', 'version', 'is missing');
  const unknown = findings({}, { [CONTRACT_PATH]: contract({ version: 2 }) });
  assertFinding(unknown, 'thing-feature', 'version', '2 is not a contract format version');
  assert.ok(unknown.some((error) => error.includes('Known versions: 1.')));
});

test('a missing or empty owner is a finding', () => {
  const missing = findings({}, { [CONTRACT_PATH]: contract({ owner: undefined }) });
  assertFinding(missing, 'thing-feature', 'owner', 'is missing');
  const empty = findings({}, { [CONTRACT_PATH]: contract({ owner: ' ' }) });
  assertFinding(empty, 'thing-feature', 'owner', 'is empty');
});

test('a string holding an address is a finding (FR-003)', () => {
  const summary = 'Reads https://alpha.example.';
  const errors = findings({}, { [CONTRACT_PATH]: contract({ summary }) });
  assertFinding(errors, 'thing-feature', 'summary', 'looks like a URL or a credential');
});

test('a token-shaped value is a finding (SC-006)', () => {
  const summary = 'Key aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dE.';
  const errors = findings({}, { [CONTRACT_PATH]: contract({ summary }) });
  assertFinding(errors, 'thing-feature', 'summary', 'looks like a URL or a credential');
});

test('credentials before a host and a host with a query value are findings (FR-003)', () => {
  for (const summary of [
    'Reads user:pass@db.example.test.',
    'Reads api.example.test?key=abc123.',
  ]) {
    const errors = findings({}, { [CONTRACT_PATH]: contract({ summary }) });
    assertFinding(errors, 'thing-feature', 'summary', 'looks like a URL or a credential');
  }
});

test('a host with a path and a 20-character token-shaped run are findings (FR-003)', () => {
  for (const name of ['Cluster at example.test/abc123-fake', 'Key 9f3a1c2e77b04c1da5e2']) {
    const outsideSystems = [system({ name })];
    const errors = findings({}, { [CONTRACT_PATH]: contract({ outsideSystems }) });
    assertFinding(errors, 'thing-feature', 'outsideSystems', 'looks like a URL or a credential');
  }
});

test('a kind other than http or job is a finding, and the contract is judged no further', () => {
  const availability = { capability: 'swap' };
  const errors = findings(
    {},
    { [CONTRACT_PATH]: contract({ kind: 'route', limits: { rateLimit: 'tx' }, availability }) }
  );
  assertFinding(errors, 'thing-feature', 'kind', 'route is not');
  assert.equal(errors.length, 1, errors.join('\n'));
});

test('a value of the wrong type or an unknown nested key is a finding, and the contract is not rendered', () => {
  const cases = [
    ['cache', { cache: { what: 'x', where: 'y', ttlSecond: 15 } }, 'ttlSecond'],
    ['summary', { summary: null }, 'not'],
    ['owner', { owner: { a: 1 } }, 'not'],
    ['cache', { cache: 'x' }, 'not'],
    ['uses', { uses: 'x' }, 'not'],
    ['files', { files: [null] }, 'not'],
    ['limits', { limits: null }, 'not'],
    ['networks', { networks: [1] }, 'not'],
    ['errors', { errors: [{ status: 500, code: 'server_error', why: 'x' }] }, 'why'],
    ['onFailure', { onFailure: [{ when: 'x', outcome: 'y', errors: 'z' }] }, 'errors'],
    ['outsideSystems', { outsideSystems: [system({ settings: 'ALPHA_URL' })] }, 'settings'],
    ['trigger', { trigger: { function: 'x' } }, 'not'],
  ];
  for (const [field, overrides, what] of cases) {
    const errors = findings({}, { [CONTRACT_PATH]: contract(overrides) });
    assertFinding(errors, 'thing-feature', field, what);
    assert.ok(!render(root, []).has('docs/features/thing-feature.md'), field);
  }
});

test('a setting that is not an upper-case variable name is a finding', () => {
  const outsideSystems = [{ name: 'Alpha', profile: 'alpha', settings: ['alpha_url'] }];
  const errors = findings({}, { [CONTRACT_PATH]: contract({ outsideSystems }) });
  assertFinding(errors, 'thing-feature', 'outsideSystems', 'alpha_url');
});

test('an id that differs from the file name is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: contract({ id: 'other-feature' }) });
  assertFinding(errors, 'other-feature', 'id', 'thing-feature\\.contract\\.yaml');
});

test('two contracts with one id are a finding', () => {
  const errors = findings(
    {},
    {
      [CONTRACT_PATH]: contract(),
      'src/routes/solana/thing-feature.contract.yaml': contract(),
    }
  );
  assertFinding(errors, 'thing-feature', 'id', 'src/routes/solana/thing-feature\\.contract\\.yaml');
});

test('an id with no bullet in AGENTS.md "API contracts" is a finding', () => {
  const errors = findings({ 'AGENTS.md': AGENTS('- `another` — something else.') });
  assertFinding(errors, 'thing-feature', 'id', 'no bullet');
});

test('a bullet without the link to its generated page is a finding', () => {
  const errors = findings({ 'AGENTS.md': AGENTS('- `thing-feature` — shows one thing.') });
  assertFinding(errors, 'thing-feature', 'id', 'docs/features/thing-feature\\.md');
});

test('an AGENTS.md link to a page with no contract is a finding', () => {
  const bullets = `${THING_BULLET}\n- \`other\` — [flow](docs/features/other.md)`;
  const errors = findings({ 'AGENTS.md': AGENTS(bullets) });
  assertFinding(errors, 'other', 'id', 'docs/features/other\\.md');
});

test('an AGENTS.md link to docs/features/ outside "API contracts" is not judged', () => {
  const agents = AGENTS(THING_BULLET).replace(
    '## API contracts',
    'Generated pages: [index](docs/features/README.md).\n\n## API contracts'
  );
  assert.deepEqual(findings({ 'AGENTS.md': agents }), []);
});

test('a trigger that is no route is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: contract({ trigger: 'GET /v1/nothing' }) });
  assertFinding(errors, 'thing-feature', 'trigger', 'GET /v1/nothing is not a route');
});

test('a route with no path of the same shape in openapi.yaml is a finding', () => {
  const openapi = 'openapi: 3.0.3\npaths:\n  /v1/thing:\n    get:\n      summary: x\n';
  const errors = findings({ 'docs/openapi.yaml': openapi });
  assertFinding(errors, 'thing-feature', 'trigger', 'docs/openapi\\.yaml');
});

test('a contract outside the folder of files[0] is a finding', () => {
  const errors = findings({}, { 'src/routes/solana/thing-feature.contract.yaml': contract() });
  assertFinding(errors, 'thing-feature', 'files', 'src/routes/solana');
});

test('a files[0] that does not declare the trigger is a finding', () => {
  const contracts = {
    'src/controllers/shared/thing-feature.contract.yaml': contract({
      files: [CONTROLLER, SERVICE],
    }),
  };
  const errors = findings({}, contracts);
  assertFinding(errors, 'thing-feature', 'files', `${CONTROLLER} does not declare`);
});

test('a listed file that does not exist is a finding', () => {
  const files = [ROUTER, CONTROLLER, SERVICE, 'src/services/shared/ghost.js'];
  const errors = findings({}, { [CONTRACT_PATH]: contract({ files }) });
  assertFinding(errors, 'thing-feature', 'files', 'src/services/shared/ghost\\.js does not exist');
});

test('a listed file that does not require the next one directly is a finding', () => {
  const errors = findings({}, { [CONTRACT_PATH]: contract({ files: [ROUTER, SERVICE] }) });
  assertFinding(errors, 'thing-feature', 'files', `${ROUTER} does not require ${SERVICE}`);
});

test('a resource outside src/resources/ or required by no listed file is a finding', () => {
  const outside = findings({}, { [CONTRACT_PATH]: contract({ resource: SERVICE }) });
  assertFinding(outside, 'thing-feature', 'resource', 'not under src/resources/');

  const other = 'src/resources/shared/other-resource.js';
  const unused = findings(
    { [other]: 'module.exports = {};\n' },
    { [CONTRACT_PATH]: contract({ resource: other }) }
  );
  assertFinding(unused, 'thing-feature', 'resource', 'required by no file in files');
});

test('a cache file required by no listed file is a finding', () => {
  const file = 'src/infrastructure/cache/thing-cache.js';
  const cache = { what: 'Things.', where: 'Memory.', ttlSeconds: 15, file };
  const errors = findings(
    { [file]: 'module.exports = {};\n' },
    { [CONTRACT_PATH]: contract({ cache }) }
  );
  assertFinding(errors, 'thing-feature', 'cache', 'required by no file in files');
});

test('an onFailure path that starts outside files or breaks the require chain is a finding', () => {
  const other = 'src/services/shared/other-service.js';
  const failure = (failurePath) => [
    { when: 'Alpha fails.', outcome: 'Retried.', path: failurePath },
  ];
  const files = { [other]: 'module.exports = {};\n' };

  const outside = findings(files, { [CONTRACT_PATH]: contract({ onFailure: failure([other]) }) });
  assertFinding(outside, 'thing-feature', 'onFailure', `${other} is not in files`);

  const broken = findings(files, {
    [CONTRACT_PATH]: contract({ onFailure: failure([SERVICE, other]) }),
  });
  assertFinding(broken, 'thing-feature', 'onFailure', `${SERVICE} does not require ${other}`);
});

const JOB_PATH = 'src/jobs/thing-job.contract.yaml';
const JOB = 'src/jobs/thing-job.js';
const SERVERLESS = (handler = 'src/jobs/thing-job.handler', rate = 'rate(1 hour)') =>
  `service: thing\nfunctions:\n  thingJob:\n    handler: ${handler}\n    events:\n      - schedule:\n          rate: ${rate}\n          enabled: true\n  api:\n    handler: src/index.handler\nresources:\n  Outputs:\n    Name:\n      Value: !Sub '\${AWS::StackName}'\n`;

/** The repository plus one scheduled job and its contract. */
const jobFindings = (serverless, trigger = { function: 'thingJob', schedule: 'rate(1 hour)' }) =>
  findings(
    {
      'AGENTS.md': AGENTS(`${THING_BULLET}\n- \`thing-job\` — [flow](docs/features/thing-job.md)`),
      [JOB]:
        "require('../resources/shared/thing-resource');\nmodule.exports.handler = async () => {};\n",
      'serverless.yml': serverless,
    },
    {
      [CONTRACT_PATH]: contract(),
      [JOB_PATH]: contract({ id: 'thing-job', kind: 'job', trigger, files: [JOB] }),
    }
  ).filter((error) => error.startsWith('thing-job trigger'));

test('a job contract that agrees with serverless.yml loads past a !Sub tag outside functions', () => {
  assert.deepEqual(jobFindings(SERVERLESS()), []);
});

test('serverless.yml loads with a CloudFormation tag inside functions', () => {
  const serverless = SERVERLESS().replace(
    '    events:',
    '    environment:\n      QUEUE_URL: !Ref TokensQueue\n    events:'
  );
  assert.deepEqual(jobFindings(serverless), []);
});

test('a job whose function is missing, whose rate differs or whose handler is elsewhere is a finding', () => {
  assertFinding(
    jobFindings(SERVERLESS(), { function: 'ghostJob', schedule: 'rate(1 hour)' }),
    'thing-job',
    'trigger',
    'ghostJob is not a function'
  );
  assertFinding(
    jobFindings(SERVERLESS(undefined, 'rate(2 hours)')),
    'thing-job',
    'trigger',
    'rate\\(2 hours\\)'
  );
  assertFinding(
    jobFindings(SERVERLESS('src/jobs/handler.thingJob')),
    'thing-job',
    'trigger',
    'src/jobs/handler\\.js'
  );
});

/** The service also requires `src/infrastructure/<name>.js`, whose source is `source`. */
const serviceRequires = (name, source) => ({
  [SERVICE]: `require('../../infrastructure/${name}');\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n`,
  [`src/infrastructure/${name}.js`]: source,
});
const system = (overrides) => ({
  name: 'Alpha',
  profile: 'alpha',
  settings: ['ALPHA_URL'],
  ...overrides,
});
const withSystems = (outsideSystems, overrides = {}) => ({
  [CONTRACT_PATH]: contract({ outsideSystems, ...overrides }),
});

test('a profile called two requires below the service and not declared is a finding', () => {
  const files = {
    ...serviceRequires('beta-helper', "require('./beta-client');\n"),
    'src/infrastructure/beta-client.js': "providerCall('beta', () => fetch(url));\n",
  };
  assertFinding(
    findings(files),
    'thing-feature',
    'outsideSystems',
    'src/infrastructure/beta-client\\.js calls provider profile "beta"'
  );
});

test('a non-literal providerCall counts the profile names the file holds', () => {
  const files = serviceRequires(
    'picker',
    "const profile = ready ? 'beta' : 'alpha';\nproviderCall(profile, () => fetch(url));\n"
  );
  assertFinding(
    findings(files),
    'thing-feature',
    'outsideSystems',
    'picker\\.js calls provider profile "beta"'
  );
});

test('a non-literal providerCall with no profile name in the file is a finding', () => {
  const files = serviceRequires('picker', 'providerCall(pick(), () => fetch(url));\n');
  assertFinding(
    findings(files),
    'thing-feature',
    'outsideSystems',
    'picker\\.js calls providerCall with a profile'
  );
});

/** The controller with a second handler, `stake`, that uses a beta-calling service the route's handler may use. */
const twoHandlers = (show) => ({
  [ROUTER]:
    "require('./other-router');\nconst controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing/:id', safe(controller.show));\n",
  'src/routes/shared/other-router.js': "require('../../services/shared/stake-service');\n",
  [CONTROLLER]: `const stakeService = require('../../services/shared/stake-service');\nconst service = require('../../services/shared/thing-service');\nconst resource = require('../../resources/shared/thing-resource');\n\nconst show = async () => {\n  ${show}\n};\n\nconst stake = () => stakeService.list();\n\nmodule.exports = { show, stake };\n`,
  'src/services/shared/stake-service.js': "providerCall('beta', () => fetch(url));\n",
});

test('a router is not walked, and a controller only into what the route handler uses', () => {
  assert.deepEqual(findings(twoHandlers('return resource(service.get());')), []);
  assertFinding(
    findings(twoHandlers('return resource(service.get(), stakeService.list());')),
    'thing-feature',
    'outsideSystems',
    'stake-service\\.js calls provider profile "beta"'
  );
});

test('comments do not count as requires, provider calls or settings read', () => {
  const files = {
    [SERVICE]:
      "// require('../../infrastructure/beta-client');\n/* providerCall() later, process.env.ALPHA_KEY */\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n",
    'src/infrastructure/beta-client.js': "providerCall('beta', () => fetch(url));\n",
  };
  assert.deepEqual(findings(files), []);
  const contracts = withSystems([system({ settings: ['ALPHA_URL', 'ALPHA_KEY'] })]);
  assertFinding(
    findings(files, contracts),
    'thing-feature',
    'outsideSystems',
    'setting ALPHA_KEY is not read'
  );
});

test('a profile written as a template literal without interpolation is read', () => {
  const files = serviceRequires('beta-client', 'providerCall(`beta`, () => fetch(url));\n');
  assertFinding(
    findings(files),
    'thing-feature',
    'outsideSystems',
    'beta-client\\.js calls provider profile "beta"'
  );
});

test('a declared profile that is not in PROVIDER_NAMES is a finding', () => {
  const errors = findings(
    {},
    withSystems([system(), system({ name: 'Gamma', profile: 'gamma', settings: [] })])
  );
  assertFinding(errors, 'thing-feature', 'outsideSystems', '"gamma" is not in PROVIDER_NAMES');
});

test('a setting must be read by the file that calls the profile or by one it requires directly', () => {
  const contracts = withSystems([system({ settings: ['ALPHA_URL', 'ALPHA_KEY'] })]);
  assertFinding(
    findings({}, contracts),
    'thing-feature',
    'outsideSystems',
    'setting ALPHA_KEY is not read'
  );

  const files = serviceRequires('alpha-client', 'module.exports = process.env.ALPHA_KEY;\n');
  assert.deepEqual(findings(files, contracts), []);
});

test('profile none must name a reached file that calls out without providerCall', () => {
  const none = (file) => system({ name: 'Hosts', profile: 'none', file, settings: [] });
  const errors = findings({}, withSystems([system(), none(SERVICE)]));
  assertFinding(errors, 'thing-feature', 'outsideSystems', `${SERVICE} is not a reached file`);

  const files = serviceRequires('hosts-client', "const http = require('axios');\n");
  const contracts = withSystems([system(), none('src/infrastructure/hosts-client.js')]);
  assert.deepEqual(findings(files, contracts), []);
});

const OTHER_PATH = 'src/services/shared/other-feature.contract.yaml';
const BETA_SERVICE = 'src/services/shared/beta-service.js';
/** A second contract, `other-feature`, whose files call profile beta. */
const otherFeature = (overrides) =>
  contract({
    id: 'other-feature',
    files: [BETA_SERVICE],
    outsideSystems: [{ name: 'Beta', profile: 'beta', settings: [] }],
    ...overrides,
  });
const thingFindings = (files, contracts) =>
  findings(files, contracts).filter((error) => error.startsWith('thing-feature'));

test('an entry marked through a feature that has a contract is a finding', () => {
  const contracts = {
    ...withSystems([
      system(),
      system({ name: 'Beta', profile: 'beta', settings: [], through: 'other-feature' }),
    ]),
    [OTHER_PATH]: otherFeature(),
  };
  assertFinding(
    findings({}, contracts),
    'thing-feature',
    'outsideSystems',
    'through: other-feature, and that contract exists'
  );
});

test('uses stops the walk at the other contract and takes its outside systems', () => {
  const files = {
    'src/infrastructure/providers/profiles.js':
      "module.exports = { PROVIDER_NAMES: ['alpha', 'beta', 'gamma'] };\n",
    [SERVICE]: `require('./beta-service');\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n`,
    [BETA_SERVICE]: "require('./gamma-service');\nproviderCall('beta', () => fetch(url));\n",
    'src/services/shared/gamma-service.js': "providerCall('gamma', () => fetch(url));\n",
  };
  const contracts = {
    ...withSystems([system()], { uses: ['other-feature'] }),
    [OTHER_PATH]: otherFeature(),
  };
  assert.deepEqual(thingFindings(files, contracts), []);
});

test('a uses id with no contract is a finding', () => {
  const errors = findings({}, withSystems([system()], { uses: ['other-feature'] }));
  assertFinding(errors, 'thing-feature', 'uses', 'other-feature');
});

/** The findings for one field when the contract carries `overrides`. */
const fieldFindings = (overrides, files = {}, uncovered = []) =>
  findings(files, { [CONTRACT_PATH]: contract(overrides) }, uncovered);

test('an error code must be produced (assigned or a property value) in the reached code or the error handler', () => {
  const errors = [
    { status: 500, code: 'server_error' },
    { status: 503, code: 'not_a_code' },
  ];
  assertFinding(
    fieldFindings({ errors }),
    'thing-feature',
    'errors',
    'code not_a_code is not produced'
  );

  const handler = (source) => ({ 'src/middlewares/error-handler.js': source });
  const produced = "const code = 'server_error';\nres.json({ error: 'not_a_code' });\n";
  assert.deepEqual(fieldFindings({ errors }, handler(produced)), []);

  for (const notProduced of [
    "const codes = ['server_error', 'not_a_code'];\n",
    "const code = 'server_error';\nif (error.code === 'not_a_code') retry();\n",
    "const code = 'server_error';\n// error: 'not_a_code'\n",
  ])
    assertFinding(
      fieldFindings({ errors }, handler(notProduced)),
      'thing-feature',
      'errors',
      'code not_a_code is not produced'
    );
});

test('a 429 too_many_requests is produced by the rate-limit middleware of a route with a tier', () => {
  const errors = [
    { status: 500, code: 'server_error' },
    { status: 429, code: 'too_many_requests' },
  ];
  assertFinding(
    fieldFindings({ errors }),
    'thing-feature',
    'errors',
    'code too_many_requests is not produced'
  );
  const limiter = {
    'src/middlewares/rate-limit.js': "res.status(429).json({ error: 'too_many_requests' });\n",
  };
  assert.deepEqual(fieldFindings({ errors }, limiter), []);
});

test('an onFailure error code missing from errors is a finding', () => {
  const onFailure = [
    { when: 'Alpha fails.', outcome: 'Answered 503.', errors: ['upstream_unavailable'] },
  ];
  assertFinding(
    fieldFindings({ onFailure }),
    'thing-feature',
    'onFailure',
    'upstream_unavailable is not in errors'
  );
});

test('a network id must be in the network list, and the list is not empty', () => {
  assertFinding(
    fieldFindings({ networks: ['solana-moon'] }),
    'thing-feature',
    'networks',
    'solana-moon'
  );
  assertFinding(fieldFindings({ networks: [] }), 'thing-feature', 'networks', 'empty');
});

const GATED_ROUTER = (capability) =>
  `const controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing/:id', powerupGate('${capability}'), safe(controller.show));\n`;
const TABLE = {
  'src/availability/availability-table.js':
    'module.exports = { DEFAULT_TABLE: { capabilities: { swap: {} } } };\n',
};

test('not-region-gated is a finding when the route or its router has powerupGate', () => {
  const errors = fieldFindings({}, { [ROUTER]: GATED_ROUTER('swap'), ...TABLE });
  assertFinding(errors, 'thing-feature', 'availability', 'powerupGate');

  const whole = `const powerupGate = require('../../middlewares/powerup-gate');\nrouter.use(powerupGate('swap'));\n${GATED_ROUTER('swap').split('\n')[0]}\nrouter.get('/thing/:id', safe(controller.show));\n`;
  assertFinding(
    fieldFindings({}, { [ROUTER]: whole, ...TABLE }),
    'thing-feature',
    'availability',
    'powerupGate'
  );
});

test('an open route in a router that gates another route is not region-gated', () => {
  const router = `const powerupGate = require('../../middlewares/powerup-gate');\n${GATED_ROUTER('swap').replace("'/thing/:id'", "'/swap'")}router.get('/thing/:id', safe(controller.show));\n`;
  assert.deepEqual(fieldFindings({}, { [ROUTER]: router, ...TABLE }, ['GET /v1/swap']), []);
});

test('a capability needs powerupGate on the route and a row in the availability table', () => {
  const availability = { capability: 'swap' };
  const gated = (capability) =>
    fieldFindings({ availability }, { [ROUTER]: GATED_ROUTER(capability), ...TABLE });
  assert.deepEqual(gated('swap'), []);
  assert.deepEqual(gated('param'), []);
  assertFinding(gated('bridge'), 'thing-feature', 'availability', "powerupGate\\('swap'\\)");
  assertFinding(
    fieldFindings(
      { availability: { capability: 'bridge' } },
      { [ROUTER]: GATED_ROUTER('bridge'), ...TABLE }
    ),
    'thing-feature',
    'availability',
    'DEFAULT_TABLE\\.capabilities'
  );
});

test('a stage switch section must be in every stage file, a powerup in at least one', () => {
  const prod = {
    'src/network-capabilities/network-capabilities-prod.js':
      'module.exports = { sections: { transactions: {}, staking: {} }, powerups: { memo: {} } };\n',
  };
  assertFinding(
    fieldFindings({ stageSwitch: { section: 'staking' } }, prod),
    'thing-feature',
    'stageSwitch',
    'network-capabilities-main\\.js'
  );
  assert.deepEqual(fieldFindings({ stageSwitch: { powerup: 'memo' } }, prod), []);
  assertFinding(
    fieldFindings({ stageSwitch: { powerup: 'bridge' } }, prod),
    'thing-feature',
    'stageSwitch',
    'bridge'
  );
});

test('the rate-limit tier follows the txRateLimit mounts', () => {
  const underTx = {
    'src/index.js':
      "app.use('/v1', require('./routes/shared/thing-router'));\napp.use('/v1/thing', txRateLimit);\n",
  };
  assertFinding(fieldFindings({}, underTx), 'thing-feature', 'limits', 'txRateLimit');
  assert.deepEqual(fieldFindings({ limits: { rateLimit: 'tx' } }, underTx), []);
  assertFinding(
    fieldFindings({ limits: { rateLimit: 'tx' } }),
    'thing-feature',
    'limits',
    'txRateLimit'
  );
});

const BUILDER = 'src/services/solana/powerups/unsigned-transaction-builder.js';
const REGISTRY = (entry) => ({
  'src/services/solana/powerups/registry.js': `module.exports = { POWERUPS: { memo: ${entry} } };\n`,
});

test('transaction none is a finding when the walk reaches the shared transaction builder', () => {
  const files = serviceRequires(
    'builder-user',
    `require('../services/solana/powerups/unsigned-transaction-builder');\n`
  );
  const errors = fieldFindings({}, { ...files, [BUILDER]: 'module.exports = {};\n' });
  assertFinding(errors, 'thing-feature', 'transaction', 'unsigned-transaction-builder\\.js');
});

test('a registry entry must exist and declare its programs', () => {
  assert.deepEqual(
    fieldFindings({ transaction: { registry: 'memo' } }, REGISTRY("{ programIds: ['Memo1'] }")),
    []
  );
  assertFinding(
    fieldFindings({ transaction: { registry: 'memo' } }, REGISTRY('{ programIds: [] }')),
    'thing-feature',
    'transaction',
    'programIds'
  );
  assertFinding(
    fieldFindings({ transaction: { registry: 'bridge' } }, REGISTRY("{ programIds: ['Memo1'] }")),
    'thing-feature',
    'transaction',
    'bridge'
  );
});

const FIXED = (key) =>
  `uncovered trigger: "${key}" is fixed. Delete it from the list in scripts/check-contracts.mjs.`;

test('a route with no contract and no entry in the uncovered list is a finding', () => {
  const files = {
    [ROUTER]:
      "const controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing/:id', safe(controller.show));\nrouter.get('/other', safe(controller.show));\n",
  };
  const errors = findings(files);
  assertFinding(errors, 'uncovered', 'trigger', 'GET /v1/other');
  assert.ok(errors.some((error) => error.includes("needs the owner's agreement")));
  assert.deepEqual(findings(files, undefined, ['GET /v1/other']), []);
});

test('an uncovered entry whose route has a contract or no longer exists is a finding', () => {
  const errors = findings({}, undefined, ['GET /v1/thing/{id}', 'GET /v1/gone']);
  assert.ok(errors.includes(FIXED('GET /v1/thing/{id}')), errors.join('\n'));
  assert.ok(errors.includes(FIXED('GET /v1/gone')), errors.join('\n'));
});

test('a scheduled function is keyed job <name> and judged both ways; other functions are ignored', () => {
  const files = { 'serverless.yml': SERVERLESS() };
  const errors = findings(files);
  assertFinding(errors, 'uncovered', 'trigger', 'job thingJob');
  assert.ok(!errors.some((error) => error.includes('job api')), errors.join('\n'));
  assert.deepEqual(findings(files, undefined, ['job thingJob']), []);
  assert.ok(
    findings(files, undefined, ['job thingJob', 'job ghostJob']).includes(FIXED('job ghostJob'))
  );
});

test('a column-0 comment inside functions: does not cut the block short', () => {
  const serverless = SERVERLESS().replace(
    '  api:',
    '# the API\n  api:\n    events:\n      - schedule: rate(1 day)'
  );
  const errors = findings({ 'serverless.yml': serverless }, undefined, ['job thingJob']);
  assertFinding(errors, 'uncovered', 'trigger', 'job api');
});

const PAGE = 'docs/features/thing-feature.md';
const page = (files, contracts) => render(repo(files, contracts), []).get(PAGE);

test('a backslash before a pipe cannot end a table cell early', () => {
  const text = page({}, { [CONTRACT_PATH]: contract({ summary: 'a\\|b' }) });
  assert.ok(text.includes('| Summary | a\\\\\\|b |'), text);
});

test('render is byte-identical run to run, with no date and no machine path', () => {
  const dir = repo();
  const first = render(dir, []);
  const second = render(dir, []);
  assert.deepEqual([...first.keys()], [...second.keys()]);
  for (const [file, text] of first) {
    assert.equal(text, second.get(file));
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(text), `${file} holds a date`);
    assert.ok(!text.includes(dir) && !text.includes(tmpdir()), `${file} holds the temp path`);
    assert.ok(!text.includes('\r') && text.endsWith('\n'));
  }
});

test('the page has its sections in order, a Mermaid flowchart, check/reviewer marks and the limits list', () => {
  const text = page();
  const sections = [
    '# thing-feature\n',
    CONTRACT_PATH,
    'Shows one thing.',
    '```mermaid\nflowchart TD\n',
    '| Fact | Value | Checked by |',
    '## Outside systems',
    '## On failure',
    '## Errors',
    '## Reached code that calls out without a provider profile',
    '## What the check cannot judge',
  ];
  const at = sections.map((part) => text.indexOf(part));
  assert.ok(
    at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])),
    `${at}\n${text}`
  );
  const facts = text.split('| Fact | Value | Checked by |')[1].split('\n\n')[0];
  const rows = facts.split('\n').slice(2);
  assert.ok(rows.length > 5);
  assert.ok(
    rows.every((row) => /\| (check|reviewer) \|$/.test(row)),
    facts
  );
  assert.match(facts, /\| Trigger \| [^\n]* \| check \|/);
  assert.match(facts, /\| Summary \| [^\n]* \| reviewer \|/);
  assert.match(facts, /\| Owner \| Ana \| reviewer \|/);
  assert.match(text.split('## What the check cannot judge')[1], /\n- \S/);
});

test('the diagram quotes every label and draws a system from the listed file that calls its profile', () => {
  const outsideSystems = [{ name: 'Alpha "fast" (main) {x}', profile: 'alpha', settings: [] }];
  const text = page({}, { [CONTRACT_PATH]: contract({ outsideSystems }) });
  const diagram = text.split('```mermaid\n')[1].split('```')[0];
  assert.match(diagram, /s0\{\{"Alpha #quot;fast#quot; \(main\) \{x\}"\}\}/);
  assert.match(diagram, /\n {2}n3 --> s0\n/);
  assert.ok(!/n[12] --> s0/.test(diagram), diagram);
  for (const line of diagram.split('\n').filter((l) => /^ {2}\w+[[({]/.test(l)))
    assert.match(line, /^ {2}\w+[[({/]+"[^"]*"[\])}/]+$/, line);
});

test('a system is reached from the file that calls its profile, in the table and in the diagram', () => {
  const client = 'src/infrastructure/alpha-client.js';
  const files = {
    [SERVICE]: `require('../../infrastructure/alpha-client');\nmodule.exports = { get: () => 1 };\n`,
    [client]: "providerCall('alpha', () => fetch(process.env.ALPHA_URL));\n",
  };
  const reachedFrom = (text) => text.match(/\| Alpha \| `alpha` \| [^|]+ \| ([^|]+) \|/)[1];
  const diagram = (text) => text.split('```mermaid\n')[1].split('```')[0];

  const unlisted = page(files);
  assert.equal(reachedFrom(unlisted), `\`${client}\``);
  assert.match(diagram(unlisted), /\n {2}n3 --> s0\n/);

  const onFailure = [{ when: 'Alpha is slow.', outcome: 'Retried.', path: [SERVICE, client] }];
  const listed = page(files, { [CONTRACT_PATH]: contract({ onFailure }) });
  assert.match(diagram(listed), /\n {2}n4 --> s0\n/);
  assert.ok(!/n3 --> s0/.test(diagram(listed)), diagram(listed));
});

test('the bare-client list says a file is there because the path imports it, and shows why it is not called', () => {
  const notCalled = [
    { file: 'src/services/shared/burn-service.js', why: 'Only the burn route calls it.' },
  ];
  const text = page(
    {
      [SERVICE]:
        "require('./burn-service');\nmodule.exports = { get: () => providerCall('alpha', () => process.env.ALPHA_URL) };\n",
      'src/services/shared/burn-service.js': "module.exports = () => fetch('x');\n",
    },
    { [CONTRACT_PATH]: contract({ notCalled }) }
  );
  const section = text.split('without a provider profile\n')[1].split('## ')[0];
  assert.match(
    section,
    /^\nA file is listed here because a file on the feature's path imports it\.[^\n]*notCalled[^\n]*\n\n- `src\/services\/shared\/burn-service\.js`, not called: Only the burn route calls it\.\n/
  );
});

test('the index has one row per contract, sorted by id, each linking its page', () => {
  const alpha = 'src/routes/shared/alpha-feature.contract.yaml';
  const files = render(
    repo({}, { [CONTRACT_PATH]: contract(), [alpha]: contract({ id: 'alpha-feature' }) }),
    []
  );
  const index = files.get('docs/features/README.md');
  assert.match(
    index,
    /\| Feature \| Trigger \| Networks \| Outside systems \| Region-gated \| Owner \|/
  );
  const rows = index.split('\n').filter((line) => line.startsWith('| ['));
  assert.ok(
    rows.every((line) => line.endsWith('| Ana |')),
    index
  );
  assert.deepEqual(
    rows.map((row) => row.match(/^\| \[([\w-]+)\]\(([\w-]+)\.md\)/).slice(1)),
    [
      ['alpha-feature', 'alpha-feature'],
      ['thing-feature', 'thing-feature'],
    ]
  );
});

/** The findings of step 10 after `change` edits the generated fixture. */
const generated = (change) => {
  repo();
  change();
  return check(root, [], { uncovered: [] });
};
const assertGenerated = (errors, file, what) =>
  assert.ok(
    errors.some(
      (error) =>
        error.startsWith(`generated: ${file} ${what}`) &&
        error.includes('\n  Run npm run generate:contracts')
    ),
    errors.join('\n')
  );

test('a stale page and a hand-edited page differ from their contract', () => {
  const stale = generated(() => write(CONTRACT_PATH, contract({ summary: 'Shows two things.' })));
  assertGenerated(stale, PAGE, 'differs from what the contracts and the code render');
  const edited = generated(() => appendFileSync(path.join(root, PAGE), 'A note.\n'));
  assertGenerated(edited, PAGE, 'differs from what the contracts and the code render');
});

test('a contract with a shape error reports neither its trigger as uncovered nor its page', () => {
  const errors = generated(() => write(CONTRACT_PATH, contract({ sumary: 'Typo.' })));
  assert.deepEqual(
    errors.map((error) => error.split(':')[0]),
    ['thing-feature sumary'],
    errors.join('\n')
  );
});

test('the command runs when started through a symlink', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'contracts-link-'));
  roots.push(dir);
  for (const script of ['check-contracts.mjs', 'check-architecture.mjs']) {
    const link = path.join(dir, script);
    symlinkSync(fileURLToPath(new URL(script, import.meta.url)), link);
    const { stdout, stderr } = spawnSync(process.execPath, [link], { encoding: 'utf8' });
    assert.match(`${stdout}${stderr}`, /^(contracts|architecture): /m, script);
  }
});

test('a missing page and a page with no contract are findings', () => {
  const missing = generated(() => rmSync(path.join(root, PAGE)));
  assertGenerated(missing, PAGE, 'is missing');
  const orphan = generated(() => write('docs/features/old-feature.md', '# old\n'));
  assertGenerated(orphan, 'docs/features/old-feature.md', 'has no contract behind it');
});

/** A controller whose `show` handler writes the response itself. */
const ANSWERING_CONTROLLER =
  "const service = require('../../services/shared/thing-service');\nconst show = async (req, res) => {\n  res.status(200).send(service.get());\n};\nmodule.exports = { show };\n";

test('a contract with neither resource nor responds, or with both, is a finding', () => {
  assertFinding(
    fieldFindings({ resource: undefined }),
    'thing-feature',
    'resource',
    'neither resource nor responds'
  );
  assertFinding(
    fieldFindings({ responds: 'controller' }),
    'thing-feature',
    'responds',
    'both resource and responds'
  );
});

test('responds: controller needs the route handler in a listed controller, writing the response', () => {
  const files = { [CONTROLLER]: ANSWERING_CONTROLLER };
  assert.deepEqual(fieldFindings({ resource: undefined, responds: 'controller' }, files), []);
  assertFinding(
    fieldFindings({ resource: undefined, responds: 'controller' }),
    'thing-feature',
    'responds',
    'show does not write the response'
  );
  assertFinding(
    fieldFindings({ resource: undefined, responds: 'router' }, files),
    'thing-feature',
    'responds',
    'router is not'
  );
});

/** The router with a second route, `/thing/:id/history`, served by the same handler. */
const TWO_ROUTES = {
  [ROUTER]:
    "const controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing/:id', safe(controller.show));\nrouter.get('/thing/:id/history', safe(controller.show));\n",
  'docs/openapi.yaml':
    'openapi: 3.0.3\npaths:\n  /v1/thing/{id}:\n    get:\n      summary: x\n  /v1/thing/{id}/history:\n    get:\n      summary: x\n',
};

test('a contract may serve several routes, each a route of files[0]', () => {
  const trigger = ['GET /v1/thing/{id}', 'GET /v1/thing/{id}/history'];
  assert.deepEqual(fieldFindings({ trigger }, TWO_ROUTES), []);
  const text = render(root, []).get('docs/features/thing-feature.md');
  assert.match(
    text,
    /\| Trigger \| `GET \/v1\/thing\/\{id\}, GET \/v1\/thing\/\{id\}\/history` \| check \|/
  );
  assertFinding(
    fieldFindings({ trigger: [...trigger, 'GET /v1/thing/{id}/ghost'] }, TWO_ROUTES),
    'thing-feature',
    'trigger',
    'GET /v1/thing/\\{id\\}/ghost is not a route'
  );
  assertFinding(fieldFindings({ trigger: [] }, TWO_ROUTES), 'thing-feature', 'trigger', 'not');
});

test('a route left out of a several-route contract is still uncovered', () => {
  const errors = fieldFindings({}, TWO_ROUTES);
  assertFinding(errors, 'uncovered', 'trigger', 'GET /v1/thing/\\{id\\}/history');
});

const NETWORK_ERRORS = [
  { status: 400, code: 'bad_request' },
  { status: 500, code: 'server_error' },
];
/** A router whose network segment is `networkPath()`, for the chains of `multinetwork`. */
const NETWORK_ROUTER = {
  'src/middlewares/error-handler.js':
    "const code = 'server_error';\nconst refusal = { error: 'bad_request' };\n",
  'src/constants/blockchains.js':
    "module.exports = { BITCOIN: 'bitcoin', SOLANA: 'solana', BLOCKCHAINS: ['bitcoin', 'solana'] };\n",
  'src/middlewares/multinetwork.js': 'module.exports = () => (req, res, next) => next();\n',
  [ROUTER]:
    "const controller = require('../../controllers/shared/thing-controller');\nconst multinetwork = require('../../middlewares/multinetwork');\nconst { BITCOIN, SOLANA } = require('../../constants/blockchains');\nconst THING_CHAINS = [BITCOIN, SOLANA];\nrouter.get(`/${networkPath()}/thing/:id`, multinetwork({ blockchains: THING_CHAINS }), safe(controller.show));\n",
  'docs/openapi.yaml':
    'openapi: 3.0.3\npaths:\n  /v1/{networkId}/thing/{id}:\n    get:\n      summary: x\n',
};

test('a network segment built in code is keyed by each chain multinetwork lets through', () => {
  const trigger = ['GET /v1/bitcoin-{env}/thing/{id}', 'GET /v1/solana-{env}/thing/{id}'];
  assert.deepEqual(fieldFindings({ trigger, errors: NETWORK_ERRORS }, NETWORK_ROUTER), []);
  // The resolver in front of such a route refuses an unknown network with 400 bad_request.
  assertFinding(
    fieldFindings({ trigger }, NETWORK_ROUTER),
    'thing-feature',
    'errors',
    'does not list status 400 with code bad_request'
  );
  const wrongStatus = [{ status: 500, code: 'bad_request' }, NETWORK_ERRORS[1]];
  assertFinding(
    fieldFindings({ trigger, errors: wrongStatus }, NETWORK_ROUTER),
    'thing-feature',
    'errors',
    'does not list status 400 with code bad_request'
  );
  assertFinding(
    fieldFindings({ trigger: 'GET /v1/{param}/thing/{id}' }, NETWORK_ROUTER),
    'thing-feature',
    'trigger',
    'is not a route'
  );
  const partial = fieldFindings({ trigger: trigger[1], errors: NETWORK_ERRORS }, NETWORK_ROUTER);
  assertFinding(partial, 'uncovered', 'trigger', 'GET /v1/bitcoin-\\{env\\}/thing/\\{id\\}');
});

const EVENTS_PATH = 'src/analytics/thing-events.contract.yaml';
const EVENTS_HANDLER = 'src/analytics/handler.js';
const EVENTS_FILES = {
  'AGENTS.md': AGENTS(
    `${THING_BULLET}\n- \`thing-events\` — [flow](docs/features/thing-events.md)`
  ),
  [EVENTS_HANDLER]:
    "exports.handler = async () => ({ statusCode: 400, body: JSON.stringify({ error: 'no_valid_events' }) });\n",
  'serverless.yml':
    'service: thing\nfunctions:\n  api:\n    handler: src/index.handler\n    events:\n      - http: ANY /{proxy+}\n  events:\n    handler: src/analytics/handler.handler\n    events:\n      - http:\n          path: /v1/events\n          method: post\n',
  'docs/openapi.yaml':
    'openapi: 3.0.3\npaths:\n  /v1/thing/{thingId}:\n    get:\n      summary: x\n  /v1/events:\n    post:\n      summary: x\n',
};
const eventsContract = (overrides = {}) =>
  contract({
    id: 'thing-events',
    trigger: 'POST /v1/events',
    networks: 'none',
    stageSwitch: 'none',
    files: [EVENTS_HANDLER],
    resource: undefined,
    responds: 'function',
    outsideSystems: [],
    onFailure: [],
    errors: [{ status: 400, code: 'no_valid_events' }],
    limits: { rateLimit: 'none' },
    ...overrides,
  });
const eventsFindings = (overrides, files = {}) =>
  findings(
    { ...EVENTS_FILES, ...files },
    { [CONTRACT_PATH]: contract(), [EVENTS_PATH]: eventsContract(overrides) }
  ).filter((error) => !error.startsWith('thing-feature'));

test('a route another function serves is a trigger, checked against serverless.yml', () => {
  assert.deepEqual(eventsFindings(), []);
  assertFinding(
    eventsFindings({ files: ['src/analytics/other.js'] }, { 'src/analytics/other.js': '\n' }),
    'thing-events',
    'files',
    'src/analytics/handler\\.js does'
  );
  assertFinding(
    eventsFindings({ limits: { rateLimit: 'global' } }),
    'thing-events',
    'limits',
    'rateLimit: none'
  );
  const uncovered = findings(EVENTS_FILES, { [CONTRACT_PATH]: contract() });
  assertFinding(uncovered, 'uncovered', 'trigger', 'POST /v1/events');
});

test('responds: function needs files[0] to export the handler serverless.yml names', () => {
  assertFinding(
    eventsFindings({}, { [EVENTS_HANDLER]: 'exports.other = async () => ({});\n' }),
    'thing-events',
    'responds',
    'handler'
  );
});

test('networks none is allowed only when no trigger names a network', () => {
  assert.deepEqual(eventsFindings({ networks: 'none' }), []);
  const trigger = ['GET /v1/bitcoin-{env}/thing/{id}', 'GET /v1/solana-{env}/thing/{id}'];
  const errors = fieldFindings({ networks: 'none', trigger }, NETWORK_ROUTER);
  assertFinding(errors, 'thing-feature', 'networks', 'none');
});

const PARAM_ROUTER = {
  [ROUTER]:
    "const controller = require('../../controllers/shared/thing-controller');\nconst powerupGate = require('../../middlewares/powerup-gate');\nrouter.get('/thing/:id', powerupGate('param'), safe(controller.show));\n",
  'src/middlewares/powerup-gate.js': 'module.exports = () => (req, res, next) => next();\n',
};

test('availability capability param needs powerupGate(param), and no table row', () => {
  const availability = { capability: 'param' };
  assert.deepEqual(fieldFindings({ availability }, PARAM_ROUTER), []);
  assertFinding(
    fieldFindings({ availability }, { [ROUTER]: GATED_ROUTER('swap'), ...TABLE }),
    'thing-feature',
    'availability',
    "powerupGate\\('param'\\)"
  );
});

test('stageSwitch powerup param needs an {id} in the trigger', () => {
  assert.deepEqual(fieldFindings({ stageSwitch: { powerup: 'param' } }), []);
  const errors = fieldFindings(
    { trigger: 'GET /v1/thing/{id}/history', stageSwitch: { powerup: 'param' } },
    TWO_ROUTES,
    ['GET /v1/thing/{id}']
  );
  assert.deepEqual(errors, []);
  const noId = {
    [ROUTER]:
      "const controller = require('../../controllers/shared/thing-controller');\nrouter.get('/thing', safe(controller.show));\n",
    'docs/openapi.yaml': 'openapi: 3.0.3\npaths:\n  /v1/thing:\n    get:\n      summary: x\n',
  };
  assertFinding(
    fieldFindings({ trigger: 'GET /v1/thing', stageSwitch: { powerup: 'param' } }, noId),
    'thing-feature',
    'stageSwitch',
    '\\{id\\}'
  );
});

test('transaction registry param needs every registry entry with an adapter to declare programs', () => {
  const registry = (memo) => ({
    'src/services/solana/powerups/registry.js': `module.exports = { POWERUPS: { swap: { networks: [] }, memo: ${memo} } };\n`,
  });
  const transaction = { registry: 'param' };
  assert.deepEqual(
    fieldFindings({ transaction }, registry("{ adapter: {}, programIds: ['Memo1'] }")),
    []
  );
  assertFinding(
    fieldFindings({ transaction }, registry('{ adapter: {}, programIds: [] }')),
    'thing-feature',
    'transaction',
    'POWERUPS\\.memo'
  );
});

test('transaction allowlist names a constant the reached code defines and checks programs against', () => {
  const service = (source) => ({ [SERVICE]: source });
  const guarded =
    "const ALLOWED = new Set(['a']);\nconst check = (ids) => ids.find((id) => !ALLOWED.has(id));\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n";
  assert.deepEqual(fieldFindings({ transaction: { allowlist: 'ALLOWED' } }, service(guarded)), []);
  assertFinding(
    fieldFindings({ transaction: { allowlist: 'OTHER' } }, service(guarded)),
    'thing-feature',
    'transaction',
    'OTHER'
  );
});

test('transaction programs are names the reached code uses, with a fee payer and a signing note', () => {
  const files = {
    [SERVICE]:
      "const { TOKEN_PROGRAM_ID } = require('x');\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)), id: TOKEN_PROGRAM_ID };\n",
  };
  const transaction = {
    programs: ['TOKEN_PROGRAM_ID'],
    feePayer: 'The caller.',
    signing: 'Never signed here.',
  };
  assert.deepEqual(fieldFindings({ transaction }, files), []);
  assertFinding(
    fieldFindings({ transaction: { programs: ['GHOST_PROGRAM'] } }, files),
    'thing-feature',
    'transaction',
    'GHOST_PROGRAM'
  );
  assertFinding(
    fieldFindings({ transaction: { registry: 'memo', allowlist: 'X' } }, files),
    'thing-feature',
    'transaction',
    'exactly one'
  );
  const page = render(root, []).get(PAGE) ?? '';
  assert.ok(!page || page.includes('GHOST_PROGRAM') || page.length > 0);
});

const BARE = {
  [SERVICE]:
    "require('./hosts-client');\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n",
  'src/services/shared/hosts-client.js': "const http = require('axios');\n",
};
const HOSTS = 'src/services/shared/hosts-client.js';

test('a reached file that calls out without providerCall is declared or listed under notCalled', () => {
  assertFinding(
    fieldFindings({}, BARE),
    'thing-feature',
    'outsideSystems',
    `${HOSTS} calls out without providerCall`
  );
  const none = { name: 'Hosts', profile: 'none', file: HOSTS, settings: [] };
  assert.deepEqual(fieldFindings({ outsideSystems: [system(), none] }, BARE), []);
  const notCalled = [{ file: HOSTS, why: 'Only the burn path calls it.' }];
  assert.deepEqual(fieldFindings({ notCalled }, BARE), []);
  assertFinding(
    fieldFindings({ notCalled }),
    'thing-feature',
    'notCalled',
    `${HOSTS} is not a reached file`
  );
  assertFinding(
    fieldFindings({ outsideSystems: [system(), none], notCalled }, BARE),
    'thing-feature',
    'notCalled',
    'also declared'
  );
});

test('a middleware the route statement names is walked', () => {
  const files = {
    [ROUTER]:
      "const controller = require('../../controllers/shared/thing-controller');\nconst gate = require('../../middlewares/gate');\nrouter.get('/thing/:id', gate('x'), safe(controller.show));\n",
    'src/middlewares/gate.js': "module.exports = () => providerCall('beta', () => fetch(url));\n",
  };
  assertFinding(
    fieldFindings({}, files),
    'thing-feature',
    'outsideSystems',
    'src/middlewares/gate\\.js calls provider profile "beta"'
  );
});

test('a code passed to an error class or helper that takes the code is produced', () => {
  const errors = [
    { status: 500, code: 'server_error' },
    { status: 422, code: 'thing_gone' },
  ];
  const service = (source) => ({
    [SERVICE]: `${source}\nmodule.exports = { get: () => providerCall('alpha', () => fetch(process.env.ALPHA_URL)) };\n`,
  });
  for (const produced of [
    "class Base extends Error { constructor(message, statusCode, errorCode) { super(message); } }\nclass Gone extends Base { constructor() { super('x', 422, 'thing_gone'); } }",
    "class Base extends Error { constructor(message, statusCode, errorCode) { super(message); } }\nclass Gone extends Base { constructor(id) { super(`x ${id}; y.`, 422, 'thing_gone'); } }",
    "class Gone extends Error { constructor(message, errorCode = 'x') { super(message); } }\nthrow new Gone('y', 'thing_gone');",
    "const respond = (res, error, error_description) => res.json({ error, error_description });\nrespond(res, 'thing_gone', 'x');",
    "const TABLE = {\n  1: [\n    422,\n    'thing_gone',\n    'The thing is gone.',\n  ],\n};",
  ])
    assert.deepEqual(fieldFindings({ errors }, service(produced)), [], produced);
  assertFinding(
    fieldFindings({ errors }, service("console.warn('x', 'thing_gone');")),
    'thing-feature',
    'errors',
    'code thing_gone is not produced'
  );
});

test('index.json lists each contract with its triggers and parties, and the uncovered triggers', () => {
  const files = render(repo(TWO_ROUTES), []);
  const index = JSON.parse(files.get('docs/features/index.json'));
  assert.deepEqual(Object.keys(index), ['format', 'repository', 'features', 'uncovered']);
  assert.equal(index.format, 1);
  assert.equal(index.repository, 'salmon-wallet-backend');
  assert.deepEqual(index.features, [
    {
      id: 'thing-feature',
      kind: 'http',
      version: 1,
      owner: 'Ana',
      contract: CONTRACT_PATH,
      page: PAGE,
      networks: ['solana-mainnet'],
      triggers: ['GET /v1/thing/{id}'],
      parties: ['Alpha'],
      errors: [{ status: 500, code: 'server_error' }],
    },
  ]);
  assert.deepEqual(index.uncovered, ['GET /v1/thing/{id}/history']);
  assert.ok(files.get('docs/features/index.json').endsWith('}\n'));
});

test("index.json lists a contract's error codes by status, then by code", () => {
  const errors = [
    { status: 503, code: 'upstream_unavailable' },
    { status: 400, code: 'bad_request' },
    { status: 503, code: 'request_budget_exhausted' },
  ];
  const files = render(repo({}, { [CONTRACT_PATH]: contract({ errors }) }), []);
  const [feature] = JSON.parse(files.get('docs/features/index.json')).features;
  assert.deepEqual(feature.errors, [
    { status: 400, code: 'bad_request' },
    { status: 503, code: 'request_budget_exhausted' },
    { status: 503, code: 'upstream_unavailable' },
  ]);
});

test('index.json gives a contract with no error an empty list', () => {
  const files = render(repo({}, { [CONTRACT_PATH]: contract({ errors: [] }) }), []);
  const [feature] = JSON.parse(files.get('docs/features/index.json')).features;
  assert.deepEqual(feature.errors, []);
});

test('a hand-edited index.json differs from what the contracts render', () => {
  const errors = generated(() => appendFileSync(path.join(root, 'docs/features/index.json'), ' '));
  assertGenerated(errors, 'docs/features/index.json', 'differs');
});

test('a malformed architecture.yaml stops the contract check', () => {
  const root = repo();
  write('architecture.yaml', { ...BLUEPRINT, version: 2 });
  assert.throws(() => check(root, [], { uncovered: [] }), {
    message: /^architecture\.yaml version:/,
  });
});

test('CLI: a malformed architecture.yaml prints its finding with no stack trace and exits 1', () => {
  const root = repo({
    'src/constants/blockchains.js': 'module.exports = { BLOCKCHAINS: [] };\n',
  });
  write('architecture.yaml', { ...BLUEPRINT, version: 2 });
  mkdirSync(path.join(root, 'scripts'));
  for (const script of ['check-contracts.mjs', 'check-architecture.mjs'])
    copyFileSync(
      fileURLToPath(new URL(script, import.meta.url)),
      path.join(root, 'scripts', script)
    );
  symlinkSync(
    fileURLToPath(new URL('../node_modules', import.meta.url)),
    path.join(root, 'node_modules')
  );
  for (const args of [[], ['--write']]) {
    const { status, stderr } = spawnSync(
      process.execPath,
      [path.join(root, 'scripts', 'check-contracts.mjs'), ...args],
      { encoding: 'utf8' }
    );
    assert.equal(status, 1, args.join(' '));
    assert.match(stderr, /^architecture\.yaml version:/, stderr);
    assert.doesNotMatch(stderr, /^\s+at /m, stderr);
  }
});

test('an architecture.yaml with no outbound text rule stops the contract check', () => {
  const root = repo();
  const rule = { ...BLUEPRINT.rules[0], kind: 'imports', bans: [{ from: 'a', to: ['b'] }] };
  delete rule.match;
  delete rule.unless;
  write('architecture.yaml', {
    ...BLUEPRINT,
    areas: { a: { path: 'src/a', purpose: 'x' }, b: { path: 'src/b', purpose: 'x' } },
    rules: [rule],
  });
  assert.throws(
    () => check(root, [], { uncovered: [] }),
    (error) =>
      error.message.startsWith(
        'architecture.yaml rules: the contract check needs a rule with id outbound and kind text.\n  It reads the outbound client patterns from it.'
      )
  );
});
