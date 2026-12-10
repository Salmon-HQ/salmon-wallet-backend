#!/usr/bin/env node
/**
 * The Serverless CLI that runs is the one that was reviewed.
 *
 * Serverless Framework v4 is not in the lockfile: the npm package downloads an
 * installer, and the installer downloads the release named by
 * `frameworkVersion`. The lockfile covers neither, so this script holds a
 * fingerprint of each. It runs before a deploy takes AWS credentials and
 * again after it, and fails when the installer or the release differs from
 * the fingerprints below, or when any other release is present.
 *
 * The installer has its own version, apart from the framework's: the npm
 * package fetches the one named in
 * https://install.serverless.com/installer-builds/latest.txt, so its
 * fingerprint changes when Serverless, Inc. publishes a new one. Before
 * replacing it, compare the new value with the signed checksum they publish
 * (`installer-builds/serverless-<version>-<os>-<arch>.sha256` and its `.sig`;
 * https://www.serverless.com/framework/docs/guides/verifying-downloads).
 *
 * The release fingerprint covers the folder the installer leaves on disk: the
 * signed archive (`archives/serverless-<version>.tgz`), minus the esbuild
 * binaries of other platforms, plus the installer's own one-line record
 * `.launcher-verification`. A copy installed by an older installer has no
 * record and fails here: delete `~/.serverless/releases/<version>` and run
 * `npx serverless --version` again.
 *
 * Moving to another version: change `serverless` in package.json and
 * `frameworkVersion` in serverless.yml, run `npx serverless --version` and
 * `node scripts/check-serverless-cli.mjs --print` on each platform listed in
 * PINNED, and replace the fingerprints with what it prints.
 *
 * Usage: node scripts/check-serverless-cli.mjs [--print]
 */
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const PINNED = {
  'darwin-arm64': {
    installer: '32947c0e425b08f64abf5c625e7c358f78a7e708374aaaa17d44e8b61df023c8',
    release: '7405aa7ced59fe3448e499b7a47f2bc14ab6007ace6b041fda54bc2afca2c073',
  },
  'linux-x64': {
    installer: '66f1d7dcbb63669ae5d59cde10b8d131760669036f0b1389932b5ba25f566bf5',
    release: '14f295631bdae437dd3d4ac54c672e2f011afc6f79759b52390b83a929f96c0f',
  },
};

const sha256 = (data) => createHash('sha256').update(data).digest('hex');

// One fingerprint for a folder: every file's path and content, in name order.
function treeHash(root) {
  const hash = createHash('sha256');
  const walk = (dir) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      const stat = lstatSync(full);
      const relative = path.relative(root, full);
      if (stat.isSymbolicLink()) hash.update(`${relative}\0link\0${readlinkSync(full)}\n`);
      else if (stat.isDirectory()) walk(full);
      else hash.update(`${relative}\0${sha256(readFileSync(full))}\n`);
    }
  };
  walk(root);
  return hash.digest('hex');
}

const fail = (message) => {
  console.error(`serverless-cli: ${message}`);
  process.exit(1);
};

const version = JSON.parse(readFileSync('package.json', 'utf8')).devDependencies.serverless;
if (!readFileSync('serverless.yml', 'utf8').includes(`\nframeworkVersion: '${version}'\n`)) {
  fail(
    `package.json pins serverless ${version}; frameworkVersion in serverless.yml must name the same version.`
  );
}

const installerDir = 'node_modules/serverless/node_modules/.bin';
const installers = existsSync(installerDir) ? readdirSync(installerDir) : [];
const releasesDir = path.join(os.homedir(), '.serverless', 'releases');
const releases = existsSync(releasesDir) ? readdirSync(releasesDir) : [];
if (installers.length !== 1 || !releases.includes(version)) {
  fail(`the CLI is not downloaded yet. Run \`npx serverless --version\` first.`);
}

const measured = {
  installer: sha256(readFileSync(path.join(installerDir, installers[0]))),
  release: treeHash(path.join(releasesDir, version)),
};
const platform = `${process.platform}-${process.arch}`;

if (process.argv.includes('--print')) {
  console.log(`'${platform}': ${JSON.stringify(measured)}`);
  process.exit(0);
}

const pinned = PINNED[platform];
if (!pinned)
  fail(`no fingerprint for ${platform}; deploys run from ${Object.keys(PINNED).join(' or ')}.`);
for (const part of ['installer', 'release']) {
  if (measured[part] !== pinned[part]) {
    fail(
      `the ${part} of ${version} on ${platform} is ${measured[part]}, expected ${pinned[part]}. Do not deploy with it.`
    );
  }
}
// On a developer machine other projects keep their own releases here; a CI
// runner starts empty, so anything else arrived during this run.
// The CLI also leaves a lock file here (`.4.46.0.lock`); only version folders count.
const others = process.env.CI
  ? releases.filter((name) => /^\d/.test(name) && name !== version)
  : [];
if (others.length > 0) {
  fail(
    `another release is present (${others.join(', ')}): the CLI replaced the pinned version. Do not deploy with it.`
  );
}
console.log(`serverless-cli: ${version} on ${platform} matches its fingerprints`);
