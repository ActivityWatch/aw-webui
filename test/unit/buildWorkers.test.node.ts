import { execFileSync } from 'child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import os from 'os';
import path from 'path';

// Exercise the real vue.config.js in a fresh Node process, replacing only the
// OS inputs. In particular, Node 20 can report 24 affinity CPUs with a 2-CPU quota.
const root = path.resolve(__dirname, '../..');
let scratch: string;
beforeEach(() => {
  scratch = mkdtempSync(path.join(os.tmpdir(), 'aw-build-workers-'));
});
afterEach(() => {
  rmSync(scratch, { recursive: true, force: true });
});

function runConfig(files: Record<string, string>, affinity: number | null = 24, inspectRule = '') {
  const preload = path.join(scratch, 'os.cjs');
  writeFileSync(
    preload,
    `
    const fs = require('fs');
    const os = require('os');
    const files = ${JSON.stringify(files)};
    const originalRead = fs.readFileSync;
    fs.readFileSync = function(file, ...args) {
      if (typeof file === 'string' && (file.startsWith('/proc/self/') || file.startsWith('/sys/fs/cgroup/'))) {
        if (Object.hasOwn(files, file)) return files[file];
        throw Object.assign(new Error('unavailable'), { code: 'ENOENT' });
      }
      return originalRead.call(this, file, ...args);
    };
    os.cpus = () => Array(24).fill({});
    os.availableParallelism = ${affinity === null ? 'undefined' : `() => ${affinity}`};
  `
  );
  const args = ['--require', preload];
  if (inspectRule) {
    args.push(
      'node_modules/@vue/cli-service/bin/vue-cli-service.js',
      'inspect',
      '--mode',
      'production',
      '--rule',
      inspectRule
    );
  } else {
    args.push(
      '--input-type=module',
      '-e',
      "import config from './vue.config.js'; console.log('PARALLEL=' + JSON.stringify(config.parallel));"
    );
  }
  return execFileSync(process.execPath, args, {
    cwd: root,
    encoding: 'utf8',
    // Jest sets NODE_ENV=test; Vue CLI deliberately preserves an explicit value.
    env: { ...process.env, NODE_ENV: 'production' },
  });
}

const v2Mount = '31 23 0:28 / /sys/fs/cgroup rw - cgroup2 cgroup rw\n';
function v2(quota: string) {
  return {
    '/proc/self/cgroup': '0::/build/slot\n',
    '/proc/self/mountinfo': v2Mount,
    '/sys/fs/cgroup/build/slot/cpu.max': quota,
  };
}

test('24 affinity CPUs and a two-CPU v2 quota produce one worker', () => {
  expect(runConfig(v2('200000 100000'))).toContain('PARALLEL=1');
});
test.each(['js', 'ts', 'tsx'])(
  'Vue CLI production rule %s passes the quota-sized pool to thread-loader',
  rule => {
    expect(runConfig(v2('200000 100000'), 24, rule)).toMatch(/workers: 1\b/);
  }
);
test('Vue CLI omits thread-loader entirely for a single CPU', () => {
  expect(runConfig(v2('100000 100000'), 24, 'ts')).not.toContain('thread-loader');
});
test.each(['100000 100000', '50000 100000'])('quota %s disables the pool', quota => {
  expect(runConfig(v2(quota))).toContain('PARALLEL=false');
});
test('fractional CPU budgets do not round up into another worker', () => {
  expect(runConfig(v2('250000 100000'))).toContain('PARALLEL=1');
});
test('an unlimited leaf still respects a limited parent', () => {
  expect(
    runConfig({ ...v2('max 100000'), '/sys/fs/cgroup/build/cpu.max': '200000 100000' })
  ).toContain('PARALLEL=1');
});
test('a namespaced cgroup mount maps membership relative to its mount root', () => {
  expect(
    runConfig({
      '/proc/self/cgroup': '0::/container/build/slot\n',
      '/proc/self/mountinfo': v2Mount.replace(' / /sys/', ' /container /sys/'),
      '/sys/fs/cgroup/build/slot/cpu.max': '200000 100000',
    })
  ).toContain('PARALLEL=1');
});
test('an unrelated mounted cgroup does not constrain the process', () => {
  expect(
    runConfig({
      ...v2('max 100000'),
      '/proc/self/mountinfo':
        v2Mount + '32 23 0:28 /other /sys/fs/cgroup/unrelated rw - cgroup2 cgroup rw\n',
      '/sys/fs/cgroup/unrelated/cpu.max': '100000 100000',
    })
  ).toContain('PARALLEL=23');
});
test('a cgroup name starting with two dots is still inside the mount', () => {
  expect(
    runConfig({
      '/proc/self/cgroup': '0::/..build/slot\n',
      '/proc/self/mountinfo': v2Mount,
      '/sys/fs/cgroup/..build/slot/cpu.max': '200000 100000',
    })
  ).toContain('PARALLEL=1');
});
test('v1 CPU quota and period are respected', () => {
  expect(
    runConfig({
      '/proc/self/cgroup': '4:cpu,cpuacct:/build/slot\n',
      '/proc/self/mountinfo':
        '31 23 0:28 / /sys/fs/cgroup/cpu,cpuacct rw - cgroup cgroup rw,cpu,cpuacct\n',
      '/sys/fs/cgroup/cpu,cpuacct/build/slot/cpu.cfs_quota_us': '200000',
      '/sys/fs/cgroup/cpu,cpuacct/build/slot/cpu.cfs_period_us': '100000',
    })
  ).toContain('PARALLEL=1');
});
test('affinity remains an upper bound', () => {
  expect(runConfig(v2('800000 100000'), 2)).toContain('PARALLEL=1');
});
test.each(['max 100000', 'garbage', '200000 0'])(
  'unlimited or invalid quota %s preserves affinity sizing',
  quota => {
    expect(runConfig(v2(quota), 4)).toContain('PARALLEL=3');
  }
);
test('missing cgroup files preserve ordinary host sizing', () => {
  expect(runConfig({})).toContain('PARALLEL=23');
});
test('older Node versions fall back to os.cpus without throwing', () => {
  expect(runConfig({}, null)).toContain('PARALLEL=23');
  expect(runConfig(v2('200000 100000'), null)).toContain('PARALLEL=1');
});
