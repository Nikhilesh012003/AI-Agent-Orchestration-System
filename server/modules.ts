import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './security.ts';

export interface ModuleRepoPublic {
  id: string;
  key: string;
  label: string;
  rootLabel: string;
  available: boolean;
}

interface ModuleRepoInternal extends ModuleRepoPublic {
  realPath: string;
}

export interface TicketDocMeta {
  fileName: string;
  ticketId: string | null;
  moduleId: string | null;
  track: string | null;
  title: string;
  updatedAt: string;
  byteSize: number;
}

export interface ModulesStatus {
  fileFound: boolean;
  modules: ModuleRepoPublic[];
  docsDirLabel: string;
  docsUsingCustomDir: boolean;
}

const DEFAULT_DOCS_DIR = path.resolve(process.cwd(), '.orbital-relay-data', 'ticket-docs');
const MAX_DOC_BYTES = 256 * 1024;
const SAFE_DOC_FILE_RE = /^[a-zA-Z0-9._-]{3,120}\.md$/;

function parseEnvFile(filePath: string): Record<string, string> {
  if (!fs.existsSync(filePath)) return {};
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const map: Record<string, string> = {};
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (key) map[key] = val;
    }
    return map;
  } catch {
    return {};
  }
}

function getModulesFilePath(): string {
  const custom = process.env.MODULE_REPOS_FILE?.trim();
  if (custom) return path.resolve(process.cwd(), custom);
  return path.resolve(process.cwd(), '.env.modules');
}

function formatModuleLabel(key: string): string {
  return key
    .replace(/^MODULE_/, '')
    .toLowerCase()
    .split('_')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function loadInternalModules(): {
  fileFound: boolean;
  modules: ModuleRepoInternal[];
  docsDir: string;
  docsUsingCustomDir: boolean;
} {
  const filePath = getModulesFilePath();
  const fileFound = fs.existsSync(filePath);
  const envMap = parseEnvFile(filePath);

  const modules: ModuleRepoInternal[] = [];
  for (const [key, rawVal] of Object.entries(envMap)) {
    if (!key.startsWith('MODULE_')) continue;
    const rawPath = rawVal.trim();
    if (!rawPath) continue;
    const id = key.replace(/^MODULE_/, '').toLowerCase();
    const label = formatModuleLabel(key) || id;
    let realPath = '';
    let available = false;
    let rootLabel = path.basename(rawPath) || id;
    try {
      const resolved = path.resolve(rawPath);
      if (fs.existsSync(resolved)) {
        const real = fs.realpathSync(resolved);
        if (fs.statSync(real).isDirectory()) {
          realPath = real;
          available = true;
          rootLabel = path.basename(real);
        }
      }
    } catch {
      available = false;
    }
    modules.push({ id, key, label, rootLabel, available, realPath });
  }

  let docsDir = DEFAULT_DOCS_DIR;
  let docsUsingCustomDir = false;
  const rawDocsDir = (envMap.TICKET_DOCS_DIR || process.env.TICKET_DOCS_DIR || '').trim();
  if (rawDocsDir) {
    try {
      const candidate = path.resolve(rawDocsDir);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
        docsDir = fs.realpathSync(candidate);
        docsUsingCustomDir = true;
      }
    } catch {
      // Fallback to safe workspace docs directory
    }
  }

  return { fileFound, modules, docsDir, docsUsingCustomDir };
}

export function getModulesStatus(): ModulesStatus {
  const { fileFound, modules, docsDir, docsUsingCustomDir } = loadInternalModules();
  return {
    fileFound,
    modules: modules.map(({ realPath: _r, ...pub }) => pub),
    docsDirLabel: docsUsingCustomDir ? path.basename(docsDir) : 'ticket-docs (local)',
    docsUsingCustomDir,
  };
}

export function resolveModuleRepoRoot(moduleId?: string | null): {
  root: string;
  label: string;
} | null {
  if (!moduleId || typeof moduleId !== 'string') return null;
  if (process.env.ENABLE_LOCAL_REPO_ACCESS?.trim().toLowerCase() !== 'true') return null;
  const { modules } = loadInternalModules();
  const match = modules.find((m) => m.id === moduleId.trim().toLowerCase());
  if (!match || !match.available || !match.realPath) return null;
  return { root: match.realPath, label: match.rootLabel };
}

function ensureDocsDir(): string {
  const { docsDir } = loadInternalModules();
  fs.mkdirSync(docsDir, { recursive: true });
  return fs.realpathSync(docsDir);
}

function parseDocHeader(content: string, fallbackFile: string): {
  title: string;
  ticketId: string | null;
  moduleId: string | null;
  track: string | null;
} {
  const titleMatch = content.match(/^#\s+(.+)$/m);
  const ticketMatch = content.match(/^\-\s*\*\*Ticket:\*\*\s*#?([^\r\n]+)/im);
  const moduleMatch = content.match(/^\-\s*\*\*Module:\*\*\s*([^\r\n]+)/im);
  const trackMatch = content.match(/^\-\s*\*\*Track:\*\*\s*([^\r\n]+)/im);
  return {
    title: (titleMatch?.[1] || fallbackFile.replace(/\.md$/i, '')).trim().slice(0, 120),
    ticketId: ticketMatch?.[1]?.trim().slice(0, 32) || null,
    moduleId: moduleMatch?.[1]?.trim().slice(0, 64) || null,
    track: trackMatch?.[1]?.trim().slice(0, 48) || null,
  };
}

export function listTicketDocs(): { docs: TicketDocMeta[]; docsDirLabel: string } {
  const { docsDir, docsUsingCustomDir } = loadInternalModules();
  const docsDirLabel = docsUsingCustomDir ? path.basename(docsDir) : 'ticket-docs (local)';
  if (!fs.existsSync(docsDir)) {
    return { docs: [], docsDirLabel };
  }

  let realDir: string;
  try {
    realDir = fs.realpathSync(docsDir);
  } catch {
    return { docs: [], docsDirLabel };
  }

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(realDir, { withFileTypes: true });
  } catch {
    return { docs: [], docsDirLabel };
  }

  const docs: TicketDocMeta[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !SAFE_DOC_FILE_RE.test(entry.name)) continue;
    const full = path.join(realDir, entry.name);
    try {
      const real = fs.realpathSync(full);
      if (!real.startsWith(realDir + path.sep)) continue;
      const stat = fs.statSync(real);
      if (stat.size <= 0 || stat.size > MAX_DOC_BYTES) continue;
      const content = fs.readFileSync(real, 'utf8');
      const header = parseDocHeader(content, entry.name);
      docs.push({
        fileName: entry.name,
        ticketId: header.ticketId,
        moduleId: header.moduleId,
        track: header.track,
        title: header.title,
        updatedAt: stat.mtime.toISOString(),
        byteSize: stat.size,
      });
    } catch {
      continue;
    }
  }

  docs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { docs: docs.slice(0, 100), docsDirLabel };
}

export function readTicketDoc(fileName: string): { fileName: string; content: string } | null {
  if (!SAFE_DOC_FILE_RE.test(fileName)) return null;
  const { docsDir } = loadInternalModules();
  if (!fs.existsSync(docsDir)) return null;
  try {
    const realDir = fs.realpathSync(docsDir);
    const candidate = path.resolve(realDir, fileName);
    if (!candidate.startsWith(realDir + path.sep) || !fs.existsSync(candidate)) return null;
    const real = fs.realpathSync(candidate);
    if (!real.startsWith(realDir + path.sep)) return null;
    const stat = fs.statSync(real);
    if (!stat.isFile() || stat.size > MAX_DOC_BYTES) return null;
    return {
      fileName,
      content: redactSecrets(fs.readFileSync(real, 'utf8')),
    };
  } catch {
    return null;
  }
}

export function saveApprovedTicketDoc(params: {
  ticketId: string;
  track: string;
  moduleName: string;
  title: string;
  markdown: string;
  redactOutbound?: boolean;
}): { ok: true; fileName: string; docsDirLabel: string; bytesWritten: number } {
  const cleanId = params.ticketId.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'draft';
  const cleanSlug = (params.title || 'resolution')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'resolution';
  const fileName = `ticket-${cleanId}-${cleanSlug}.md`;
  if (!SAFE_DOC_FILE_RE.test(fileName)) {
    throw new Error('Generated document filename is invalid.');
  }

  const rawBody = params.markdown.trim();
  if (!rawBody) {
    throw new Error('Markdown document content cannot be empty.');
  }
  const safeBody = params.redactOutbound !== false ? redactSecrets(rawBody) : rawBody;
  const hasTitle = /^#\s+/m.test(safeBody);
  const headerLines = [
    hasTitle ? '' : `# Ticket #${cleanId}: ${params.title || 'Resolution Record'}`,
    '',
    `- **Ticket:** #${cleanId}`,
    `- **Track:** ${params.track || 'General'}`,
    `- **Module:** ${params.moduleName || 'Unassigned'}`,
    `- **Updated:** ${new Date().toISOString().slice(0, 10)}`,
    '',
    '---',
    '',
  ].join('\n');

  const finalContent = safeBody.includes('**Ticket:**')
    ? `${safeBody}\n`
    : `${headerLines}${safeBody}\n`;

  const bytes = Buffer.byteLength(finalContent, 'utf8');
  if (bytes > MAX_DOC_BYTES) {
    throw new Error(`Markdown doc exceeds the safe limit (${MAX_DOC_BYTES} bytes).`);
  }

  const realDir = ensureDocsDir();
  const fullPath = path.resolve(realDir, fileName);
  if (!fullPath.startsWith(realDir + path.sep)) {
    throw new Error('Target document path escapes allowlisted docs directory.');
  }

  const tmpPath = `${fullPath}.orbital-tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, finalContent, 'utf8');
  fs.renameSync(tmpPath, fullPath);

  const { docsUsingCustomDir } = loadInternalModules();
  return {
    ok: true,
    fileName,
    docsDirLabel: docsUsingCustomDir ? path.basename(realDir) : 'ticket-docs (local)',
    bytesWritten: bytes,
  };
}
