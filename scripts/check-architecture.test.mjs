import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, test } from 'node:test';

import { check } from './check-architecture.mjs';

const NO_DEBT = { layerDebt: [], clients: [], undocumented: [], elsewhere: [] };
const OPENAPI = (paths) =>
  `openapi: 3.0.3\npaths:\n${Object.entries(paths)
    .map(([route, method]) => `  ${route}:\n    ${method}:\n      summary: x\n`)
    .join('')}`;

let root;
afterEach(() => root && rmSync(root, { recursive: true, force: true }));

/** A repo with one documented route; `files` adds to it or replaces a file. */
const repo = (files = {}) => {
  root = mkdtempSync(path.join(tmpdir(), 'arch-'));
  const all = {
    'src/index.js': "app.use('/v1', require('./routes/shared/thing-router'));\n",
    'src/routes/shared/thing-router.js': "router.get('/thing/:id', safe(controller.show));\n",
    'docs/openapi.yaml': OPENAPI({ '/v1/thing/{thingId}': 'get' }),
    ...files,
  };
  for (const [file, content] of Object.entries(all)) {
    mkdirSync(path.join(root, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
};

test('a repo that obeys the three rules has no finding', () => {
  assert.deepEqual(check(repo(), [], NO_DEBT), []);
});

test('a resource that requires a service is a layer finding', () => {
  const files = {
    'src/services/solana/price-service.js': 'module.exports = {};\n',
    'src/resources/solana/token-resource.js':
      "const price = require('../../services/solana/price-service');\n",
  };
  const [error, ...rest] = check(repo(files), [], NO_DEBT);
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
  assert.deepEqual(check(repo(files), [], NO_DEBT), []);
});

test('a listed layer edge passes, and fails once the code no longer has it', () => {
  const edge = 'src/controllers/a-controller.js -> src/repositories/a-repository.js';
  const files = {
    'src/repositories/a-repository.js': 'module.exports = {};\n',
    'src/controllers/a-controller.js': "require('../repositories/a-repository');\n",
  };
  assert.deepEqual(check(repo(files), [], { ...NO_DEBT, layerDebt: [edge] }), []);

  const [error] = check(repo(), [], { ...NO_DEBT, layerDebt: [edge] });
  assert.match(error, /is fixed\. Delete it from the list/);
});

test('a file that opens a client without providerCall is an outbound finding', () => {
  const bare = {
    'src/services/shared/rates-service.js': "const http = require('axios');\nhttp.get(url);\n",
  };
  const [error] = check(repo(bare), [], NO_DEBT);
  assert.match(error, /^outbound: src\/services\/shared\/rates-service\.js/);

  const wrapped = {
    'src/services/shared/rates-service.js':
      "const http = require('axios');\nproviderCall('rates', () => http.get(url));\n",
  };
  assert.deepEqual(check(repo(wrapped), [], NO_DEBT), []);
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
  const errors = check(repo(files), ['solana'], NO_DEBT);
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
  const [error] = check(repo(files), [], NO_DEBT);
  assert.match(error, /^documented path with no route: POST \/v1\/events/);
  assert.deepEqual(check(repo(files), [], { ...NO_DEBT, elsewhere: ['POST /v1/events'] }), []);
});
