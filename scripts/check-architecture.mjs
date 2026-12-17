#!/usr/bin/env node
/**
 * Judges the code under the roots of `architecture.yaml` against the rules
 * written there, and prints every finding with how to fix it. It also
 * compares `docs/ARCHITECTURE-RULES.md` with what the blueprint renders;
 * `--write` rewrites the page.
 *
 * To fix a finding: change the code the way its second line says. Each rule
 * keeps a list of the places that break it today. A list only shrinks: a new
 * entry is a new violation and needs the owner's agreement, and an entry that
 * no longer applies fails here until it is deleted. A rule may also keep an
 * `allowed` list, for what stays by design: each entry carries its reason,
 * and adding one, or moving an exception there, is the owner's decision too.
 *
 * ponytail: a `text` rule judges a whole file, so a file with one wrapped
 * call and one bare call passes. Judge each call site if that ever hides a
 * real one.
 *
 * Usage: node scripts/check-architecture.mjs [--write | --grown-since <file>]
 *
 * `--grown-since <file>` compares the lists of exemptions with an earlier copy
 * of the blueprint and fails when one has an entry the copy lacks.
 */
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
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

const BLUEPRINT_FILE = 'architecture.yaml';
const bad = (field, what, fix) => finding(BLUEPRINT_FILE, field, what, fix);
const isTextList = (value) => Array.isArray(value) && value.every(isText);
const inside = (file, folder) => file === folder || file.startsWith(`${folder}/`);
const oneLine = (value) => isText(value) && !/[\r\n]/.test(value);
const LINE_BREAK = ['holds a line break.', 'Write it on one line: the page renders it on one.'];
/** A repository-relative path written one way only: `src/routes`, never `./src/routes/`. */
const isCleanPath = (value) =>
  oneLine(value) &&
  !value.startsWith('/') &&
  !value.endsWith('/') &&
  !value.split('/').includes('..') &&
  path.posix.normalize(value) === value;
const cleanPathFinding = (field, value) =>
  bad(
    field,
    `${JSON.stringify(value)} is not a clean relative path.`,
    'Write it from the repository root, with no leading / or ./, no .., no // and no trailing /.'
  );
const isFolder = (root, rel) =>
  Boolean(statSync(path.join(root, rel), { throwIfNoEntry: false })?.isDirectory());

/** A mapping that lacks a required key or has a key the format does not have. */
const keyFindings = (value, field, required, optional = [], keyField = () => field) => {
  if (!isMapping(value))
    return [bad(field, `is not a mapping of ${required.join(', ')}.`, 'Write it as a mapping.')];
  return [
    ...required
      .filter((key) => !(key in value))
      .map((key) => bad(keyField(key), `the key ${key} is missing.`, `Add ${key}.`)),
    ...Object.keys(value)
      .filter((key) => !required.includes(key) && !optional.includes(key))
      .map((key) =>
        bad(
          keyField(key),
          `the key ${key} is not part of the format.`,
          `Remove ${key}, or fix its spelling.`
        )
      ),
  ];
};

/**
 * `allowed`: what a rule's finder reports and the owner accepts for good, each
 * with its reason. Checked both ways like `exceptions`, never counted as left
 * to fix.
 */
const allowedShape = ({ allowed, exceptions }, field) => {
  const wellFormed =
    Array.isArray(allowed) &&
    allowed.every(
      (item) =>
        isMapping(item) &&
        Object.keys(item).sort().join() === 'entry,why' &&
        [item.entry, item.why].every((text) => oneLine(text) && text.trim())
    );
  if (!wellFormed)
    return [
      bad(
        field,
        'is not a list of { entry, why }, each one line of text and not empty.',
        'Write each as one.'
      ),
    ];
  const entries = allowed.map((item) => item.entry);
  const listed = isTextList(exceptions) ? exceptions : [];
  if (new Set([...entries, ...listed]).size !== entries.length + new Set(listed).size)
    return [
      bad(field, 'repeats an entry, here or in exceptions.', 'Write each entry in one list, once.'),
    ];
  return [];
};

const TOP_KEYS = ['version', 'files', 'areas', 'outside', 'rules'];
const COMMON_KEYS = ['id', 'kind', 'label', 'statement', 'fix', 'exceptionsNote', 'exceptions'];
/** Per kind: the keys it adds that are required, then those that are optional. */
const KIND_KEYS = {
  imports: [[], ['flow', 'bans']],
  text: [['match'], ['unless']],
  custom: [['finder'], []],
  names: [['endings'], ['every', 'free']],
};

const ENDING = [
  (value) => oneLine(value) && value.startsWith('.') && !value.includes('/'),
  'is not an ending that starts with . and holds no /.',
  'Write it like .js or .spec.js.',
];
/** Per list of `files`: the test of one entry, what is wrong, and the fix. */
const ENTRY = {
  roots: [isCleanPath],
  extensions: ENDING,
  'skip.endings': ENDING,
  'skip.folders': [
    (value) => oneLine(value) && !['', '.', '..'].includes(value) && !value.includes('/'),
    'is not a single folder name.',
    'Write one folder name, with no /.',
  ],
};
const entryFindings = (list, key) => {
  const [ok, what, fix] = ENTRY[key];
  return list.flatMap((value, n) => {
    const field = `files.${key}[${n}]`;
    if (ok(value)) return [];
    return [
      what ? bad(field, `${JSON.stringify(value)} ${what}`, fix) : cleanPathFinding(field, value),
    ];
  });
};

const filesShape = (files) => {
  const errors = keyFindings(
    files,
    'files',
    ['roots', 'extensions', 'skip'],
    [],
    (key) => `files.${key}`
  );
  if (!isMapping(files)) return errors;
  for (const key of ['roots', 'extensions']) {
    if (!(key in files)) continue;
    if (!(isTextList(files[key]) && files[key].length))
      errors.push(bad(`files.${key}`, 'is not a non-empty list of text.', 'List at least one.'));
    else errors.push(...entryFindings(files[key], key));
  }
  if (!('skip' in files)) return errors;
  errors.push(
    ...keyFindings(
      files.skip,
      'files.skip',
      ['folders', 'endings'],
      [],
      (key) => `files.skip.${key}`
    )
  );
  for (const key of ['folders', 'endings']) {
    if (!isMapping(files.skip) || !(key in files.skip)) continue;
    if (!isTextList(files.skip[key]))
      errors.push(
        bad(`files.skip.${key}`, 'is not a list of text.', 'Write a list, empty if none.')
      );
    else errors.push(...entryFindings(files.skip[key], `skip.${key}`));
  }
  return errors;
};

const areasShape = (areas) => {
  if (!isMapping(areas))
    return [bad('areas', 'is not a mapping of names to areas.', 'Write each area under its name.')];
  const owner = new Map();
  return Object.entries(areas).flatMap(([name, area]) => {
    const field = `areas.${name}`;
    const found = keyFindings(area, field, ['path', 'purpose']);
    if (found.length) return found;
    if (!isText(area.path) || !isText(area.purpose))
      return [bad(field, 'has a path or purpose that is not text.', 'Write both as text.')];
    if (!isCleanPath(area.path)) return [cleanPathFinding(`${field}.path`, area.path)];
    if (!oneLine(area.purpose)) return [bad(`${field}.purpose`, ...LINE_BREAK)];
    if (owner.has(area.path))
      return [
        bad(
          field,
          `shares its path with areas.${owner.get(area.path)}.`,
          'Give each area its own folder.'
        ),
      ];
    owner.set(area.path, name);
    return [];
  });
};

const outsideShape = (outside, areas) => {
  if (!Array.isArray(outside))
    return [bad('outside', 'is not a list.', 'Write a list of { path, reason }, empty if none.')];
  const areaPaths = Object.values(areas).map((area) => area?.path);
  const seen = new Set();
  return outside.flatMap((item, n) => {
    const field = `outside[${n}]`;
    const found = keyFindings(item, field, ['path', 'reason']);
    if (found.length) return found;
    if (!isText(item.path) || !isText(item.reason))
      return [bad(field, 'has a path or reason that is not text.', 'Write both as text.')];
    if (!isCleanPath(item.path)) return [cleanPathFinding(`${field}.path`, item.path)];
    if (!oneLine(item.reason)) return [bad(`${field}.reason`, ...LINE_BREAK)];
    if (seen.has(item.path))
      return [bad(field, `lists ${item.path} a second time.`, 'Delete the repeated entry.')];
    seen.add(item.path);
    if (areaPaths.includes(item.path))
      return [bad(field, `${item.path} is an area.`, 'Delete the entry: the area covers it.')];
    return [];
  });
};

const isArea = (areas, name) => isText(name) && Object.hasOwn(areas, name);

const flowShape = (flow, field, areas) => {
  if (!Array.isArray(flow) || !flow.length)
    return [
      bad(field, 'is not a non-empty list.', 'List the areas in the order a request passes.'),
    ];
  const errors = [];
  const seen = new Set();
  for (const name of flow.flatMap((step) => (Array.isArray(step) && step.length ? step : [step]))) {
    if (!isArea(areas, name))
      errors.push(
        bad(field, `names ${JSON.stringify(name)}, which is no area.`, 'Use a name under areas.')
      );
    else if (seen.has(name))
      errors.push(bad(field, `names ${name} twice.`, 'Keep each area in one step.'));
    seen.add(name);
  }
  return errors;
};

const bansShape = (bans, field, areas) => {
  if (!Array.isArray(bans) || !bans.length)
    return [bad(field, 'is not a non-empty list.', 'Write at least one ban, or remove bans.')];
  return bans.flatMap((ban, n) => {
    const at = `${field}[${n}]`;
    const found = keyFindings(ban, at, ['from', 'to']);
    if (found.length) return found;
    if (!isArea(areas, ban.from))
      return [
        bad(
          at,
          `bans from ${JSON.stringify(ban.from)}, which is no area.`,
          'Use a name under areas.'
        ),
      ];
    if (!Array.isArray(ban.to) || !ban.to.length || !ban.to.every((name) => isArea(areas, name)))
      return [bad(at, 'has a to that is not a non-empty list of areas.', 'Use names under areas.')];
    if (ban.to.includes(ban.from))
      return [bad(at, `bans ${ban.from} from requiring itself.`, `Remove ${ban.from} from to.`)];
    return [];
  });
};

const patternShape = (item, field) => {
  const found = keyFindings(item, field, ['pattern', 'matches', 'doesNotMatch']);
  if (found.length) return found;
  if (![item.pattern, item.matches, item.doesNotMatch].every(isText))
    return [bad(field, 'has a field that is not text.', 'Quote the pattern and both examples.')];
  if (!item.matches || !item.doesNotMatch)
    return [bad(field, 'has an empty example.', 'Write one text it matches and one it does not.')];
  let expression;
  try {
    expression = new RegExp(item.pattern);
  } catch (error) {
    return [bad(field, `does not compile (${error.message}).`, 'Fix the regular expression.')];
  }
  if (!expression.test(item.matches))
    return [bad(field, 'does not match its matches example.', 'Fix the pattern or the example.')];
  if (expression.test(item.doesNotMatch))
    return [bad(field, 'matches its doesNotMatch example.', 'Fix the pattern or the example.')];
  return [];
};

const patternsShape = (list, field, nonEmpty) => {
  if (!Array.isArray(list) || (nonEmpty && !list.length))
    return [
      bad(
        field,
        nonEmpty ? 'is not a non-empty list.' : 'is not a list.',
        'List patterns, each with pattern, matches and doesNotMatch.'
      ),
    ];
  return list.flatMap((item, n) => patternShape(item, `${field}[${n}]`));
};

/**
 * `names`: `endings` gives an area the ending of its files' names, `every`
 * lists the areas where each file carries it, `free` the names that need none.
 *
 * ponytail: an area nested inside another `every` area with a different
 * ending cannot be satisfied and is not refused here; refuse it at load if a
 * repo ever nests areas that way.
 */
const namesShape = ({ endings, every = [], free = [] }, field, areas) => {
  if (!isMapping(endings) || !Object.keys(endings).length)
    return [
      bad(
        `${field}.endings`,
        'is not a mapping of an area to the ending of its file names.',
        'Give each area you name one ending, as text.'
      ),
    ];
  const errors = [];
  const list = Object.entries(endings);
  for (const [area, ending] of list) {
    const at = `${field}.endings.${area}`;
    if (!isArea(areas, area))
      errors.push(bad(at, 'names no area.', 'Use the name of an area, or remove it.'));
    else if (!(isText(ending) && /^[\w.-]+$/.test(ending)))
      errors.push(
        bad(
          at,
          'is not an ending made of letters, digits, dashes, dots or underscores.',
          'Write it so.'
        )
      );
    else {
      const longer = list.find(
        ([other, text]) => other !== area && isText(text) && text.endsWith(ending)
      );
      if (longer)
        errors.push(
          bad(
            at,
            `is also how the ending of ${longer[0]} ends, so a file of ${longer[0]} would carry both.`,
            'Give each area an ending no other ending ends with.'
          )
        );
    }
  }
  const once = (items) => new Set(items).size === items.length;
  if (!(isTextList(every) && once(every) && every.every((area) => Object.hasOwn(endings, area))))
    errors.push(
      bad(
        `${field}.every`,
        'is not a list of areas that have an ending, each once.',
        'List only areas that endings names, each once.'
      )
    );
  if (!(isTextList(free) && once(free) && free.every((name) => oneLine(name) && name.trim())))
    errors.push(
      bad(
        `${field}.free`,
        'is not a list of file names, each once.',
        'Write each name once, as text.'
      )
    );
  return errors;
};

const ruleShape = (rule, n, { ids, labels }, areas) => {
  if (!isMapping(rule))
    return [bad(`rules[${n}]`, 'is not a mapping.', 'Write the rule as a mapping.')];
  const field = isText(rule.id) ? `rules.${rule.id}` : `rules[${n}]`;
  if (isText(rule.id)) {
    if (ids.has(rule.id))
      return [bad(`rules[${n}]`, `repeats the id ${rule.id}.`, 'Give each rule its own id.')];
    ids.add(rule.id);
  }
  if (!isText(rule.kind) || !Object.hasOwn(KIND_KEYS, rule.kind))
    return [bad(field, 'has no known kind.', `Use one of ${Object.keys(KIND_KEYS).join(', ')}.`)];
  const [required, optional] = KIND_KEYS[rule.kind];
  const errors = keyFindings(rule, field, [...COMMON_KEYS, ...required], [...optional, 'allowed']);
  if ('id' in rule && !isText(rule.id))
    errors.push(bad(field, 'has an id that is not text.', 'Write the id as text.'));
  for (const key of ['label', 'statement', 'fix', 'exceptionsNote']) {
    if (!(key in rule)) continue;
    if (!isText(rule[key]))
      errors.push(bad(`${field}.${key}`, 'is not text.', 'Write it as text.'));
    else if (!oneLine(rule[key])) errors.push(bad(`${field}.${key}`, ...LINE_BREAK));
  }
  if (rule.label === '')
    errors.push(bad(`${field}.label`, 'is empty.', 'Write the prefix its findings print.'));
  else if (isText(rule.label) && labels.has(rule.label))
    errors.push(
      bad(`${field}.label`, `repeats the label ${rule.label}.`, 'Give each rule its own label.')
    );
  if (isText(rule.label)) labels.add(rule.label);
  const { exceptions } = rule;
  if (
    'exceptions' in rule &&
    !(isTextList(exceptions) && new Set(exceptions).size === exceptions.length)
  )
    errors.push(
      bad(
        `${field}.exceptions`,
        'is not a list of text with each entry once.',
        'Write each entry once.'
      )
    );
  else if ('exceptions' in rule && !exceptions.every(oneLine))
    errors.push(bad(`${field}.exceptions`, ...LINE_BREAK));
  if ('allowed' in rule) errors.push(...allowedShape(rule, `${field}.allowed`));
  if (rule.kind === 'imports') {
    if (!('flow' in rule) && !('bans' in rule))
      errors.push(bad(field, 'has neither flow nor bans.', 'Add a flow, a bans list, or both.'));
    if ('flow' in rule) errors.push(...flowShape(rule.flow, `${field}.flow`, areas));
    if ('bans' in rule) errors.push(...bansShape(rule.bans, `${field}.bans`, areas));
  }
  if (rule.kind === 'text') {
    if ('match' in rule) errors.push(...patternsShape(rule.match, `${field}.match`, true));
    if ('unless' in rule) errors.push(...patternsShape(rule.unless, `${field}.unless`, false));
  }
  if (rule.kind === 'names' && 'endings' in rule) errors.push(...namesShape(rule, field, areas));
  if (
    rule.kind === 'custom' &&
    'finder' in rule &&
    !(isText(rule.finder) && Object.hasOwn(CUSTOM, rule.finder))
  )
    errors.push(
      bad(
        `${field}.finder`,
        'is not a finder of the script.',
        `Use one of ${Object.keys(CUSTOM).join(', ')}.`
      )
    );
  return errors;
};

/** The validation rows that read only the data, no file system. */
const blueprintShape = (data) => {
  if (!isMapping(data))
    return [bad('file', 'is not a mapping.', `Write the keys ${TOP_KEYS.join(', ')}.`)];
  const errors = keyFindings(data, 'file', TOP_KEYS, [], (key) => key);
  if ('version' in data && data.version !== 1)
    errors.push(
      bad('version', 'is not 1, the only version this check reads.', 'Write version: 1.')
    );
  if ('files' in data) errors.push(...filesShape(data.files));
  if ('areas' in data) errors.push(...areasShape(data.areas));
  const areas = isMapping(data.areas) ? data.areas : {};
  if ('outside' in data) errors.push(...outsideShape(data.outside, areas));
  if (!('rules' in data)) return errors;
  if (!Array.isArray(data.rules) || !data.rules.length)
    return [...errors, bad('rules', 'is not a non-empty list.', 'Write at least one rule.')];
  const seen = { ids: new Set(), labels: new Set() };
  return [...errors, ...data.rules.flatMap((rule, n) => ruleShape(rule, n, seen, areas))];
};

/** Repository-relative paths of every file the rules read, sorted. */
const sourceFiles = (root, { roots, extensions, skip }) => {
  const out = new Set();
  const visit = (rel) => {
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!skip.folders.includes(entry.name)) visit(child);
      } else if (
        extensions.some((ending) => entry.name.endsWith(ending)) &&
        !skip.endings.some((ending) => entry.name.endsWith(ending))
      ) {
        out.add(child);
      }
    }
  };
  for (const rel of roots) if (isFolder(root, rel)) visit(rel);
  return [...out].sort();
};

/** The validation rows that read folders and the file scope. */
const blueprintTree = (root, { files, areas, outside }) => {
  const errors = [];
  const roots = files.roots.filter((rel) => isFolder(root, rel));
  for (const rel of files.roots.filter((r) => !roots.includes(r)))
    errors.push(
      bad('files.roots', `lists ${rel}, which is not a folder.`, 'Fix the path, or remove it.')
    );
  const scope = sourceFiles(root, files);
  for (const [name, area] of Object.entries(areas)) {
    if (!isFolder(root, area.path))
      errors.push(
        bad(
          `areas.${name}.path`,
          `${area.path} is not a folder.`,
          'Fix the path, or remove the area.'
        )
      );
    else if (!scope.some((file) => inside(file, area.path)))
      errors.push(
        bad(
          `areas.${name}.path`,
          `${area.path} holds no file the rules read.`,
          'Point it at a folder of code the rules read.'
        )
      );
  }
  const areaPaths = Object.values(areas).map((area) => area.path);
  outside.forEach((item, n) => {
    const field = `outside[${n}]`;
    if (!isFolder(root, item.path))
      errors.push(
        bad(field, `${item.path} is not a folder.`, 'Delete the entry: its folder is gone.')
      );
    else if (!files.roots.includes(path.posix.dirname(item.path)))
      errors.push(
        bad(
          field,
          `${item.path} is not directly under a root.`,
          'List only folders directly under a root.'
        )
      );
    else if (areaPaths.some((folder) => inside(item.path, folder)))
      errors.push(
        bad(field, `${item.path} is inside an area.`, 'Delete the entry: the area covers it.')
      );
  });
  for (const rel of roots) {
    if (areaPaths.some((folder) => inside(rel, folder))) continue;
    for (const entry of readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const folder = `${rel}/${entry.name}`;
      if (
        entry.isDirectory() &&
        !files.skip.folders.includes(entry.name) &&
        !areaPaths.some((area) => inside(folder, area)) &&
        !outside.some((item) => item.path === folder)
      )
        errors.push(
          bad(
            'outside',
            `${folder} is in neither areas nor outside.`,
            'Add it to outside with the reason it is no area, or make it an area.'
          )
        );
    }
  }
  return errors;
};

export const loadBlueprint = (root, { tree = true } = {}) => {
  if (!existsSync(path.join(root, BLUEPRINT_FILE)))
    return { errors: [bad('file', 'is missing.', 'Restore it at the repository root.')] };
  const { data, error } = readYaml(root, BLUEPRINT_FILE);
  if (error)
    return { errors: [bad('file', `is not valid YAML (${error}).`, 'Fix its YAML syntax.')] };
  const errors = blueprintShape(data);
  if (!errors.length && tree) errors.push(...blueprintTree(root, data));
  return { blueprint: data, errors };
};

/** Every area whose folder holds the file. */
const areasOf = (areas, file) =>
  Object.keys(areas).filter((name) => inside(file, areas[name].path));

/** The bans the flow implies (a step never requires an earlier step), then the written ones. */
const bansOf = ({ flow = [], bans = [] }) => {
  const steps = flow.map((step) => [step].flat());
  return [
    ...steps.flatMap((step, n) =>
      n ? step.map((from) => ({ from, to: steps.slice(0, n).flat() })) : []
    ),
    ...bans,
  ];
};

/** Whether a text breaks a `text` rule: a match pattern hits and no unless pattern does. */
export const textTest = ({ match, unless = [] }) => {
  const [hits, spares] = [match, unless].map((list) =>
    list.map((item) => new RegExp(item.pattern))
  );
  return (text) => hits.some((re) => re.test(text)) && !spares.some((re) => re.test(text));
};

const relative = (root, file) => path.relative(root, file).split(path.sep).join('/');

const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export const resolveModule = (from, request, extensions) => {
  const base = path.resolve(path.dirname(from), request);
  return [
    base,
    ...extensions.map((ext) => `${base}${ext}`),
    ...extensions.map((ext) => path.join(base, `index${ext}`)),
  ].find((p) => existsSync(p) && extensions.some((ext) => p.endsWith(ext)));
};

/** The finder of each rule kind, `(root, files, rule, blueprint)` -> sorted items. */
const FINDERS = {
  imports: (root, files, rule, { areas, files: { extensions } }) => {
    const bans = bansOf(rule);
    const edges = new Set();
    for (const file of files) {
      const from = areasOf(areas, file);
      const banned = bans.filter((ban) => from.includes(ban.from)).flatMap((ban) => ban.to);
      if (!banned.length) continue;
      const full = path.join(root, file);
      for (const match of readFileSync(full, 'utf8').matchAll(
        /require\(\s*['"](\.[^'"]+)['"]\s*\)/g
      )) {
        const target = resolveModule(full, match[1], extensions);
        if (!target) continue;
        const to = relative(root, target);
        if (areasOf(areas, to).some((name) => banned.includes(name))) edges.add(`${file} -> ${to}`);
      }
    }
    return [...edges].sort();
  },
  text: (root, files, rule) => {
    const breaks = textTest(rule);
    return files.filter((file) => breaks(readFileSync(path.join(root, file), 'utf8')));
  },
  // A file breaks the rule when its name carries the ending of an area it is
  // not in, or when it is in an `every` area without that area's ending.
  names: (root, files, { endings, every = [], free = [] }, { areas, files: { extensions } }) =>
    files.filter((file) => {
      const base = path.basename(file);
      const extension = extensions
        .filter((item) => base.endsWith(item))
        .reduce((longest, item) => (item.length > longest.length ? item : longest));
      const name = base.slice(0, -extension.length);
      const home = areasOf(areas, file);
      return (
        Object.entries(endings).some(
          ([area, ending]) => name.endsWith(ending) && !home.includes(area)
        ) ||
        (!free.includes(name) &&
          every.some((area) => home.includes(area) && !name.endsWith(endings[area])))
      );
    }),
};

/** The same list checked both ways: nothing new, nothing stale. */
export const againstList = (found, known, label, fix, listFile) => {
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
export const routeTable = (root, chains, extensions) => {
  const src = path.join(root, 'src');
  const rel = (file) => relative(root, file);
  const table = [];
  const visit = (file, prefix) => {
    const source = readFileSync(file, 'utf8');
    // A path written as a template (`/${NETWORK_ID}/account`) interpolates a parameter.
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
      const target = resolveModule(file, m[2], extensions);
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

export const documentedRoutes = (root) => {
  const doc = load(readFileSync(path.join(root, 'docs', 'openapi.yaml'), 'utf8'));
  return Object.entries(doc.paths ?? {})
    .flatMap(([route, item]) =>
      METHODS.filter((method) => item[method]).map((method) => routeKey(method, route))
    )
    .sort();
};

const routesBothWays = (root, chains, { files }) => ({
  inCode: [...new Set(routeTable(root, chains, files.extensions).map((route) => route.key))].sort(),
  inDoc: documentedRoutes(root),
});
const notIn = (items, others) => {
  const shapes = others.map(shape);
  return items.filter((item) => !shapes.includes(shape(item)));
};

/** The finders a `custom` rule names, each `({ inCode, inDoc })` -> sorted items. */
const CUSTOM = {
  undocumentedRoutes: ({ inCode, inDoc }) => notIn(inCode, inDoc),
  pathsWithNoRoute: ({ inCode, inDoc }) => notIn(inDoc, inCode),
};

export const check = (root, chains, loaded = loadBlueprint(root)) => {
  const { blueprint, errors } = loaded;
  if (errors.length) return errors;
  const files = sourceFiles(root, blueprint.files);
  let routes;
  return blueprint.rules.flatMap((rule) =>
    againstList(
      rule.kind === 'custom'
        ? CUSTOM[rule.finder]((routes ??= routesBothWays(root, chains, blueprint)))
        : FINDERS[rule.kind](root, files, rule, blueprint),
      [...rule.exceptions, ...allowedEntries(rule)],
      rule.label,
      rule.fix,
      BLUEPRINT_FILE
    )
  );
};

/** Every rule by its label with its exception count, in blueprint order. */
export const summaryLine = ({ rules }) => {
  const counts = rules.map((rule) => `${rule.exceptions.length} ${rule.label}`);
  const list =
    counts.length > 1 ? `${counts.slice(0, -1).join(', ')} and ${counts.at(-1)}` : counts[0];
  return `architecture: no new finding (${list} entries left to fix)`;
};

const PAGE = 'docs/ARCHITECTURE-RULES.md';
const code = (text) => `\`${text}\``;
const table = (head, rows) =>
  [head, head.map(() => '---'), ...rows]
    .map((cells) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`)
    .join('\n');
const codes = (items) => (items.length ? items.map(code).join(', ') : 'none');
const bullets = (items) => items.map((item) => `- ${item}`).join('\n');

/** The blocks a rule adds after its statement and fix, by kind. */
const KIND_BLOCKS = {
  imports: (rule, { areas }) => {
    const names = Object.keys(areas);
    const inFlow = (rule.flow ?? []).flat();
    const banned = new Map();
    for (const { from, to } of bansOf(rule))
      banned.set(from, new Set([...(banned.get(from) ?? []), ...to]));
    const side = names.filter(
      (name) => (rule.bans ?? []).some((ban) => ban.from === name) && !inFlow.includes(name)
    );
    return [
      ...(rule.flow
        ? [
            `Flow: ${rule.flow.map((step) => [step].flat().map(code).join(' / ')).join(' → ')}. A step never requires an earlier step, and may require a later one unless the table below bans it.`,
          ]
        : []),
      ...(side.length ? [`Side areas, outside the flow: ${side.map(code).join(', ')}.`] : []),
      table(
        ['Area', 'May not require'],
        names
          .filter((name) => banned.has(name))
          .map((name) => [
            code(name),
            names
              .filter((other) => banned.get(name).has(other))
              .map(code)
              .join(', '),
          ])
      ),
      'Any other area may be required.',
    ];
  },
  text: ({ match, unless = [] }) => [
    'A file breaks the rule when it matches any of:',
    bullets(match.map((item) => code(item.pattern))),
    ...(unless.length
      ? ['unless it also matches:', bullets(unless.map((item) => code(item.pattern)))]
      : []),
  ],
  custom: ({ finder }) => [`Found by the script's ${code(finder)} finder.`],
  names: ({ endings, every = [], free = [] }) => [
    "A file's name is its file name without the extension. A name that carries an area's ending lives in that area. Where the last column says yes, every file of the area carries it.",
    table(
      ['Area', 'File names end in', 'Every file'],
      Object.entries(endings).map(([area, ending]) => [
        code(area),
        code(ending),
        every.includes(area) ? 'yes' : 'no',
      ])
    ),
    `Names that need no ending where every file carries one: ${codes(free)}.`,
  ],
};

/** The page of the blueprint, from its data alone, so the same blueprint gives the same bytes. */
export const renderRules = (blueprint) => {
  const { files, areas, outside, rules } = blueprint;
  return `${[
    '# Architecture rules',
    `This page is generated from ${code(BLUEPRINT_FILE)} by ${code('npm run generate:architecture')}. Never edit it by hand: ${code('npm run check:architecture')} fails when it differs.`,
    '## Areas',
    table(
      ['Area', 'Folder', 'Purpose'],
      Object.entries(areas).map(([name, area]) => [code(name), code(area.path), area.purpose])
    ),
    'A file belongs to every area whose folder holds it.',
    '## Folders outside the areas',
    table(
      ['Folder', 'Reason'],
      outside.map((item) => [code(item.path), item.reason])
    ),
    `No ${code('imports')} rule applies inside them, and a new folder under a root must join one of the two tables unless its name is listed under skipped folders below.`,
    '## Files the rules read',
    'Every rule reads each file under a root whose name ends with an extension, except inside a skipped folder or with a skipped ending.',
    bullets([
      `Roots: ${codes(files.roots)}`,
      `Extensions: ${codes(files.extensions)}`,
      `Skipped folders: ${codes(files.skip.folders)}`,
      `Skipped endings: ${codes(files.skip.endings)}`,
    ]),
    '## Rules',
    "Each list is checked both ways: a new item fails, and an entry the code no longer has fails until it is deleted. Adding an entry needs the owner's agreement in the pull request.",
    ...rules.flatMap((rule) => [
      `### ${rule.label}`,
      rule.statement,
      `Fix: ${rule.fix}`,
      ...KIND_BLOCKS[rule.kind](rule, blueprint),
      `Exceptions (${rule.exceptions.length}): ${rule.exceptionsNote}`,
      rule.exceptions.length ? bullets(rule.exceptions.map(code)) : 'None.',
      ...(rule.allowed?.length
        ? [
            `Allowed by design (${rule.allowed.length}): the rule's finder reports these and they stay.`,
            bullets(rule.allowed.map(({ entry, why }) => `${code(entry)}: ${why}`)),
          ]
        : []),
    ]),
  ].join('\n\n')}\n`;
};

export const freshness = (root, blueprint) =>
  generatedFindings(
    root,
    new Map([[PAGE, renderRules(blueprint)]]),
    'npm run generate:architecture',
    'architecture.yaml renders'
  );

const allowedEntries = (rule) => (rule.allowed ?? []).map((item) => item.entry);

/**
 * Every list that takes code out of a rule's reach, as `[name, entries]`: the
 * skipped folders and endings, `outside`, and per rule (by id, which a
 * renamed label keeps) its `exceptions`, `allowed`, free names and `unless`
 * patterns.
 */
const exemptionLists = ({ files, outside, rules }) => [
  ['skipped folders', files?.skip?.folders ?? []],
  ['skipped endings', files?.skip?.endings ?? []],
  ['outside', (outside ?? []).map((item) => item.path)],
  ...(rules ?? []).flatMap((rule) => [
    [`${rule.id} exceptions`, rule.exceptions ?? []],
    [`${rule.id} allowed`, allowedEntries(rule)],
    [`${rule.id} free`, rule.free ?? []],
    [`${rule.id} unless`, (rule.unless ?? []).map((item) => item.pattern)],
  ]),
];

/**
 * The entries the `head` blueprint has in a list of exemptions that `base`
 * does not, as `list: entry`. An entry moved from `exceptions` to `allowed`
 * counts: staying for good is a decision too.
 */
export const grownLists = (base, head) => {
  const before = new Map(exemptionLists(base));
  return exemptionLists(head).flatMap(([name, entries]) =>
    entries
      .filter((entry) => !(before.get(name) ?? []).includes(entry))
      .map((entry) => `${name}: ${entry}`)
  );
};

/** `--grown-since <file>`: the lines to print and the exit code. */
export const grownSince = (root, baseFile) => {
  const head = loadBlueprint(root, { tree: false });
  if (head.errors.length) return { lines: head.errors, code: 1 };
  let base;
  try {
    base = load(readFileSync(baseFile, 'utf8'));
  } catch (error) {
    return {
      lines: [`--grown-since: cannot read the earlier blueprint: ${error.message}`],
      code: 1,
    };
  }
  if (!isMapping(base))
    return { lines: ['--grown-since: the earlier blueprint is not a mapping.'], code: 1 };
  const grown = grownLists(base, head.blueprint);
  return grown.length
    ? {
        lines: [
          ...grown,
          `\narchitecture: ${grown.length} new exemption(s) in ${BLUEPRINT_FILE}. Each one is a decision of the owner.`,
        ],
        code: 1,
      }
    : { lines: ['architecture: no list of exemptions grew.'], code: 0 };
};

// A symlink to this file runs it too.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const since = process.argv.indexOf('--grown-since');
  if (since !== -1) {
    const { lines, code } = grownSince(root, process.argv[since + 1] ?? '');
    (code ? console.error : console.log)(lines.join('\n'));
    process.exit(code);
  }
  const write = process.argv.includes('--write');
  const loaded = loadBlueprint(root);
  if (loaded.errors.length) {
    console.error(loaded.errors.join('\n'));
    console.error(
      `\narchitecture: ${loaded.errors.length} finding(s)${write ? ', nothing written' : ''}.`
    );
    process.exit(1);
  }
  if (write) {
    mkdirSync(path.join(root, path.dirname(PAGE)), { recursive: true });
    writeFileSync(path.join(root, PAGE), renderRules(loaded.blueprint));
    console.log(`architecture: wrote ${PAGE}.`);
    process.exit(0);
  }
  const { BLOCKCHAINS } = createRequire(import.meta.url)(
    path.join(root, 'src', 'constants', 'blockchains.js')
  );
  const errors = [...check(root, BLOCKCHAINS, loaded), ...freshness(root, loaded.blueprint)];
  if (errors.length) {
    console.error(errors.join('\n'));
    console.error(`\narchitecture: ${errors.length} finding(s).`);
    process.exit(1);
  }
  console.log(summaryLine(loaded.blueprint));
}
