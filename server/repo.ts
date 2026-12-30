import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveModuleRepoRoot } from './modules.ts';

export interface RepoStatus {
  enabled: boolean;
  rootLabel: string | null;
}

const BACKUP_ROOT = path.resolve(process.cwd(), '.orbital-relay-data', 'repo-backups');
const MAX_READ_BYTES = 200_000;
const MAX_WRITE_BYTES = 300_000;
const MAX_LIST_FILES = 160;

const BLOCKED_DIRS = new Set([
  '.git',
  'node_modules',
  '.orbital-relay-data',
  'dist',
  'build',
  '.next',
  '.cache',
  'coverage',
]);

function isBlockedFileName(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === '.env' || lower.startsWith('.env.')) return true;
  if (lower.endsWith('.pem') || lower.endsWith('.key') || lower.endsWith('.p12') || lower.endsWith('.pfx')) return true;
  if (lower === 'id_rsa' || lower === 'id_ed25519' || lower.endsWith('.keystore')) return true;
  return false;
}

function getRepoRoot(): string | null {
  if (process.env.ENABLE_LOCAL_REPO_ACCESS?.trim().toLowerCase() !== 'true') return null;
  const raw = process.env.LOCAL_REPO_ROOT?.trim();
  if (!raw) return null;
  try {
    const resolved = fs.realpathSync(path.resolve(raw));
    const stat = fs.statSync(resolved);
    return stat.isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

export function getRepoStatus(): RepoStatus {
  const root = getRepoRoot();
  if (!root) return { enabled: false, rootLabel: null };
  return { enabled: true, rootLabel: path.basename(root) };
}

function getActiveRepoRoot(moduleId?: string | null): string | null {
  if (moduleId) {
    const mod = resolveModuleRepoRoot(moduleId);
    return mod ? mod.root : null;
  }
  return getRepoRoot();
}

function resolveConfinedPath(
  relativePath: string,
  allowMissingLeaf = false,
  moduleId?: string | null,
): { root: string; fullPath: string; normalizedRel: string } {
  const root = getActiveRepoRoot(moduleId);
  if (!root) {
    throw new Error(
      moduleId
        ? `Module repo "${moduleId}" is not available. Check ENABLE_LOCAL_REPO_ACCESS and .env.modules.`
        : 'Local repository access is disabled. Enable ENABLE_LOCAL_REPO_ACCESS and LOCAL_REPO_ROOT in .env.',
    );
  }
  if (!relativePath || typeof relativePath !== 'string' || relativePath.includes('\0')) {
    throw new Error('Invalid relative file path.');
  }
  const clean = relativePath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/').filter(Boolean);
  if (parts.length === 0) {
    throw new Error('File path cannot be empty.');
  }
  for (const part of parts) {
    if (part === '..' || part === '.') {
      throw new Error('Path traversal segments are not allowed.');
    }
    if (BLOCKED_DIRS.has(part.toLowerCase())) {
      throw new Error(`Access to protected directory "${part}" is blocked.`);
    }
  }
  const leaf = parts[parts.length - 1];
  if (isBlockedFileName(leaf)) {
    throw new Error(`Access to sensitive file "${leaf}" is blocked.`);
  }

  const candidate = path.resolve(root, parts.join(path.sep));
  if (!candidate.startsWith(root + path.sep)) {
    throw new Error('Resolved path escapes the allowlisted repository root.');
  }

  if (fs.existsSync(candidate)) {
    const real = fs.realpathSync(candidate);
    if (!real.startsWith(root + path.sep)) {
      throw new Error('Symlink target escapes the allowlisted repository root.');
    }
    return { root, fullPath: real, normalizedRel: parts.join('/') };
  }

  if (!allowMissingLeaf) {
    throw new Error(`File "${parts.join('/')}" was not found.`);
  }

  const parentDir = path.dirname(candidate);
  if (fs.existsSync(parentDir)) {
    const realParent = fs.realpathSync(parentDir);
    if (!realParent.startsWith(root + path.sep) && realParent !== root) {
      throw new Error('Parent directory escapes the allowlisted repository root.');
    }
  }
  return { root, fullPath: candidate, normalizedRel: parts.join('/') };
}

export function listRepoFiles(prefix = '', moduleId?: string | null): string[] {
  const root = getActiveRepoRoot(moduleId);
  if (!root) return [];

  const results: string[] = [];
  const cleanPrefix = prefix.trim().replace(/\\/g, '/').toLowerCase();

  const walk = (dir: string, depth: number) => {
    if (depth > 4 || results.length >= MAX_LIST_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (results.length >= MAX_LIST_FILES) break;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (BLOCKED_DIRS.has(entry.name.toLowerCase())) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        if (isBlockedFileName(entry.name)) continue;
        const rel = path.relative(root, path.join(dir, entry.name)).replace(/\\/g, '/');
        if (!cleanPrefix || rel.toLowerCase().includes(cleanPrefix)) {
          results.push(rel);
        }
      }
    }
  };

  walk(root, 0);
  return results;
}

export interface RepoSearchHit {
  relativePath: string;
  line: number;
  snippet: string;
}

const BINARY_EXT_RE = /\.(png|jpe?g|gif|webp|ico|pdf|zip|tar|gz|woff2?|ttf|eot|mp3|mp4|webm|exe|dll|so|dylib|sqlite|db)$/i;

export function searchRepoFiles(
  rawQuery: string,
  moduleId?: string | null,
  maxHits = 30,
): RepoSearchHit[] {
  const root = getActiveRepoRoot(moduleId);
  if (!root) {
    throw new Error(
      moduleId
        ? `Module repo "${moduleId}" is not available. Check ENABLE_LOCAL_REPO_ACCESS and .env.modules.`
        : 'Local repository access is disabled. Enable ENABLE_LOCAL_REPO_ACCESS and LOCAL_REPO_ROOT in .env.',
    );
  }
  const needle = rawQuery.trim().toLowerCase();
  if (needle.length < 2) {
    throw new Error('Search query must be at least 2 characters.');
  }

  const hits: RepoSearchHit[] = [];
  let filesScanned = 0;

  const walk = (dir: string, depth: number) => {
    if (depth > 5 || hits.length >= maxHits || filesScanned >= 400) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (hits.length >= maxHits || filesScanned >= 400) break;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (BLOCKED_DIRS.has(entry.name.toLowerCase())) continue;
        walk(path.join(dir, entry.name), depth + 1);
      } else if (entry.isFile()) {
        if (isBlockedFileName(entry.name) || BINARY_EXT_RE.test(entry.name)) continue;
        const full = path.join(dir, entry.name);
        try {
          const stat = fs.statSync(full);
          if (stat.size <= 0 || stat.size > 150_000) continue;
          filesScanned += 1;
          const text = fs.readFileSync(full, 'utf8');
          if (text.includes('\0')) continue;
          const rel = path.relative(root, full).replace(/\\/g, '/');
          const lines = text.split(/\r?\n/);
          for (let i = 0; i < lines.length; i += 1) {
            if (lines[i].toLowerCase().includes(needle)) {
              hits.push({
                relativePath: rel,
                line: i + 1,
                snippet: lines[i].trim().slice(0, 160),
              });
              if (hits.length >= maxHits) break;
            }
          }
        } catch {
          continue;
        }
      }
    }
  };

  walk(root, 0);
  return hits;
}

export function readRepoFile(
  relativePath: string,
  moduleId?: string | null,
): { relativePath: string; content: string; byteSize: number } {
  const { fullPath, normalizedRel } = resolveConfinedPath(relativePath, false, moduleId);
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) {
    throw new Error('Path must point to a regular file.');
  }
  if (stat.size > MAX_READ_BYTES) {
    throw new Error(`File exceeds the safe read limit (${MAX_READ_BYTES} bytes).`);
  }
  const content = fs.readFileSync(fullPath, 'utf8');
  return { relativePath: normalizedRel, content, byteSize: stat.size };
}

export function applyApprovedRepoPatch(params: {
  relativePath: string;
  newContent: string;
  moduleId?: string | null;
}): { ok: true; relativePath: string; backupId: string | null; bytesWritten: number } {
  if (typeof params.newContent !== 'string') {
    throw new Error('Patch content must be text.');
  }
  const bytes = Buffer.byteLength(params.newContent, 'utf8');
  if (bytes > MAX_WRITE_BYTES) {
    throw new Error(`Patch content exceeds the safe write limit (${MAX_WRITE_BYTES} bytes).`);
  }

  const { fullPath, normalizedRel } = resolveConfinedPath(params.relativePath, true, params.moduleId);
  let backupId: string | null = null;

  if (fs.existsSync(fullPath)) {
    const existing = fs.readFileSync(fullPath);
    const hash = crypto.createHash('sha256').update(existing).digest('hex').slice(0, 12);
    backupId = `repo_${Date.now().toString(36)}_${hash}`;
    fs.mkdirSync(BACKUP_ROOT, { recursive: true });
    const metaPath = path.join(BACKUP_ROOT, `${backupId}.json`);
    fs.writeFileSync(
      metaPath,
      JSON.stringify(
        {
          backupId,
          relativePath: normalizedRel,
          createdAt: new Date().toISOString(),
          originalSha256: crypto.createHash('sha256').update(existing).digest('hex'),
          originalContent: existing.toString('utf8'),
        },
        null,
        2,
      ),
      'utf8',
    );
  } else {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  }

  const tmpPath = `${fullPath}.orbital-tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, params.newContent, 'utf8');
  fs.renameSync(tmpPath, fullPath);

  return {
    ok: true,
    relativePath: normalizedRel,
    backupId,
    bytesWritten: bytes,
  };
}
