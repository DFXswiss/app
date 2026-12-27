/**
 * The topics of the shared tests: where each test of e2e-stack/specs/shared/ stands on the live check's dashboard.
 *
 * e2e-stack/live-topics.json is the catalogue: a version and the ordered areas, each with its ordered groups, as a
 * customer or an operator thinks of the app (App, Buy, Sell, ...). Every test of a shared file names its group and a
 * short label with two Playwright annotations, literally in its declaration:
 *
 *   test('…', { annotation: [
 *     { type: 'topic-group', description: 'App / Start' },
 *     { type: 'topic-label', description: 'Start page opens' },
 *   ] }, async ({ page }) => { … });
 *
 * The label says in English what works when the tile is green, for an operator who does not know the code: no route,
 * switch or file, at most 60 characters, once per group. A group holds at most 10 tests and an area at most 10 groups;
 * a full group is split by topic by a person (a new group in the catalogue).
 *
 * The order of a test is area position × 1000000 + group position × 1000 + its position in its group, each counted
 * from 1; the position in a group follows the shared files in the order of their names, then the order in the file.
 * The environment reporter writes `topic: { area, group, label, order }` into each test line of the log.
 *
 * The check reads the files (TypeScript syntax, no run): checkLiveTopics. The light check holds the versioned files to
 * it (live-topics.unit.spec.ts) and proves each rule with a failing example.
 */

import * as fs from 'fs';
import * as path from 'path';
import * as ts from 'typescript';
import { isSharedSpec } from './test-environments';

export const LIVE_TOPICS_FILE = path.join(__dirname, '..', '..', 'live-topics.json');
const TOPICS_LABEL = 'e2e-stack/live-topics.json';

export const TOPIC_GROUP = 'topic-group';
export const TOPIC_LABEL = 'topic-label';
export const MAX_GROUPS_PER_AREA = 10;
export const MAX_TESTS_PER_GROUP = 10;
export const MAX_LABEL_LENGTH = 60;
const SEPARATOR = ' / ';

export interface Topic {
  area: string;
  group: string;
  label: string;
  order: number;
}

export interface TopicCatalogue {
  version: number;
  areas: { area: string; groups: string[] }[];
}

export interface LiveTopicsCheck {
  /** Every test of the shared files with its topic, keyed by topicKey(group, label). */
  topics: Map<string, Topic & { file: string; title: string }>;
  errors: string[];
}

/** The key of a topic: its group as the annotation writes it (`Area / Group`) and its label. */
export function topicKey(group: string, label: string): string {
  return `${group}\n${label}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Checks the text of live-topics.json; every error says what to fix. */
export function checkCatalogue(text: string): { catalogue?: TopicCatalogue; errors: string[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { errors: [`${TOPICS_LABEL} is no valid JSON: ${(error as Error).message}`] };
  }
  if (!isRecord(parsed) || !Number.isInteger(parsed.version) || (parsed.version as number) < 1) {
    return { errors: [`${TOPICS_LABEL} must be one object with a "version" (a whole number from 1) and "areas"`] };
  }
  if (!Array.isArray(parsed.areas) || parsed.areas.length === 0) {
    return { errors: [`${TOPICS_LABEL} must name its areas in "areas", in the order of the dashboard`] };
  }
  const errors: string[] = [];
  const areas: TopicCatalogue['areas'] = [];
  const name = (value: unknown, what: string): string | undefined => {
    if (typeof value !== 'string' || value.trim() === '' || value !== value.trim()) {
      errors.push(`${TOPICS_LABEL}: ${what} ${JSON.stringify(value)} must be a non-empty text without outer spaces`);
      return undefined;
    }
    if (value.includes('/'))
      errors.push(`${TOPICS_LABEL}: ${what} "${value}" must not hold "/", which separates area and group`);
    return value;
  };
  const seenAreas = new Set<string>();
  for (const entry of parsed.areas as unknown[]) {
    if (
      !isRecord(entry) ||
      !Array.isArray(entry.groups) ||
      Object.keys(entry).some((key) => !['area', 'groups'].includes(key))
    ) {
      errors.push(
        `${TOPICS_LABEL}: every area is { "area": "<name>", "groups": ["<group>", …] }, found ${JSON.stringify(entry)}`,
      );
      continue;
    }
    const area = name(entry.area, 'the area');
    if (area === undefined) continue;
    if (seenAreas.has(area)) errors.push(`${TOPICS_LABEL} names the area "${area}" twice`);
    seenAreas.add(area);
    if (entry.groups.length === 0) errors.push(`${TOPICS_LABEL}: the area "${area}" has no group`);
    if (entry.groups.length > MAX_GROUPS_PER_AREA) {
      errors.push(
        `${TOPICS_LABEL}: the area "${area}" has ${entry.groups.length} groups, at most ${MAX_GROUPS_PER_AREA} are` +
          ' allowed. A person splits the area by topic.',
      );
    }
    const groups: string[] = [];
    for (const value of entry.groups as unknown[]) {
      const group = name(value, `a group of "${area}"`);
      if (group === undefined) continue;
      if (groups.includes(group)) errors.push(`${TOPICS_LABEL}: the area "${area}" names the group "${group}" twice`);
      groups.push(group);
    }
    areas.push({ area, groups });
  }
  return errors.length > 0 ? { errors } : { catalogue: { version: parsed.version as number, areas }, errors };
}

/** The calls that declare a test: test(…), test.only/fixme/fail/skip/slow(…) with a function as the last argument. */
const TEST_MODIFIERS = ['only', 'fixme', 'fail', 'skip', 'slow'];

function isTestDeclaration(node: ts.CallExpression): boolean {
  const last = node.arguments[node.arguments.length - 1];
  if (node.arguments.length < 2 || !last || !(ts.isArrowFunction(last) || ts.isFunctionExpression(last))) return false;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text === 'test';
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === 'test' &&
    TEST_MODIFIERS.includes(callee.name.text)
  );
}

function isDescribe(node: ts.Node): node is ts.CallExpression {
  if (!ts.isCallExpression(node)) return false;
  let callee: ts.Expression = node.expression;
  while (ts.isPropertyAccessExpression(callee)) {
    if (callee.name.text === 'describe') return true;
    callee = callee.expression;
  }
  return false;
}

/** True when a declaration stands only in the file, in blocks and in test.describe callbacks (no loop, no function). */
function declaredPlainly(node: ts.Node): boolean {
  for (let current = node.parent; current && !ts.isSourceFile(current); current = current.parent) {
    if (ts.isExpressionStatement(current) || ts.isBlock(current)) continue;
    if ((ts.isArrowFunction(current) || ts.isFunctionExpression(current)) && isDescribe(current.parent)) continue;
    if (isDescribe(current)) continue;
    return false;
  }
  return true;
}

interface DeclaredTest {
  file: string;
  line: number;
  title: string;
  group?: string;
  label?: string;
}

/** The tests one shared file declares, with their annotations; every declaration the scan cannot read is an error. */
export function declaredTests(file: string, text: string): { tests: DeclaredTest[]; errors: string[] } {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const tests: DeclaredTest[] = [];
  const errors: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isTestDeclaration(node)) {
      const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
      const where = `e2e-stack/specs/${file} line ${line}`;
      const [titleNode, details] = node.arguments;
      if (!ts.isStringLiteral(titleNode) && !ts.isNoSubstitutionTemplateLiteral(titleNode)) {
        errors.push(`${where}: the title of a shared test must be one plain text, so its topic can be read`);
      } else if (!declaredPlainly(node)) {
        errors.push(
          `${where} ("${titleNode.text}"): a shared test is declared in the file or in test.describe only, not in a` +
            ' loop or a function, so its topic can be read',
        );
      } else {
        const declared: DeclaredTest = { file, line, title: titleNode.text };
        const annotations = node.arguments.length >= 3 ? readAnnotations(details, where, errors) : [];
        for (const { type, description } of annotations) {
          if (type === TOPIC_GROUP) declared.group = description;
          if (type === TOPIC_LABEL) declared.label = description;
        }
        tests.push(declared);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { tests, errors };
}

function readAnnotations(
  details: ts.Expression,
  where: string,
  errors: string[],
): { type: string; description: string }[] {
  const unreadable = (): [] => {
    errors.push(
      `${where}: write the details of a shared test as { annotation: [{ type: '${TOPIC_GROUP}', description: ` +
        `'<Area> / <Group>' }, { type: '${TOPIC_LABEL}', description: '<label>' }] } with plain texts`,
    );
    return [];
  };
  if (!ts.isObjectLiteralExpression(details)) return unreadable();
  const property = details.properties.find(
    (candidate) => candidate.name && ts.isIdentifier(candidate.name) && candidate.name.text === 'annotation',
  );
  if (!property) return [];
  if (!ts.isPropertyAssignment(property) || !ts.isArrayLiteralExpression(property.initializer)) return unreadable();
  const found: { type: string; description: string }[] = [];
  for (const element of property.initializer.elements) {
    if (!ts.isObjectLiteralExpression(element)) return unreadable();
    const text = (key: string): string | undefined => {
      const entry = element.properties.find((p) => p.name && ts.isIdentifier(p.name) && p.name.text === key);
      if (!entry || !ts.isPropertyAssignment(entry)) return undefined;
      const value = entry.initializer;
      return ts.isStringLiteral(value) || ts.isNoSubstitutionTemplateLiteral(value) ? value.text : undefined;
    };
    const type = text('type');
    if (type === undefined) return unreadable();
    if (type !== TOPIC_GROUP && type !== TOPIC_LABEL) continue;
    const description = text('description');
    if (description === undefined) return unreadable();
    if (found.some((other) => other.type === type)) {
      errors.push(`${where}: names ${type} twice; a test has one group and one label`);
    }
    found.push({ type, description });
  }
  return found;
}

/**
 * Checks the catalogue and the topics of the shared files (`files`: names below `specsDir` as specFilesIn gives them,
 * in that order; only those of specs/shared/ are read). Returns every topic with its order, and every error.
 */
export function checkLiveTopics(catalogueText: string, files: readonly string[], specsDir: string): LiveTopicsCheck {
  const topics: LiveTopicsCheck['topics'] = new Map();
  const { catalogue, errors } = checkCatalogue(catalogueText);
  const groupIndex = new Map<string, { area: string; group: string; areaPosition: number; groupPosition: number }>();
  catalogue?.areas.forEach(({ area, groups }, a) =>
    groups.forEach((group, g) =>
      groupIndex.set(`${area}${SEPARATOR}${group}`, { area, group, areaPosition: a + 1, groupPosition: g + 1 }),
    ),
  );
  const known = [...groupIndex.keys()].join(', ');
  const perGroup = new Map<string, DeclaredTest[]>();
  for (const file of files.filter(isSharedSpec)) {
    const scanned = declaredTests(file, fs.readFileSync(path.join(specsDir, file), 'utf8'));
    errors.push(...scanned.errors);
    for (const declared of scanned.tests) {
      const where = `e2e-stack/specs/${file} line ${declared.line} ("${declared.title}")`;
      if (declared.group === undefined || declared.label === undefined) {
        const missing = [
          declared.group === undefined ? TOPIC_GROUP : '',
          declared.label === undefined ? TOPIC_LABEL : '',
        ]
          .filter(Boolean)
          .join(' and ');
        errors.push(
          `${where} has no ${missing}. Every shared test names its group of ${TOPICS_LABEL} and a label` +
            ' (docs/test-environments.md, "Topics of the shared tests").',
        );
        continue;
      }
      if (catalogue && !groupIndex.has(declared.group)) {
        errors.push(`${where} names the group "${declared.group}", which ${TOPICS_LABEL} does not know (${known}).`);
        continue;
      }
      const label = declared.label;
      if (label.trim() === '' || label !== label.trim()) {
        errors.push(`${where}: its label must be a non-empty text without outer spaces.`);
        continue;
      }
      if (label.length > MAX_LABEL_LENGTH) {
        errors.push(
          `${where}: its label "${label}" has ${label.length} characters, at most ${MAX_LABEL_LENGTH} are allowed.`,
        );
        continue;
      }
      if (/[/\\]|\.spec\b|\.ts\b/.test(label)) {
        errors.push(`${where}: its label "${label}" names a route or a file; say what works when the tile is green.`);
        continue;
      }
      const group = perGroup.get(declared.group) ?? [];
      const twin = group.find((other) => other.label === label);
      if (twin) {
        errors.push(
          `${where}: its label "${label}" is already used in "${declared.group}" by e2e-stack/specs/${twin.file} line` +
            ` ${twin.line}. Each label is used once in its group.`,
        );
        continue;
      }
      group.push(declared);
      perGroup.set(declared.group, group);
    }
  }
  for (const [name, declared] of perGroup) {
    if (declared.length > MAX_TESTS_PER_GROUP) {
      errors.push(
        `the group "${name}" of ${TOPICS_LABEL} has ${declared.length} tests, at most ${MAX_TESTS_PER_GROUP} are` +
          ' allowed. A person splits the group by topic (a new group in the catalogue).',
      );
    }
    const position = groupIndex.get(name);
    if (!position) continue;
    declared.forEach((test, index) =>
      topics.set(topicKey(name, test.label as string), {
        area: position.area,
        group: position.group,
        label: test.label as string,
        order: position.areaPosition * 1_000_000 + position.groupPosition * 1_000 + index + 1,
        file: test.file,
        title: test.title,
      }),
    );
  }
  return { topics, errors };
}

/** checkLiveTopics on the versioned catalogue and the spec files of `specsDir`. */
export function readLiveTopics(
  specsDir: string,
  specFiles: readonly string[],
  file = LIVE_TOPICS_FILE,
): LiveTopicsCheck {
  if (!fs.existsSync(file)) return { topics: new Map(), errors: [`${TOPICS_LABEL} is missing (looked for ${file})`] };
  return checkLiveTopics(fs.readFileSync(file, 'utf8'), specFiles, specsDir);
}

/**
 * The topic of one test of a run, from its annotations: null for a test of a ci-only file without topic annotations;
 * an error when it names a topic the check does not know, or when a test of specs/shared/ (`shared`) has none (a
 * declaration the static scan did not recognise).
 */
export function topicOf(
  annotations: readonly { type: string; description?: string }[],
  topics: LiveTopicsCheck['topics'],
  shared = false,
): { topic: Topic | null; error?: string } {
  const group = annotations.find((annotation) => annotation.type === TOPIC_GROUP)?.description;
  const label = annotations.find((annotation) => annotation.type === TOPIC_LABEL)?.description;
  if (group === undefined && label === undefined) {
    return shared
      ? { topic: null, error: `a test of e2e-stack/specs/shared/ has no topic of ${TOPICS_LABEL}` }
      : { topic: null };
  }
  const found = group !== undefined && label !== undefined ? topics.get(topicKey(group, label)) : undefined;
  if (!found) {
    return { topic: null, error: `the topic "${group ?? '?'}" / "${label ?? '?'}" is not one of ${TOPICS_LABEL}` };
  }
  return { topic: { area: found.area, group: found.group, label: found.label, order: found.order } };
}
