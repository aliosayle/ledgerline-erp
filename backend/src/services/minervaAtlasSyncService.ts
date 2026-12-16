import { spawn, type ChildProcessWithoutNullStreams } from 'child_process';
import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

export type SyncJobPhase = 'queued' | 'running' | 'succeeded' | 'failed';

export type SyncJob = {
  id: string;
  phase: SyncJobPhase;
  slice: string;
  dryRun: boolean;
  includeSites: boolean;
  startedBy: string;
  startedAt: string;
  finishedAt: string | null;
  exitCode: number | null;
  lines: string[];
  lastLine: string | null;
  error: string | null;
};

type StartOpts = {
  slice?: string;
  dryRun?: boolean;
  includeSites?: boolean;
  sinceId?: number | null;
  limit?: number | null;
  startedBy: string;
};

const MAX_LINES = 400;
const jobs = new Map<string, SyncJob>();
let activeJobId: string | null = null;
let activeChild: ChildProcessWithoutNullStreams | null = null;

function repoRoot(): string {
  // backend/src/services → repo root
  return path.resolve(__dirname, '..', '..', '..');
}

function resolvePythonBin(): string {
  const candidates = [
    process.env.MINERVA_SYNC_PYTHON,
    process.env.PYTHON,
    process.platform === 'win32' ? 'C:\\Python313\\python.exe' : null,
    'python',
    'py',
  ].filter((v): v is string => !!v && v.trim().length > 0);

  for (const raw of candidates) {
    const trimmed = raw.trim().replace(/^"|"$/g, '');
    // Some shells set PYTHON=C:\Python313\ (a directory). Prefer python.exe inside.
    if (fs.existsSync(trimmed) && fs.statSync(trimmed).isDirectory()) {
      const exe = path.join(trimmed, process.platform === 'win32' ? 'python.exe' : 'python');
      if (fs.existsSync(exe)) return exe;
      continue;
    }
    if (path.isAbsolute(trimmed)) {
      if (fs.existsSync(trimmed)) return trimmed;
      continue;
    }
    // bare command name — let spawn resolve via PATH
    return trimmed;
  }
  return 'python';
}

function resolveScriptPath(): string {
  const root = repoRoot();
  const script = path.join(root, 'python', 'minerva_atlas_sync.py');
  if (!fs.existsSync(script)) {
    throw new Error(`Sync script missing: ${script}`);
  }
  return script;
}

function pushLine(job: SyncJob, raw: string) {
  const text = raw.replace(/\r/g, '').trimEnd();
  if (!text) return;
  for (const line of text.split('\n')) {
    const cleaned = line.trimEnd();
    if (!cleaned) continue;
    job.lines.push(cleaned);
    if (job.lines.length > MAX_LINES) {
      job.lines.splice(0, job.lines.length - MAX_LINES);
    }
    job.lastLine = cleaned;
  }
}

export function getSyncJob(id: string): SyncJob | null {
  return jobs.get(id) || null;
}

export function getActiveSyncJob(): SyncJob | null {
  if (!activeJobId) return null;
  return jobs.get(activeJobId) || null;
}

export function listRecentSyncJobs(limit = 10): SyncJob[] {
  return [...jobs.values()]
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))
    .slice(0, limit)
    .map((j) => ({ ...j, lines: j.lines.slice(-40) }));
}

export function startMinervaAtlasSync(opts: StartOpts): SyncJob {
  if (activeJobId) {
    const current = jobs.get(activeJobId);
    if (current && (current.phase === 'queued' || current.phase === 'running')) {
      const err = new Error('A Minerva sync is already running') as Error & { code?: string; job?: SyncJob };
      err.code = 'SYNC_BUSY';
      err.job = current;
      throw err;
    }
  }

  // Always rematch ALLSTOCK + SI warehouse (depots) so Sync stays Minerva-aligned
  // even when older clients still POST movements,docs without depots.
  let slice = (opts.slice || 'movements,docs').trim() || 'movements,docs';
  const parts = slice.split(',').map((p) => p.trim()).filter(Boolean);
  if (!parts.includes('depots')) {
    slice = ['depots', ...parts].join(',');
  }
  const job: SyncJob = {
    id: randomUUID(),
    phase: 'queued',
    slice,
    dryRun: !!opts.dryRun,
    includeSites: !!opts.includeSites,
    startedBy: opts.startedBy,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    exitCode: null,
    lines: [],
    lastLine: null,
    error: null,
  };
  jobs.set(job.id, job);
  activeJobId = job.id;

  const args = [resolveScriptPath(), '--slice', slice];
  if (opts.dryRun) args.push('--dry-run');
  if (opts.includeSites) args.push('--sites');
  if (opts.sinceId != null && Number.isFinite(opts.sinceId)) {
    args.push('--since-id', String(Math.trunc(opts.sinceId)));
  }
  if (opts.limit != null && Number.isFinite(opts.limit) && opts.limit > 0) {
    args.push('--limit', String(Math.trunc(opts.limit)));
  }

  const child = spawn(resolvePythonBin(), args, {
    cwd: repoRoot(),
    env: { ...process.env, PYTHONUNBUFFERED: '1' },
    windowsHide: true,
  });
  activeChild = child;
  job.phase = 'running';
  pushLine(job, `Starting Minerva→ATLAS sync (slice=${slice}${opts.dryRun ? ', dry-run' : ''})`);

  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => pushLine(job, chunk));
  child.stderr.on('data', (chunk: string) => pushLine(job, chunk));

  child.on('error', (err) => {
    job.phase = 'failed';
    job.error = err.message;
    job.finishedAt = new Date().toISOString();
    pushLine(job, `ERROR: ${err.message}`);
    if (activeJobId === job.id) {
      activeJobId = null;
      activeChild = null;
    }
  });

  child.on('close', (code) => {
    job.exitCode = code;
    job.finishedAt = new Date().toISOString();
    if (code === 0) {
      job.phase = 'succeeded';
      pushLine(job, 'Sync finished successfully');
    } else {
      job.phase = 'failed';
      job.error = job.error || `Sync exited with code ${code ?? 'unknown'}`;
      pushLine(job, job.error);
    }
    if (activeJobId === job.id) {
      activeJobId = null;
      activeChild = null;
    }
  });

  return job;
}

/** One-shot `--status` (ALIOSS RO). */
export function runMinervaAtlasSyncStatus(timeoutMs = 60_000): Promise<{
  ok: boolean;
  exitCode: number | null;
  output: string;
}> {
  return new Promise((resolve) => {
    const child = spawn(resolvePythonBin(), [resolveScriptPath(), '--status'], {
      cwd: repoRoot(),
      env: { ...process.env, PYTHONUNBUFFERED: '1' },
      windowsHide: true,
    });
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      resolve({ ok: false, exitCode: null, output: output || 'Status timed out' });
    }, timeoutMs);

    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (c: string) => {
      output += c;
    });
    child.stderr.on('data', (c: string) => {
      output += c;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, exitCode: null, output: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, exitCode: code, output: output.trim() });
    });
  });
}

export function publicJobView(job: SyncJob, fullLogs = false) {
  return {
    id: job.id,
    phase: job.phase,
    slice: job.slice,
    dryRun: job.dryRun,
    includeSites: job.includeSites,
    startedBy: job.startedBy,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    exitCode: job.exitCode,
    lastLine: job.lastLine,
    error: job.error,
    lines: fullLogs ? job.lines : job.lines.slice(-60),
  };
}
