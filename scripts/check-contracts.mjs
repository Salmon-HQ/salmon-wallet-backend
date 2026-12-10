#!/usr/bin/env node
/**
 * Feature contracts agree with the code. A contract (`<id>.contract.yaml`,
 * next to the file that declares the feature's trigger) names the route or
 * scheduled function, the files a request passes through, the outside
 * systems it reaches, its errors and its limits. This check reads the code
 * and fails when a contract says something the code does not do.
 *
 * Each value is checked against the place that already holds it (the route
 * table, docs/openapi.yaml, serverless.yml, profiles.js, the network list,
 * the stage files, the availability table, the Powerup registry, AGENTS.md):
 * a contract references those sources, it never copies them.
 *
 * To fix a finding: change the contract to say what the code does, or change
 * the code. Every finding names the feature, the field and the fix.
 *
 * Each contract also renders one page, docs/features/<id>.md, with a flow
 * diagram, plus the index docs/features/README.md. The check fails when a
 * committed page differs from what its contract renders.
 *
 * Usage: node scripts/check-contracts.mjs            (check)
 *        node scripts/check-contracts.mjs --write    (regenerate docs/features/)
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CORE_SCHEMA,
  defineMappingTag,
  defineScalarTag,
  defineSequenceTag,
  load,
  mapTag,
  seqTag,
} from 'js-yaml';

import {
  documentedRoutes,
  opensBareClient,
  resolveModule,
  againstList,
  routeTable,
  shape,
} from './check-architecture.mjs';

/**
 * Routes and scheduled functions with no contract yet. The list only shrinks: a new
 * trigger gets a contract, and an entry whose trigger has one fails until it is deleted.
 */
export const UNCOVERED_TRIGGERS = [
  'GET /health',
  'GET /status',
  'GET /v1/bitcoin-{env}/account/{address}/transactions',
  'GET /v1/bitcoin-{env}/account/{address}/utxo',
  'GET /v1/chart/{coinId}',
  'GET /v1/chart/{platform}/contract/{address}',
  'GET /v1/coin/{coinId}',
  'GET /v1/coin/{platform}/contract/{address}',
  'GET /v1/dapp/metadata',
  'GET /v1/exchange-rates',
  'GET /v1/networks',
  'GET /v1/solana-{env}/account/{address}/stakes',
  'GET /v1/solana-{env}/ft/search',
  'GET /v1/solana-{env}/ft/swap/build',
  'GET /v1/solana-{env}/ft/verified',
  'GET /v1/solana-{env}/nft',
  'GET /v1/solana-{env}/powerups/availability',
  'GET /v1/solana-{env}/powerups/{id}/build',
  'GET /v1/solana-{env}/skr/stake',
  'GET /v1/{param}/account/{address}/balance',
  'POST /v1/solana-{env}/nft/{mintAddress}',
  'POST /v1/solana-{env}/nft/{mintAddress}/transfer',
  'job listTokensJob',
  'job recordSkrSharePriceJob',
  'job refreshPricesJob',
  'job refreshSanctionsJob',
];

const SUFFIX = '.contract.yaml';
const REQUIRED = [
  'version',
  'owner',
  'id',
  'kind',
  'summary',
  'trigger',
  'networks',
  'availability',
  'stageSwitch',
  'files',
  'resource',
  'outsideSystems',
  'cache',
  'onFailure',
  'errors',
  'limits',
  'transaction',
];
const OPTIONAL = ['uses', 'providerChoice', 'simulation', 'fallbackProvider'];
/** Contract format versions this check reads (FR-002). */
const VERSIONS = [1];
const KINDS = ['http', 'job'];
const SETTING = /^[A-Z][A-Z0-9_]*$/;
const REQUIRE = /require\(\s*['"](\.[^'"]+)['"]\s*\)/g;
const BOUND_REQUIRE =
  /(?:const|let|var)\s+(\{[^}]*\}|\w+)\s*=\s*require\(\s*['"](\.[^'"]+)['"]\s*\)/g;
const LITERAL_CALL = /providerCall\(\s*(['"`])([\w-]+)\1/g;
const DYNAMIC_CALL = /providerCall\(\s*(?!(['"`])[\w-]+\1)/;
const ENV = /process\.env(?:\.(\w+)|\[\s*['"](\w+)['"]\s*\])/g;
/** A string literal (kept) or a comment (dropped); a quote never spans lines outside a template. */
const STRING_OR_COMMENT =
  /'(?:\\.|[^'\\\n])*'|"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;
const requireFrom = createRequire(import.meta.url);
const ORDER_FIX =
  'List the files in the order a request passes through them; each one requires the next.';

const finding = (id, field, what, fix) => `${id} ${field}: ${what}\n  ${fix}`;

/** FR-003: an address (a scheme, a host with a path or a query value, credentials before a host), or a token-shaped run of 20+ with a digit. */
const looksSecret = (text) =>
  text.includes('://') ||
  /\b[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S|\?\S*=)/i.test(text) ||
  /[^\s:@]+:[^\s@]+@[\w.-]+\.[a-z]{2,}/i.test(text) ||
  [...text.matchAll(/[A-Za-z0-9_+=-]{20,}/g)].some(([run]) => /\d/.test(run));

/**
 * R03: the source with its comments removed, so a word in a comment is never read as code.
 * ponytail: a quote inside a regex literal can hide the rest of its line; parse with acorn
 * if a file ever loses a require that way.
 */
const stripComments = (source) =>
  source.replace(STRING_OR_COMMENT, (text) => (/^['"`]/.test(text) ? text : ' '));
const readSource = (root, file) => stripComments(readFileSync(path.join(root, file), 'utf8'));

const isMapping = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string';
/** R09: each type a contract value can have, and how a finding names it. */
const TYPES = {
  text: [isText, 'a string'],
  number: [Number.isFinite, 'a number'],
  texts: [(value) => Array.isArray(value) && value.every(isText), 'a list of strings'],
  mapping: [isMapping, 'a mapping'],
  mappings: [(value) => Array.isArray(value) && value.every(isMapping), 'a list of mappings'],
  mappingOrNone: [(value) => value === 'none' || isMapping(value), 'a mapping or none'],
};
const FIELD_TYPES = {
  summary: 'text',
  owner: 'text',
  resource: 'text',
  networks: 'texts',
  files: 'texts',
  uses: 'texts',
  cache: 'mappingOrNone',
  limits: 'mappingOrNone',
  errors: 'mappings',
  outsideSystems: 'mappings',
  onFailure: 'mappings',
};
/** The keys a nested mapping may hold, with their types. */
const NESTED = {
  trigger: { function: 'text', schedule: 'text' },
  cache: { what: 'text', where: 'text', ttlSeconds: 'number', file: 'text' },
  errors: { status: 'number', code: 'text' },
  outsideSystems: {
    name: 'text',
    profile: 'text',
    settings: 'texts',
    file: 'text',
    through: 'text',
  },
  onFailure: { when: 'text', outcome: 'text', errors: 'texts', path: 'texts' },
};

const typeFindings = (id, contract) => {
  const types = { ...FIELD_TYPES, trigger: contract.kind === 'job' ? 'mapping' : 'text' };
  const fix = 'Write the type data-model.md gives this key.';
  return Object.entries(types)
    .filter(([field]) => field in contract)
    .flatMap(([field, type]) => {
      const value = contract[field];
      const [ok, what] = TYPES[type];
      if (!ok(value)) return [finding(id, field, `is not ${what}.`, fix)];
      const keys = NESTED[field];
      if (!keys || !(isMapping(value) || Array.isArray(value))) return [];
      return [value].flat().flatMap((item) =>
        Object.entries(item).flatMap(([key, inner]) => {
          if (!(key in keys))
            return [
              finding(
                id,
                field,
                `${key} is not a key of ${field}.`,
                `Keys: ${Object.keys(keys).join(', ')}.`
              ),
            ];
          const [innerOk, innerWhat] = TYPES[keys[key]];
          return innerOk(inner) ? [] : [finding(id, field, `${key} is not ${innerWhat}.`, fix)];
        })
      );
    });
};

const strings = (value) =>
  typeof value === 'string'
    ? [value]
    : value && typeof value === 'object'
      ? Object.values(value).flatMap(strings)
      : [];

export const loadContracts = (root) =>
  readdirSync(path.join(root, 'src'), { recursive: true })
    .map((file) => `src/${file.split(path.sep).join('/')}`)
    .filter((file) => file.endsWith(SUFFIX))
    .sort()
    .map((file) => {
      try {
        return { path: file, contract: load(readFileSync(path.join(root, file), 'utf8')) };
      } catch (error) {
        return { path: file, error: error.message.split('\n')[0] };
      }
    });

/** Step 1: a contract that is not a mapping with exactly the known keys is not judged further. */
const shapeFindings = ({ path: file, contract, error }) => {
  const stem = path.basename(file, SUFFIX);
  if (error)
    return [finding(stem, 'file', `${file} is not valid YAML (${error}).`, 'Fix the YAML syntax.')];
  if (!contract || typeof contract !== 'object' || Array.isArray(contract))
    return [
      finding(stem, 'file', `${file} is not a mapping.`, 'A contract is one YAML mapping of keys.'),
    ];
  const id = typeof contract.id === 'string' ? contract.id : stem;
  return [
    ...Object.keys(contract)
      .filter((key) => !REQUIRED.includes(key) && !OPTIONAL.includes(key))
      .map((key) =>
        finding(
          id,
          key,
          'is not a contract key.',
          `Fix its spelling or remove it. Keys: ${[...REQUIRED, ...OPTIONAL].join(', ')}.`
        )
      ),
    ...REQUIRED.filter((key) => !(key in contract)).map((key) =>
      finding(id, key, 'is missing.', 'Every contract carries this key (data-model.md).')
    ),
    ...('version' in contract && !VERSIONS.includes(contract.version)
      ? [
          finding(
            id,
            'version',
            `${contract.version} is not a contract format version this check knows.`,
            `Known versions: ${VERSIONS.join(', ')}.`
          ),
        ]
      : []),
    ...('kind' in contract && !KINDS.includes(contract.kind)
      ? [
          finding(
            id,
            'kind',
            `${contract.kind} is not a kind this check knows.`,
            `Kinds: ${KINDS.join(', ')}.`
          ),
        ]
      : []),
    ...typeFindings(id, contract),
    ...(isText(contract.owner) && !contract.owner.trim()
      ? [
          finding(
            id,
            'owner',
            'is empty.',
            'Name the person who answers whether the page is still right.'
          ),
        ]
      : []),
  ];
};

/** Step 2: no addresses or credentials, and settings are variable names. */
const secretFindings = (contract) => [
  ...Object.entries(contract)
    .filter(([, value]) => strings(value).some(looksSecret))
    .map(([key]) =>
      finding(
        contract.id,
        key,
        'holds a value that looks like a URL or a credential.',
        'Contracts hold setting names only (FR-003).'
      )
    ),
  ...(Array.isArray(contract.outsideSystems) ? contract.outsideSystems : [])
    .flatMap((system) => system?.settings ?? [])
    .filter((setting) => !SETTING.test(setting))
    .map((setting) =>
      finding(
        contract.id,
        'outsideSystems',
        `setting ${setting} is not an environment variable name.`,
        'Write the name the code reads from process.env, in upper case (A-Z, 0-9, _).'
      )
    ),
];

/** Step 3: id = file name, unique, and tied to its AGENTS.md bullet and generated page. */
const identityFindings = (root, loaded, all) => {
  const agents = readFileSync(path.join(root, 'AGENTS.md'), 'utf8');
  const section = agents.split('## API contracts')[1]?.split('Internal contracts')[0] ?? '';
  const bullets = new Map(
    section
      .split('\n')
      .map((line) => [line.match(/^- `([^`]+)`/)?.[1], line])
      .filter(([id]) => id)
  );
  const errors = [];
  const byId = new Map();
  for (const { path: file, contract } of loaded) {
    const { id } = contract;
    byId.set(id, [...(byId.get(id) ?? []), file]);
    if (path.basename(file, SUFFIX) !== id)
      errors.push(
        finding(
          id,
          'id',
          `differs from the file name ${file}.`,
          `Name the file ${id}${SUFFIX}, or write the id the file name says.`
        )
      );
    const page = `docs/features/${id}.md`;
    if (!bullets.has(id))
      errors.push(
        finding(
          id,
          'id',
          'has no bullet in AGENTS.md "API contracts".',
          `Add a bullet starting with \`${id}\` that links [flow](${page}).`
        )
      );
    else if (!bullets.get(id).includes(`(${page})`))
      errors.push(
        finding(
          id,
          'id',
          `the AGENTS.md bullet does not link ${page}.`,
          `End the bullet with [flow](${page}).`
        )
      );
  }
  for (const [id, files] of byId) {
    if (files.length > 1)
      errors.push(
        finding(id, 'id', `is the id of ${files.join(' and ')}.`, 'Give each contract its own id.')
      );
  }
  const stems = new Set(all.map(({ path: file }) => path.basename(file, SUFFIX)));
  const pages = new Set([...section.matchAll(/docs\/features\/([\w-]+)\.md/g)].map((m) => m[1]));
  for (const page of pages) {
    if (!byId.has(page) && !stems.has(page))
      errors.push(
        finding(
          page,
          'id',
          `AGENTS.md links docs/features/${page}.md, and no contract has that id.`,
          'Add the contract, or remove the link.'
        )
      );
  }
  return errors;
};

const list = (value) => (Array.isArray(value) ? value : []);

/** Repository paths of the relative requests a file makes. */
const resolved = (root, file, requests) =>
  new Set(
    requests
      .map((request) => resolveModule(path.join(root, file), request))
      .filter(Boolean)
      .map((target) => path.relative(root, target).split(path.sep).join('/'))
  );

/** The repository files a file requires directly (relative requires only). */
const requiresOf = (root, file) =>
  existsSync(path.join(root, file))
    ? resolved(
        root,
        file,
        [...readSource(root, file).matchAll(REQUIRE)].map((m) => m[1])
      )
    : new Set();

/** The text of `name`'s definition: from `const name =` (or `name:`) to the next line that starts a statement. */
const definition = (source, name) => {
  const start = source.search(
    new RegExp(`\\b(?:const|let|var|function)\\s+${name}\\b|\\b${name}\\s*:`)
  );
  if (start < 0) return '';
  const rest = source.slice(start);
  const end = rest.slice(1).search(/\n(?=[^\s})\]])/);
  return end < 0 ? rest : rest.slice(0, end + 1);
};

/** R05: what a controller requires for the route's handler: the requires whose bound name the handler uses. */
const controllerRequires = (root, file, handlers) => {
  const source = readSource(root, file);
  const body = handlers.map((name) => definition(source, name)).join('\n');
  // The handler is not found in this controller: follow every require, as for any other file.
  if (!body.trim()) return requiresOf(root, file);
  return resolved(
    root,
    file,
    [...source.matchAll(BOUND_REQUIRE)]
      .filter(([, names]) => names.match(/\w+/g).some((n) => new RegExp(`\\b${n}\\b`).test(body)))
      .map((m) => m[2])
  );
};

/** Any CloudFormation tag (`!Ref`, `!Sub`, …) loads as its plain value (R07). */
const OPAQUE = { matchByTagPrefix: true, identify: () => false };
const SERVERLESS_SCHEMA = CORE_SCHEMA.withTags(
  defineScalarTag('!', { ...OPAQUE, resolve: (text) => text }),
  defineSequenceTag('!', { ...seqTag, ...OPAQUE }),
  defineMappingTag('!', { ...mapTag, ...OPAQUE })
);

/** Step 4: the trigger exists where the code declares it, and the contract sits next to that file. */
const triggerFindings = (repo, file, contract) => {
  const { id, trigger } = contract;
  const [first] = list(contract.files);
  const at = (what, fix) => finding(id, 'trigger', what, fix);
  const errors = [];
  if (path.dirname(file) !== path.dirname(first ?? ''))
    errors.push(
      finding(
        id,
        'files',
        `the contract sits in ${path.dirname(file)}, and files[0] is in ${path.dirname(first ?? '')}.`,
        'Keep the contract next to files[0], the file that declares the trigger.'
      )
    );
  if (contract.kind === 'job') {
    const fn = repo.functions[trigger.function];
    if (!fn)
      return [
        ...errors,
        at(
          `${trigger?.function} is not a function in serverless.yml.`,
          'Write the function name as serverless.yml declares it.'
        ),
      ];
    const schedule = list(fn.events).find((event) => event?.schedule)?.schedule;
    const rate = schedule?.rate ?? schedule;
    if (rate !== trigger.schedule)
      errors.push(
        at(
          `${trigger.function} runs on ${rate} in serverless.yml, not ${trigger.schedule}.`,
          'Write the schedule serverless.yml declares.'
        )
      );
    const handler = String(fn.handler);
    const module = `${handler.slice(0, handler.lastIndexOf('.'))}.js`;
    if (module !== first)
      errors.push(
        at(
          `the handler of ${trigger.function} is in ${module}, and files[0] is ${first}.`,
          'Start files with the handler module serverless.yml names.'
        )
      );
    return errors;
  }
  const route = repo.routes.find((r) => r.key === trigger);
  if (!route)
    return [
      ...errors,
      at(
        `${trigger} is not a route in src/routes.`,
        'Write the trigger as the route is declared (src/routes), or add the route.'
      ),
    ];
  if (!repo.documented.includes(shape(trigger)))
    errors.push(
      at(
        `${trigger} has no path of the same shape in docs/openapi.yaml.`,
        'Add the path to docs/openapi.yaml, or fix the trigger.'
      )
    );
  if (first !== route.file)
    errors.push(
      finding(
        id,
        'files',
        `${first} does not declare the trigger; ${route.file} does.`,
        'Start files with the file that declares the trigger.'
      )
    );
  return errors;
};

/** Step 5: listed files exist and each requires the next; resource and cache file are required by a listed file. */
const fileFindings = (root, contract) => {
  const { id } = contract;
  const files = list(contract.files);
  const exists = (file) => existsSync(path.join(root, file));
  const chain = (field, chainFiles) =>
    chainFiles.flatMap((file, i) => {
      if (!exists(file))
        return [
          finding(
            id,
            field,
            `${file} does not exist.`,
            'List repository paths of files that exist.'
          ),
        ];
      const next = chainFiles[i + 1];
      return next && exists(next) && !requiresOf(root, file).has(next)
        ? [finding(id, field, `${file} does not require ${next}.`, ORDER_FIX)]
        : [];
    });
  const requiredByFiles = (field, target) => {
    if (!exists(target))
      return [finding(id, field, `${target} does not exist.`, 'Name a file that exists.')];
    return files.some((file) => requiresOf(root, file).has(target))
      ? []
      : [
          finding(
            id,
            field,
            `${target} is required by no file in files.`,
            'Name the file a listed file requires, or list the file that requires it.'
          ),
        ];
  };
  const { resource } = contract;
  return [
    ...chain('files', files),
    ...(resource.startsWith('src/resources/')
      ? requiredByFiles('resource', resource)
      : [
          finding(
            id,
            'resource',
            `${resource} is not under src/resources/.`,
            'Name the resource file that shapes the payload (src/resources/).'
          ),
        ]),
    ...(contract.cache?.file ? requiredByFiles('cache', contract.cache.file) : []),
    ...list(contract.onFailure).flatMap(({ path: failurePath } = {}) => {
      if (!failurePath) return [];
      const steps = list(failurePath);
      return files.includes(steps[0])
        ? chain('onFailure', steps)
        : [
            finding(
              id,
              'onFailure',
              `the path starts at ${steps[0]}, and ${steps[0]} is not in files.`,
              'Start the path at the listed file where the failure is handled.'
            ),
          ];
    }),
  ];
};

const repoRequire = (root, file) => requireFrom(path.resolve(root, file));

/** The handler names a route's statement passes (`controller.<handler>`); none for a job. */
const handlersOf = (routes, contract) => {
  const route = contract.kind === 'http' && routes.find((r) => r.key === contract.trigger);
  return route ? [...route.statement.matchAll(/\b(?!router\.)\w+\.(\w+)/g)].map((m) => m[1]) : [];
};

/**
 * Step 6: every file the feature can run, from each file the contract lists, following
 * relative requires inside src/ (R4). Routers serve several features, so they are read but
 * not followed; a controller is followed only into what the route's handler uses (R05);
 * files of a contract named under `uses` are not entered.
 *
 * ponytail: below the controller the walk is file-level, so it over-approximates: a file
 * required for one function brings in everything that file requires. Follow only the
 * names a file destructures if that ever adds a profile the feature never calls.
 */
const walk = (root, starts, stop, handlers) => {
  const reached = new Set();
  const queue = starts.filter((file) => existsSync(path.join(root, file)));
  while (queue.length) {
    const file = queue.shift();
    if (reached.has(file)) continue;
    reached.add(file);
    if (file.startsWith('src/routes/')) continue;
    const next = file.startsWith('src/controllers/')
      ? controllerRequires(root, file, handlers)
      : requiresOf(root, file);
    for (const required of next) {
      if (required.startsWith('src/') && !stop.has(required)) queue.push(required);
    }
  }
  return [...reached].sort();
};

/** R3: the literal profiles a (comment-free) source calls, plus, behind a non-literal call, every profile name it holds. */
const profilesOf = (source, names) => {
  const found = new Set([...source.matchAll(LITERAL_CALL)].map((m) => m[2]));
  if (!DYNAMIC_CALL.test(source)) return { profiles: found, unreadable: false };
  const held = [...source.matchAll(/(['"`])([\w-]+)\1/g)]
    .map((m) => m[2])
    .filter((n) => names.includes(n));
  for (const name of held) found.add(name);
  return { profiles: found, unreadable: held.length === 0 };
};

const settingsRead = (root, files) =>
  new Set(
    files
      .flatMap((file) => [file, ...requiresOf(root, file)])
      .filter((file) => existsSync(path.join(root, file)))
      .flatMap((file) => [...readSource(root, file).matchAll(ENV)])
      .map((m) => m[1] ?? m[2])
  );

/** Every file the contract's walk reaches; `used` are the contracts named under `uses`. */
const reachedBy = (root, contract, used, handlers) => {
  const starts = [
    ...list(contract.files),
    contract.resource,
    contract.cache?.file,
    ...list(contract.onFailure).flatMap((failure) => list(failure?.path)),
  ].filter(isText);
  return walk(root, starts, new Set(used.flatMap((other) => list(other.files))), handlers);
};

/** Step 7: outside systems against the profiles and clients the walk reaches (FR-005, FR-006, FR-007). */
const systemFindings = (root, contract, byId, names, handlers) => {
  const { id } = contract;
  const at = (what, fix) => finding(id, 'outsideSystems', what, fix);
  const uses = list(contract.uses);
  const used = uses.map((other) => byId.get(other)).filter(Boolean);
  const errors = uses
    .filter((other) => !byId.has(other))
    .map((other) =>
      finding(id, 'uses', `${other} is not a contract.`, 'Name the id of an existing contract.')
    );
  const reached = reachedBy(root, contract, used, handlers);
  const callers = new Map();
  const bare = new Set();
  for (const file of reached) {
    const source = readSource(root, file);
    if (opensBareClient(source)) bare.add(file);
    const { profiles, unreadable } = profilesOf(source, names);
    if (unreadable)
      errors.push(
        at(
          `${file} calls providerCall with a profile this check cannot read.`,
          'Write the profile as a string literal in that file.'
        )
      );
    for (const profile of profiles) callers.set(profile, [...(callers.get(profile) ?? []), file]);
  }
  const systems = list(contract.outsideSystems);
  const declared = new Set(
    [...systems, ...used.flatMap((other) => list(other.outsideSystems))].map((s) => s?.profile)
  );
  for (const [profile, files] of callers) {
    if (declared.has(profile)) continue;
    for (const file of files)
      errors.push(
        at(
          `${file} calls provider profile "${profile}", which the contract does not declare.`,
          'Declare it under outsideSystems (name, profile, settings), or remove the call.'
        )
      );
  }
  for (const { name, profile, file, settings, through } of systems) {
    if (through && byId.has(through))
      errors.push(
        at(
          `"${name}" is marked through: ${through}, and that contract exists.`,
          `Replace the entries marked through: ${through} with uses: [${through}].`
        )
      );
    if (profile === 'none') {
      if (!bare.has(file))
        errors.push(
          at(
            `${file} is not a reached file that calls out without providerCall ("${name}", profile none).`,
            'Name the reached file that opens the client, or give the system its provider profile.'
          )
        );
    } else if (!names.includes(profile)) {
      errors.push(
        at(
          `"${name}": profile "${profile}" is not in PROVIDER_NAMES.`,
          'Use a profile name from src/infrastructure/providers/profiles.js.'
        )
      );
    }
    const read = settingsRead(root, profile === 'none' ? [file] : (callers.get(profile) ?? []));
    for (const setting of list(settings).filter((s) => !read.has(s)))
      errors.push(
        at(
          `setting ${setting} is not read (process.env.${setting}) by the code that calls profile "${profile}".`,
          'Use the name the code reads.'
        )
      );
  }
  return { errors, reached };
};

const BUILDER = 'src/services/solana/powerups/unsigned-transaction-builder.js';
const ERROR_HANDLER = 'src/middlewares/error-handler.js';
const STAGES = 'src/network-capabilities';

const RATE_LIMIT = 'src/middlewares/rate-limit.js';

/** R02: the code is assigned (`= 'x'`) or a property or branch value (`: 'x'`, `? 'x'`); never compared. */
const produces = (source, code) =>
  new RegExp(`(?:(?:^|[^=!<>])=|[:?])\\s*(['"\`])${code.replace(/\W/g, '\\$&')}\\1`).test(source);

/** The trigger is under an `app.use('<prefix>', txRateLimit)` of src/index.js (R7). */
const underTxLimit = (root, trigger) => {
  const index = readFileSync(path.join(root, 'src/index.js'), 'utf8');
  const route = shape(trigger.split(' ')[1] ?? '');
  return [...index.matchAll(/app\.use\(\s*['"]([^'"]+)['"]\s*,\s*txRateLimit\s*\)/g)]
    .map((m) => shape(m[1].replace(/:(\w+)/g, '{$1}')))
    .some((prefix) => route === prefix || route.startsWith(`${prefix}/`));
};

/** Step 8: errors, networks, availability, stage switch, rate-limit tier and transaction (R7, R8). */
const valueFindings = (root, repo, contract, reached) => {
  const { id, availability, stageSwitch, transaction } = contract;
  const errors = [];
  const add = (field, what, fix) => errors.push(finding(id, field, what, fix));

  // R16: every route passes the rate-limit middleware of its tier, which answers 429 in enforce mode.
  const limiter = contract.kind === 'http' && ['global', 'tx'].includes(contract.limits?.rateLimit);
  const sources = [...reached, ERROR_HANDLER, ...(limiter ? [RATE_LIMIT] : [])]
    .filter((file) => existsSync(path.join(root, file)))
    .map((file) => readSource(root, file));
  const codes = list(contract.errors).map((error) => error.code);
  for (const code of codes.filter((c) => !sources.some((source) => produces(source, c))))
    add(
      'errors',
      `code ${code} is not produced (assigned or a property value) by the files this feature reaches, ${ERROR_HANDLER} or ${RATE_LIMIT}.`,
      'Remove it, or name the code the code produces.'
    );
  for (const code of list(contract.onFailure).flatMap((failure) => list(failure?.errors)))
    if (!codes.includes(code))
      add(
        'onFailure',
        `code ${code} is not in errors.`,
        'List it under errors, or remove it here.'
      );

  const networks = list(contract.networks);
  const known = repoRequire(root, 'src/constants/networks.js').map((network) => network.id);
  if (networks.length === 0)
    add(
      'networks',
      'is empty.',
      'List the network ids the feature serves (src/constants/networks.js).'
    );
  for (const network of networks.filter((n) => !known.includes(n)))
    add(
      'networks',
      `${network} is not a network id in src/constants/networks.js.`,
      'Use an id from src/constants/networks.js.'
    );

  const route = contract.kind === 'http' && repo.routes.find((r) => r.key === contract.trigger);
  if (route) {
    if (availability === 'not-region-gated') {
      // R06: the route's own statement, or a router.use that gates every route of the router.
      const gatesAll = /\brouter\.use\([^;]*\bpowerupGate\(/.test(readSource(root, route.file));
      if (gatesAll || route.statement.includes('powerupGate('))
        add(
          'availability',
          `${route.file} puts the route behind powerupGate, so it is region-gated.`,
          'Write availability: { capability: <name> } with the capability powerupGate checks.'
        );
    } else if (typeof availability?.capability === 'string') {
      const name = availability.capability;
      const gate = route.statement.match(/powerupGate\(\s*['"]([\w-]+)['"]/)?.[1];
      if (gate !== name && gate !== 'param')
        add(
          'availability',
          `the route is not behind powerupGate('${name}') or powerupGate('param').`,
          'Gate the route, or write the capability the route is gated on.'
        );
      const { DEFAULT_TABLE } = repoRequire(root, 'src/availability/availability-table.js');
      if (!DEFAULT_TABLE?.capabilities?.[name])
        add(
          'availability',
          `${name} has no row in DEFAULT_TABLE.capabilities (src/availability/availability-table.js).`,
          'Add the row, or write the capability the table holds.'
        );
    } else {
      add(
        'availability',
        'is neither not-region-gated nor { capability }.',
        'Write one of the two.'
      );
    }

    const rateLimit = contract.limits?.rateLimit;
    const expected = underTxLimit(root, contract.trigger) ? 'tx' : 'global';
    if (rateLimit !== expected)
      add(
        'limits',
        `rateLimit is ${rateLimit}, and the trigger ${expected === 'tx' ? 'sits under' : 'is outside'} the txRateLimit mounts of src/index.js.`,
        `Write rateLimit: ${expected}.`
      );
  }

  if (stageSwitch !== 'none') {
    const stages = readdirSync(path.join(root, STAGES))
      .filter((file) => /^network-capabilities-.+\.js$/.test(file))
      .sort()
      .map((file) => [`${STAGES}/${file}`, repoRequire(root, `${STAGES}/${file}`)]);
    if (typeof stageSwitch?.section === 'string') {
      for (const [file, stage] of stages)
        if (!stage.sections?.[stageSwitch.section])
          add(
            'stageSwitch',
            `section ${stageSwitch.section} is missing from ${file}.`,
            'Name a section every stage file declares.'
          );
    } else if (typeof stageSwitch?.powerup === 'string') {
      if (!stages.some(([, stage]) => stage.powerups?.[stageSwitch.powerup]))
        add(
          'stageSwitch',
          `powerup ${stageSwitch.powerup} is in no stage file's powerups.`,
          `Name a powerup a stage file under ${STAGES} declares.`
        );
    } else {
      add(
        'stageSwitch',
        'is neither none, { section } nor { powerup }.',
        'Write one of the three.'
      );
    }
  }

  if (transaction === 'none') {
    if (reached.includes(BUILDER))
      add(
        'transaction',
        `is none, and the feature reaches ${BUILDER}.`,
        'Write transaction: { registry: <id> } with the Powerup registry entry the feature builds.'
      );
  } else if (typeof transaction?.registry === 'string') {
    const { POWERUPS } = repoRequire(root, 'src/services/solana/powerups/registry.js');
    const entry = POWERUPS?.[transaction.registry];
    if (!entry)
      add(
        'transaction',
        `${transaction.registry} is not an entry of POWERUPS (src/services/solana/powerups/registry.js).`,
        'Name a registry entry.'
      );
    else if (!list(entry.programIds).length)
      add(
        'transaction',
        `POWERUPS.${transaction.registry} declares no programIds.`,
        'Declare the programs in the registry entry.'
      );
  } else {
    add('transaction', 'is neither none nor { registry }.', 'Write one of the two.');
  }
  return errors;
};

/** Step 9: every route and scheduled function has a contract or an entry in the uncovered list (FR-008). */
const uncoveredFindings = (repo, all, uncovered) => {
  const covered = all
    .map(({ contract }) => contract)
    .filter((contract) => contract && typeof contract === 'object')
    .map((contract) =>
      contract.kind === 'job' ? `job ${contract.trigger?.function}` : contract.trigger
    );
  const jobs = Object.entries(repo.functions)
    .filter(([, fn]) => list(fn?.events).some((event) => event?.schedule))
    .map(([name]) => `job ${name}`);
  const found = [...new Set([...repo.routes.map((route) => route.key), ...jobs])]
    .filter((key) => !covered.includes(key))
    .sort();
  return againstList(
    found,
    uncovered,
    'uncovered trigger',
    "Add a contract for it next to its route. Adding it to UNCOVERED_TRIGGERS needs the owner's agreement.",
    'scripts/check-contracts.mjs'
  );
};

/** Contracts that pass step 1, the only ones judged further and rendered. */
const validContracts = (root) =>
  loadContracts(root).filter((loaded) => !shapeFindings(loaded).length);

/** The findings and the rendered pages, so `--write` renders once (R14). */
const run = (root, chains, lists = {}) => {
  const all = loadContracts(root);
  const shapes = all.map(shapeFindings);
  const loaded = all.filter((_, i) => !shapes[i].length);
  const repo = {
    routes: routeTable(root, chains),
    documented: documentedRoutes(root).map(shape),
    functions: {},
  };
  const errors = shapes.flat();
  try {
    const yml = readFileSync(path.join(root, 'serverless.yml'), 'utf8');
    repo.functions = load(yml, { schema: SERVERLESS_SCHEMA })?.functions ?? {};
  } catch (error) {
    errors.push(
      `serverless.yml: does not load (${error.message.split('\n')[0]}).\n  Fix its YAML syntax.`
    );
  }
  const byId = new Map(loaded.map(({ contract }) => [contract.id, contract]));
  const { PROVIDER_NAMES: names } = repoRequire(root, PROFILES);
  errors.push(
    ...loaded.flatMap(({ contract }) => secretFindings(contract)),
    ...identityFindings(root, loaded, all),
    ...loaded.flatMap(({ path: file, contract }) => {
      const handlers = handlersOf(repo.routes, contract);
      const systems = systemFindings(root, contract, byId, names, handlers);
      return [
        ...triggerFindings(repo, file, contract),
        ...fileFindings(root, contract),
        ...systems.errors,
        ...valueFindings(root, repo, contract, systems.reached),
      ];
    })
  );
  // R11: a contract that fails step 1 is not rendered, so the index, its page and the
  // trigger it covers wait until it loads.
  if (loaded.length < all.length) return { errors, rendered: new Map() };
  const rendered = render(root, chains, loaded, repo.routes);
  errors.push(
    ...uncoveredFindings(repo, all, lists.uncovered ?? UNCOVERED_TRIGGERS),
    ...generatedFindings(root, rendered)
  );
  return { errors, rendered };
};

export const check = (root, chains, lists = {}) => run(root, chains, lists).errors;

const FEATURES = 'docs/features';
const PROFILES = 'src/infrastructure/providers/profiles.js';

/** research.md R15: what the page leaves to a person, and why. */
const CANNOT_JUDGE = [
  'The order of `files` as a description of the flow: the check proves each file requires the next, not that a request takes that path.',
  'The `summary`, `providerChoice` and every `when` and `outcome` sentence.',
  'The HTTP status of each error pair, and that the list of errors is complete.',
  'What the cache holds, where it lives and how long (`what`, `where`, `ttlSeconds`).',
  'Page sizes, paging and every limit other than the rate-limit tier.',
  'That the walk hides nothing: it follows whole files and stops at routers, follows a controller only into what the handler of the route uses, stops at the files of `uses` contracts, and it only sees clients it recognises (axios, fetch, a Solana Connection, Umi).',
];

/** A Markdown table cell: no pipe ends it early (nor a backslash that would unescape one), no newline breaks the row. */
const cell = (value) =>
  String(value)
    .replace(/\s*\n\s*/g, ' ')
    .replace(/[\\|]/g, '\\$&');
const row = (cells) => `| ${cells.map(cell).join(' | ')} |`;
const table = (head, rows) => [row(head), row(head.map(() => '---')), ...rows.map(row)];
const code = (text) => `\`${text}\``;
/** A quoted Mermaid label: GitHub renders braces, parentheses and slashes inside quotes. */
const label = (text) => `"${cell(text).replace(/"/g, '#quot;')}"`;

const triggerText = ({ kind, trigger }) =>
  kind === 'job' ? `job ${trigger?.function}, ${trigger?.schedule}` : String(trigger);
const availabilityText = ({ availability }) =>
  availability === 'not-region-gated'
    ? 'not region-gated'
    : `region-gated, capability ${code(availability?.capability)}`;
const switchText = ({ stageSwitch }) =>
  stageSwitch === 'none'
    ? 'none'
    : Object.entries(stageSwitch ?? {})
        .map(([kind, name]) => `${kind} ${code(name)}`)
        .join(', ');
const valueText = (value) =>
  value && typeof value === 'object'
    ? Object.entries(value)
        .map(([key, inner]) => `${key} ${inner}`)
        .join(', ')
    : String(value);

/** One row per fact; `check` when the check proves it against the code, `reviewer` when a person does (FR-012). */
const facts = (contract) => {
  const { cache, limits = {}, transaction } = contract;
  const optional = (key, name) => (contract[key] ? [[name, contract[key], 'reviewer']] : []);
  return [
    ['Trigger', code(triggerText(contract)), 'check'],
    ['Summary', contract.summary, 'reviewer'],
    ['Owner', contract.owner, 'reviewer'],
    ['Networks', list(contract.networks).map(code).join(', '), 'check'],
    ['Availability', availabilityText(contract), 'check'],
    ['Stage switch', switchText(contract), 'check'],
    ['Files', list(contract.files).map(code).join(' → '), 'check'],
    ['Order of the files as the flow', 'as listed in Files', 'reviewer'],
    ['Resource', code(contract.resource), 'check'],
    ...optional('providerChoice', 'Provider choice'),
    ...(cache?.file
      ? [
          ['Cache file', code(cache.file), 'check'],
          ['Cache', `${cache.what} ${cache.where} ${cache.ttlSeconds} s.`, 'reviewer'],
        ]
      : [['Cache', 'none', 'reviewer']]),
    ['Rate-limit tier', limits.rateLimit, 'check'],
    ...Object.entries(limits)
      .filter(([key]) => key !== 'rateLimit')
      .map(([key, value]) => [`Limit ${key}`, valueText(value), 'reviewer']),
    [
      'Transaction',
      transaction === 'none' ? 'none' : `registry ${code(transaction?.registry)}`,
      'check',
    ],
    ['Uses', list(contract.uses).map(code).join(', ') || 'none', 'check'],
    ...optional('simulation', 'Simulation'),
    ...optional('fallbackProvider', 'Fallback provider'),
  ];
};

/** One contract's page and index row (data-model.md "Generated page", R12). */
const page = (root, file, contract, byId, names, handlers) => {
  const sources = new Map();
  const source = (f) => {
    if (!sources.has(f)) sources.set(f, readSource(root, f));
    return sources.get(f);
  };
  const reaches = new Map();
  const reachOf = (f) => {
    if (!reaches.has(f)) reaches.set(f, walk(root, [f], new Set(), handlers));
    return reaches.get(f);
  };
  const used = list(contract.uses)
    .map((other) => byId.get(other))
    .filter(Boolean);
  const reached = reachedBy(root, contract, used, handlers);
  const systems = [
    ...list(contract.outsideSystems).map((system) => ({ ...system, via: system.through })),
    ...list(contract.uses).flatMap((other) =>
      list(byId.get(other)?.outsideSystems).map((system) => ({
        ...system,
        via: other,
        targets: list(byId.get(other).files),
      }))
    ),
  ];
  const hits = (system, f) =>
    system.targets
      ? system.targets.includes(f)
      : system.profile === 'none'
        ? f === system.file
        : profilesOf(source(f), names).profiles.has(system.profile);
  /** The deepest file of a chain whose walk reaches the system (R12). */
  const deepest = (chain, system) =>
    [...chain].reverse().find((f) => reachOf(f).some((other) => hits(system, other)));
  /** R15: the reached files that call the system's profile (or open its client). */
  const callers = (system) => reached.filter((f) => hits(system, f));

  const files = list(contract.files);
  const failures = list(contract.onFailure);
  const chains = [files, ...failures.map((failure) => list(failure?.path))];
  const ids = new Map();
  for (const f of chains.flat()) if (!ids.has(f)) ids.set(f, `n${ids.size + 1}`);
  const answering =
    files.find((f) => requiresOf(root, f).has(contract.resource)) ?? files[0] ?? null;
  const node = (f) => ids.get(f) ?? 'n0';
  const statuses = (codes) =>
    [
      ...new Set(
        list(contract.errors)
          .filter((error) => codes.includes(error?.code))
          .map((error) => error.status)
      ),
    ].join(', ');

  const nodes = [
    `  n0([${label(triggerText(contract))}])`,
    ...[...ids].map(([f, id]) => `  ${id}[${label(f)}]`),
    ...(contract.cache?.file ? [`  c0[(${label(`cache ${contract.cache.file}`)})]`] : []),
    ...systems.map((system, i) => `  s${i}{{${label(system.name)}}}`),
    ...failures.flatMap((failure, i) =>
      failure?.errors
        ? [`  e${i}[/${label(`${statuses(failure.errors)} ${failure.errors.join(', ')}`)}/]`]
        : []
    ),
    `  r0([${label(`shaped by ${contract.resource}`)}])`,
  ];
  const cacheUser = files.find((f) => requiresOf(root, f).has(contract.cache?.file));
  const edges = [
    ...(files.length ? [`  ${['n0', ...files.map(node)].join(' --> ')}`] : []),
    ...(cacheUser ? [`  ${node(cacheUser)} -.-> c0`] : []),
    ...chains.flatMap((chain, c) => [
      ...(c === 0
        ? []
        : chain
            .slice(1)
            .map((f, i) =>
              i === 0
                ? `  ${node(chain[0])} -.->|${label(failures[c - 1].when)}| ${node(f)}`
                : `  ${node(chain[i])} --> ${node(f)}`
            )),
    ]),
    // A system hangs off the drawn file that calls it; when no drawn file does, off the
    // deepest drawn file of each chain whose walk reaches it.
    ...systems.flatMap((system, i) => {
      const drawn = callers(system).filter((f) => ids.has(f));
      const from = drawn.length
        ? drawn
        : chains.map((chain) => deepest(chain, system)).filter(Boolean);
      return from.map((f) =>
        system.via
          ? `  ${node(f)} -.->|${label(`via ${system.via}`)}| s${i}`
          : `  ${node(f)} --> s${i}`
      );
    }),
    ...failures.flatMap((failure, i) =>
      failure?.errors ? [`  ${node(answering)} -.->|${label(failure.when)}| e${i}`] : []
    ),
    `  ${node(answering)} --> r0`,
  ];

  const bare = reached.filter((f) => opensBareClient(source(f)));
  const declaredBare = new Map(
    list(contract.outsideSystems)
      .filter((system) => system?.profile === 'none')
      .map((system) => [system.file, system.name])
  );

  const text = [
    `# ${contract.id}`,
    '',
    `Generated from \`${file}\` by \`npm run generate:contracts\`. Never edit this page by hand: change the contract and run the command.`,
    '',
    String(contract.summary).trim(),
    '',
    '## Flow',
    '',
    'The diagram shows what the code can reach. The check follows whole files, so a file can show an edge to a system that only another of its functions calls.',
    '',
    '```mermaid',
    'flowchart TD',
    ...nodes,
    ...[...new Set(edges)],
    '```',
    '',
    '## Facts',
    '',
    ...table(['Fact', 'Value', 'Checked by'], facts(contract)),
    '',
    '`check` means `npm run check:contracts` proves the value against the code; `reviewer` means a person confirms it.',
    '',
    '## Outside systems',
    '',
    `Each profile's rate, timeout, retries and breaker are in [\`${PROFILES}\`](../../${PROFILES}).`,
    '',
    ...table(
      ['System', 'Profile', 'Settings', 'Reached from', 'Via'],
      systems.map((system) => [
        system.name,
        system.profile === 'none' ? `none, ${code(system.file)}` : code(system.profile),
        list(system.settings).map(code).join(', ') || 'none',
        (callers(system).length ? callers(system) : [deepest(files, system) ?? 'not reached'])
          .map(code)
          .join(', '),
        system.via ?? '-',
      ])
    ),
    '',
    '## On failure',
    '',
    ...(failures.length
      ? failures.map(
          (failure) =>
            `- ${cell(failure.when)} → ${cell(failure.outcome)}${failure.errors ? ` Codes: ${failure.errors.map(code).join(', ')}.` : ''}`
        )
      : ['None declared.']),
    '',
    '## Errors',
    '',
    ...table(
      ['Status', 'Code'],
      list(contract.errors).map((error) => [error?.status, code(error?.code)])
    ),
    '',
    '## Reached code that calls out without a provider profile (not judged by the check)',
    '',
    ...(bare.length
      ? [
          "A file is listed here because a file on the feature's path imports it; the feature may never call it. Only a file marked as declared is one the contract says the feature reaches.",
          '',
          ...bare.map(
            (f) =>
              `- ${code(f)}${declaredBare.has(f) ? `, declared as "${declaredBare.get(f)}"` : ''}`
          ),
        ]
      : ['None.']),
    '',
    '## What the check cannot judge',
    '',
    ...CANNOT_JUDGE.map((item) => `- ${item}`),
    '',
  ].join('\n');
  const index = [
    `[${contract.id}](${contract.id}.md)`,
    code(triggerText(contract)),
    list(contract.networks).map(code).join(', '),
    systems.map((system) => system.name).join(', '),
    contract.availability === 'not-region-gated'
      ? 'no'
      : `yes, ${code(contract.availability?.capability)}`,
    contract.owner,
  ];
  return { text, index };
};

/**
 * Every generated file, by repository path: one page per valid contract and the index (FR-009).
 * `chains` gives the routes, whose handlers bound the walk through a controller (R05).
 */
export const render = (
  root,
  chains,
  loaded = validContracts(root),
  routes = routeTable(root, chains)
) => {
  const out = new Map();
  if (!loaded.length) return out;
  const byId = new Map(loaded.map(({ contract }) => [contract.id, contract]));
  const { PROVIDER_NAMES: names } = repoRequire(root, PROFILES);
  const rows = [];
  const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  for (const { path: file, contract } of [...loaded].sort((a, b) =>
    byText(a.contract.id, b.contract.id)
  )) {
    const handlers = handlersOf(routes, contract);
    const { text, index } = page(root, file, contract, byId, names, handlers);
    out.set(`${FEATURES}/${contract.id}.md`, text);
    rows.push(index);
  }
  out.set(
    `${FEATURES}/README.md`,
    [
      '# Feature contracts',
      '',
      'Generated by `npm run generate:contracts` from the `*.contract.yaml` files under `src/`. Never edit this page by hand.',
      '',
      ...table(
        ['Feature', 'Trigger', 'Networks', 'Outside systems', 'Region-gated', 'Owner'],
        rows
      ),
      '',
    ].join('\n')
  );
  return out;
};

const featureFiles = (root) => {
  const dir = path.join(root, FEATURES);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/')
    )
    .sort();
};

/** Step 10: the committed pages equal what the contracts render (FR-010). */
const generatedFindings = (root, rendered) => {
  const regenerate = 'Run npm run generate:contracts and commit the result.';
  const errors = [];
  for (const [file, text] of rendered) {
    const full = path.join(root, file);
    if (!existsSync(full)) errors.push(`generated: ${file} is missing.\n  ${regenerate}`);
    else if (readFileSync(full, 'utf8') !== text)
      errors.push(
        `generated: ${file} differs from what the contracts and the code render.\n  ${regenerate} Never edit a generated page by hand.`
      );
  }
  for (const file of featureFiles(root).filter((f) => !rendered.has(f)))
    errors.push(
      `generated: ${file} has no contract behind it.\n  Run npm run generate:contracts, which deletes it.`
    );
  return errors;
};

const self = fileURLToPath(import.meta.url);
// R12: a symlink to this file runs it too.
if (process.argv[1] && realpathSync(process.argv[1]) === self) {
  const write = process.argv.includes('--write');
  const root = path.resolve(path.dirname(self), '..');
  const { BLOCKCHAINS } = repoRequire(root, 'src/constants/blockchains.js');
  const result = run(root, BLOCKCHAINS);
  const errors = result.errors.filter((error) => !write || !error.startsWith('generated:'));
  if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`\ncontracts: ${errors.length} finding(s)${write ? ', nothing written' : ''}.`);
    process.exit(1);
  }
  if (write) {
    const { rendered } = result;
    for (const file of featureFiles(root).filter((f) => !rendered.has(f)))
      rmSync(path.join(root, file));
    for (const [file, text] of rendered) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), text);
    }
    console.log(`contracts: wrote ${rendered.size} file(s) under ${FEATURES}/.`);
  } else {
    const count = loadContracts(root).length;
    console.log(
      `contracts: no finding (${count} contract${count === 1 ? '' : 's'}, ${UNCOVERED_TRIGGERS.length} uncovered triggers left)`
    );
  }
}
