import fs from 'fs';
import os from 'os';
import path from 'path';

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch {
    // Non-Linux hosts and inaccessible cgroup files keep the OS-derived default.
    return '';
  }
}

function quotaCPUs(quota, period) {
  const budget = Number(quota);
  const interval = Number(period);
  return budget > 0 && interval > 0 ? Math.max(1, Math.floor(budget / interval)) : Infinity;
}

// mountinfo escapes whitespace and backslashes in mount paths with octal codes.
const unescapePath = value =>
  value.replace(/\\([0-7]{3})/g, (_, octal) => String.fromCharCode(parseInt(octal, 8)));

export default function buildWorkers() {
  let cpus =
    typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const memberships = read('/proc/self/cgroup').split('\n');
  for (const mount of read('/proc/self/mountinfo').split('\n')) {
    const [info, filesystem] = mount.split(' - ');
    if (!filesystem) continue;
    const [type, , options = ''] = filesystem.split(' ');
    if (type !== 'cgroup2' && !(type === 'cgroup' && options.split(',').includes('cpu'))) continue;
    const membership = memberships.find(line => {
      const controllers = line.split(':')[1];
      return type === 'cgroup2' ? controllers === '' : controllers?.split(',').includes('cpu');
    });
    if (!membership) continue;
    const fields = info.split(' ');
    const mountRoot = unescapePath(fields[3]);
    const mountPoint = unescapePath(fields[4]);
    const group = membership.slice(membership.indexOf(':', membership.indexOf(':') + 1) + 1);
    // Only mounts containing this process's cgroup can constrain it. A separate
    // bind-mounted subtree may have a quota unrelated to this build.
    const relative = path.posix.relative(mountRoot, group);
    if (relative === '..' || relative.startsWith('../')) continue;
    // Include the mount root: its quota limits every descendant.
    let directory = path.posix.join(mountPoint, relative);
    while (directory) {
      if (type === 'cgroup2') {
        const [quota, period] = read(path.posix.join(directory, 'cpu.max')).split(/\s+/);
        cpus = Math.min(cpus, quotaCPUs(quota, period));
      } else {
        cpus = Math.min(
          cpus,
          quotaCPUs(
            read(path.posix.join(directory, 'cpu.cfs_quota_us')),
            read(path.posix.join(directory, 'cpu.cfs_period_us'))
          )
        );
      }
      directory = directory === mountPoint ? '' : path.posix.dirname(directory);
    }
  }
  // Leave one CPU to webpack's main process; a single CPU needs no worker pool.
  return cpus > 1 ? cpus - 1 : false;
}
