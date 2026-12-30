import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface BackupMeta {
  id: string;
  createdAt: string;
  reason: 'auto' | 'manual' | 'pre_delete' | 'pre_import';
  workflowCount: number;
  runCount: number;
  checksum: string;
  byteSize: number;
}

interface StoredBackup extends BackupMeta {
  payload: unknown;
}

const BACKUP_DIR = path.resolve(process.cwd(), '.orbital-relay-data', 'backups');
const MAX_BACKUPS = 20;
const ID_PATTERN = /^[a-zA-Z0-9_-]{6,64}$/;

function ensureBackupDir(): void {
  if (!fs.existsSync(BACKUP_DIR)) {
    fs.mkdirSync(BACKUP_DIR, { recursive: true, mode: 0o700 });
  }
}

function resolveBackupFile(id: string): string | null {
  if (!ID_PATTERN.test(id)) return null;
  const resolved = path.resolve(BACKUP_DIR, `${id}.json`);
  const boundary = BACKUP_DIR.endsWith(path.sep) ? BACKUP_DIR : `${BACKUP_DIR}${path.sep}`;
  if (!resolved.startsWith(boundary)) return null;
  return resolved;
}

export function listBackups(): BackupMeta[] {
  ensureBackupDir();
  const files = fs.readdirSync(BACKUP_DIR).filter((f) => f.endsWith('.json') && !f.startsWith('.tmp'));
  const items: BackupMeta[] = [];

  for (const file of files) {
    const full = path.resolve(BACKUP_DIR, file);
    if (!full.startsWith(`${BACKUP_DIR}${path.sep}`)) continue;
    try {
      const stat = fs.statSync(full);
      const raw = JSON.parse(fs.readFileSync(full, 'utf8')) as Partial<StoredBackup>;
      if (typeof raw.id === 'string' && typeof raw.createdAt === 'string' && typeof raw.checksum === 'string') {
        items.push({
          id: raw.id,
          createdAt: raw.createdAt,
          reason:
            raw.reason === 'manual' || raw.reason === 'pre_delete' || raw.reason === 'pre_import'
              ? raw.reason
              : 'auto',
          workflowCount: typeof raw.workflowCount === 'number' ? raw.workflowCount : 0,
          runCount: typeof raw.runCount === 'number' ? raw.runCount : 0,
          checksum: raw.checksum,
          byteSize: stat.size,
        });
      }
    } catch {
      // Skip unreadable snapshot
    }
  }

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function saveBackup(input: {
  reason: BackupMeta['reason'];
  workflowCount: number;
  runCount: number;
  payload: unknown;
}): BackupMeta {
  ensureBackupDir();
  const serializedPayload = JSON.stringify(input.payload);
  const checksum = crypto.createHash('sha256').update(serializedPayload).digest('hex').slice(0, 24);
  const id = `snap_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const createdAt = new Date().toISOString();

  const record: StoredBackup = {
    id,
    createdAt,
    reason: input.reason,
    workflowCount: input.workflowCount,
    runCount: input.runCount,
    checksum,
    byteSize: 0,
    payload: input.payload,
  };

  const target = resolveBackupFile(id);
  if (!target) {
    throw new Error('Could not resolve snapshot destination.');
  }

  const tmpFile = path.resolve(BACKUP_DIR, `.tmp.${id}.${crypto.randomBytes(4).toString('hex')}`);
  const finalJson = JSON.stringify(record);
  fs.writeFileSync(tmpFile, finalJson, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpFile, target);

  // Enforce rolling retention cap
  const all = listBackups();
  for (const stale of all.slice(MAX_BACKUPS)) {
    const stalePath = resolveBackupFile(stale.id);
    if (stalePath && fs.existsSync(stalePath)) {
      try {
        fs.unlinkSync(stalePath);
      } catch {
        // Ignore cleanup failure
      }
    }
  }

  return {
    id,
    createdAt,
    reason: record.reason,
    workflowCount: record.workflowCount,
    runCount: record.runCount,
    checksum,
    byteSize: Buffer.byteLength(finalJson, 'utf8'),
  };
}

export function readBackup(id: string): StoredBackup | null {
  const target = resolveBackupFile(id);
  if (!target || !fs.existsSync(target)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as StoredBackup;
    const verified = crypto
      .createHash('sha256')
      .update(JSON.stringify(parsed.payload))
      .digest('hex')
      .slice(0, 24);
    if (verified !== parsed.checksum) {
      throw new Error('Backup integrity checksum mismatch.');
    }
    return parsed;
  } catch {
    return null;
  }
}

export function deleteBackup(id: string): boolean {
  const target = resolveBackupFile(id);
  if (!target || !fs.existsSync(target)) return false;
  fs.unlinkSync(target);
  return true;
}
