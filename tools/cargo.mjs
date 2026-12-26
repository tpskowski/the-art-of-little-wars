import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { spawn } from 'node:child_process';

// Desktop shells on Windows may not see rustup on PATH until the next login.
const local = resolve(process.env.CARGO_HOME || resolve(homedir(), '.cargo'), 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo');
const child = spawn(existsSync(local) ? local : 'cargo', process.argv.slice(2), { stdio: 'inherit' });
child.on('error', error => {
  console.error('Unable to start Cargo. Install the Rust toolchain.', error.message);
  process.exitCode = 1;
});
child.on('exit', code => { process.exitCode = code ?? 1; });
