// Runs every tools/test-*.mjs against its own local server, a few at a time. Usage:
//   npm test                  everything
//   npm test -- level doors   only those
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
const PORT = 8790, LANES = Math.max(1, Math.min(3, Math.floor(os.cpus().length / 1.5)));
const here = new URL('.', import.meta.url).pathname, root = new URL('..', import.meta.url).pathname;
const only = process.argv.slice(2);
const queue = fs.readdirSync(here).map((f) => /^test-(.+)\.mjs$/.exec(f)?.[1]).filter((n) => n && (!only.length || only.includes(n)));
const server = spawn(process.execPath, ['server.mjs', String(PORT)], { cwd: root, stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 500));
const failed = [];
const run = (name) => new Promise((done) => {
  const args = name === 'pacing' ? [] : [`http://localhost:${PORT}/?debug=1`, `${os.tmpdir()}/tallow-${name}`]; // pacing is a plain simulation
  const t0 = Date.now(); let out = '';
  const p = spawn(process.execPath, [`tools/test-${name}.mjs`, ...args], { cwd: root });
  p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  p.on('close', (code) => {
    console.log(`${code ? 'FAIL' : 'ok  '} ${name} (${Math.round((Date.now() - t0) / 1000)} s)`);
    if (code) { failed.push(name); console.log(out.split('\n').filter((l) => /FAIL|ERROR|error/.test(l)).map((l) => '     ' + l.slice(0, 300)).join('\n')); }
    done();
  });
});
await Promise.all(Array.from({ length: LANES }, async () => { while (queue.length) await run(queue.shift()); }));
server.kill();
console.log(failed.length ? `${failed.length} failed: ${failed.join(', ')}` : 'ALL PASS');
process.exit(failed.length ? 1 : 0);
