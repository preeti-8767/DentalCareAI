import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const children = new Set();
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}
function launch(args, cwd) {
  const child = spawn(process.execPath, args, { cwd, stdio: 'inherit', windowsHide: true });
  children.add(child);
  child.once('error', error => { console.error(error.message); stop(1); });
  child.once('exit', code => { children.delete(child); if (!stopping) stop(code || 1); });
  return child;
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
async function backendReady() {
  try {
    const response = await fetch('http://127.0.0.1:5000/api/health', { signal: AbortSignal.timeout(700) });
    const body = await response.json();
    return response.ok && body.message === 'DentalCareAI API is running';
  } catch { return false; }
}

if (await backendReady()) {
  console.log('Using the running DentalCareAI backend on port 5000.');
} else {
  launch(['--env-file-if-exists=.env', 'server.js'], path.join(root, 'backend'));
  const deadline = Date.now() + 20000;
  while (!stopping && !(await backendReady()) && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 300));
  if (!stopping && !(await backendReady())) { console.error('Backend did not start. Check the backend error above and port 5000.'); stop(1); }
}
if (!stopping) {
  console.log('Backend ready. Opening frontend server at http://127.0.0.1:5173/');
  launch([path.join(root, 'node_modules/vite/bin/vite.js'), ...process.argv.slice(2)], root);
}
