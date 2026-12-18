import { execFileSync } from 'child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// The full-stack harness starts front-api with the FEATURE_ENV its image knows (e2e-stack/scripts/front-api-feature-env.sh):
// `test` when the image ships config/features/test.json, `loc` for a front-api from before that set existed. Release
// #2236 failed its stack start because front-api `staging` refused `test` at boot.

const ROOT = join(__dirname, '..', '..');
const SCRIPT = join(ROOT, 'e2e-stack', 'scripts', 'front-api-feature-env.sh');
const COMPOSE = readFileSync(join(ROOT, 'e2e-stack', 'compose.yml'), 'utf8');
const UP = readFileSync(join(ROOT, 'e2e-stack', 'scripts', 'up.sh'), 'utf8');

interface Result {
  status: number;
  stdout: string;
  stderr: string;
  dockerArgs: string;
}

describe('e2e-stack/scripts/front-api-feature-env.sh', () => {
  let dir: string;

  beforeEach(() => {
    // A stand-in `docker` that records its arguments and plays the probe's answer: it runs the probe's shell command in
    // a fake image root holding the given config/features files, so the real `ls` and marker of the script run.
    dir = mkdtempSync(join(tmpdir(), 'front-api-feature-env-'));
    mkdirSync(join(dir, 'bin'));
    mkdirSync(join(dir, 'image'));
    writeFileSync(
      join(dir, 'bin', 'docker'),
      [
        '#!/bin/bash',
        'printf "%s\\n" "$@" > "$FAKE_DIR/args"',
        'if [ -n "${FAKE_DOCKER_FAIL:-}" ]; then echo "Unable to find image" >&2; exit 125; fi',
        'cd "$FAKE_DIR/image" && sh -c "${@: -1}"',
        '',
      ].join('\n'),
    );
    chmodSync(join(dir, 'bin', 'docker'), 0o755);
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function image(files: string[] | null): void {
    if (files === null) return;
    mkdirSync(join(dir, 'image', 'config', 'features'), { recursive: true });
    for (const file of files) writeFileSync(join(dir, 'image', 'config', 'features', file), '{}\n');
  }

  function run(args: string[], extraEnv: Record<string, string> = {}): Result {
    const env = {
      PATH: `${join(dir, 'bin')}:${process.env.PATH ?? ''}`,
      HOME: dir,
      FAKE_DIR: dir,
      ...extraEnv,
    } as unknown as NodeJS.ProcessEnv;
    let status = 0;
    let stdout = '';
    let stderr = '';
    try {
      stdout = execFileSync('bash', [SCRIPT, ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      const failure = error as { status: number; stdout: string; stderr: string };
      status = failure.status;
      stdout = failure.stdout;
      stderr = failure.stderr;
    }
    let dockerArgs = '';
    try {
      dockerArgs = readFileSync(join(dir, 'args'), 'utf8');
    } catch {
      // docker was not called
    }
    return { status, stdout, stderr, dockerArgs };
  }

  it('selects test for a front-api that ships its test switch set (develop)', () => {
    image(['dev.json', 'loc.json', 'prd.json', 'stg.json', 'test.json']);

    const result = run(['dfx-front-api:e2e']);

    expect(result).toMatchObject({ status: 0, stdout: 'test\n' });
  });

  it('selects loc for a front-api from before the test switch set (staging and main of release #2236)', () => {
    image(['dev.json', 'loc.json', 'prd.json', 'stg.json']);

    const result = run(['dfx-front-api:e2e']);

    expect(result).toMatchObject({ status: 0, stdout: 'loc\n' });
  });

  it('probes the named image itself, once, with a throwaway container', () => {
    image(['loc.json', 'test.json']);

    const result = run(['dfx-front-api:custom']);

    const args = result.dockerArgs.split('\n');
    expect(args.slice(0, 5)).toEqual(['run', '--rm', '--entrypoint', 'sh', 'dfx-front-api:custom']);
    expect(args).toContain('-c');
  });

  it.each([
    ['no config/features directory', null],
    ['neither test.json nor loc.json', ['dev.json', 'prd.json', 'stg.json']],
  ])('stops for an image with %s and never names a deployment environment', (_case, files) => {
    image(files);

    const result = run(['dfx-front-api:e2e']);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('ships neither config/features/test.json nor config/features/loc.json');
  });

  it('stops when Docker cannot run the image', () => {
    const result = run(['dfx-front-api:missing'], { FAKE_DOCKER_FAIL: '1' });

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain("front-api image 'dfx-front-api:missing' could not be probed");
    expect(result.stderr).toContain('Unable to find image');
  });

  it('stops when the probe answers without its end marker', () => {
    writeFileSync(join(dir, 'bin', 'docker'), '#!/bin/bash\necho test.json\n');
    chmodSync(join(dir, 'bin', 'docker'), 0o755);

    const result = run(['dfx-front-api:e2e']);

    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toContain('answered the probe of config/features unexpectedly');
  });

  it('refuses a call without an image', () => {
    const result = run([]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('usage: front-api-feature-env.sh <front-api image>');
    expect(result.dockerArgs).toBe('');
  });
});

describe('the harness wiring of the front-api switch set', () => {
  it('starts every front-api service with the selected FEATURE_ENV, not a fixed value', () => {
    const featureEnvs = COMPOSE.match(/^\s+FEATURE_ENV: .*$/gm) ?? [];

    // front-api and front-api-stg set it; front-api-dev takes front-api-stg's environment through its YAML anchor.
    expect(featureEnvs.map((line) => line.trim())).toEqual([
      'FEATURE_ENV: ${E2E_FRONT_API_FEATURE_ENV:-test}',
      'FEATURE_ENV: ${E2E_FRONT_API_FEATURE_ENV:-test}',
    ]);
    expect(COMPOSE).toMatch(/front-api-dev:\n(?:.*\n){0,5}\s+environment:\n\s+<<: \*front-api-hosted-env\n/);
  });

  it('chooses the switch set from the front-api image after the image is known and records it for every compose call', () => {
    const imageKnown = UP.lastIndexOf('export E2E_FRONT_API_IMAGE=');
    const selected = UP.indexOf('scripts/front-api-feature-env.sh" "$E2E_FRONT_API_IMAGE"');
    const recorded = UP.indexOf(
      'printf \'E2E_FRONT_API_FEATURE_ENV=%s\\n\' "$E2E_FRONT_API_FEATURE_ENV" >> "$generated_env"',
    );
    const started = UP.indexOf('compose up -d --no-recreate front-api proxy');

    expect(imageKnown).toBeGreaterThan(-1);
    expect(selected).toBeGreaterThan(imageKnown);
    expect(recorded).toBeGreaterThan(selected);
    expect(started).toBeGreaterThan(recorded);
  });
});
