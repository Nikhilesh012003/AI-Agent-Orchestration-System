import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './security.ts';

export type SkillGroup = 'rule' | 'memory' | 'skill' | 'plugin_skill' | 'builtin';
export type SuggestedNodeType = 'agent' | 'critic' | 'router' | 'approval' | 'output';

export interface LocalSkillItem {
  id: string;
  name: string;
  kind: 'agents_md' | 'skill' | 'plugin';
  group: SkillGroup;
  pluginName?: string;
  nested?: boolean;
  suggestedNodeType: SuggestedNodeType;
  requiresApprovalHint?: boolean;
  sourceLabel: string;
  description: string;
  contentPreview: string;
  byteSize: number;
}

export interface AntigravityMeta {
  configured: boolean;
  configLabel: string | null;
  mcpServerNames: string[];
  hasHooksJson: boolean;
  builtinSkillsFound: number;
}

interface IndexedSkill extends LocalSkillItem {
  realPath: string;
  allowedRoot: string;
}

const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_FILES = 240;
const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.orbital-relay-data',
  'references',
  'examples',
  'scripts',
  '__pycache__',
]);

const CRITIC_NAME_RE =
  /review|audit|security|a11y|debug-optimize|memory-leak|cookie-debug|perf|troubleshoot|debt/i;
const OUTPUT_NAME_RE = /humanizer|brag|document_deliverables|slides|report/i;
const APPROVAL_NAME_RE = /playwright|browser|permissioned-github|wrangler/i;

let skillIndex = new Map<string, IndexedSkill>();
let cachedMeta: AntigravityMeta = {
  configured: false,
  configLabel: null,
  mcpServerNames: [],
  hasHooksJson: false,
  builtinSkillsFound: 0,
};
let lastScanAt = 0;

interface ScanRoot {
  dir: string;
  label: string;
  isGlobal: boolean;
  defaultGroup?: SkillGroup;
  pluginName?: string;
  maxDepth: number;
  strictWorkspace?: boolean;
}

function safeRealDir(candidate: string): string | null {
  if (!candidate || !fs.existsSync(candidate)) return null;
  try {
    const stat = fs.statSync(candidate);
    if (!stat.isDirectory()) return null;
    return fs.realpathSync(candidate);
  } catch {
    return null;
  }
}

function isWithinRoot(realPath: string, realRoot: string): boolean {
  if (realPath === realRoot) return true;
  return realPath.startsWith(realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`);
}

function resolveAntigravityRoots(): {
  roots: ScanRoot[];
  meta: AntigravityMeta;
} {
  const roots: ScanRoot[] = [];
  const meta: AntigravityMeta = {
    configured: false,
    configLabel: null,
    mcpServerNames: [],
    hasHooksJson: false,
    builtinSkillsFound: 0,
  };

  const enabled = String(process.env.ENABLE_LOCAL_SKILL_DISCOVERY || '').toLowerCase() === 'true';
  if (!enabled) return { roots, meta };

  const rawAg = String(process.env.ANTIGRAVITY_CONFIG_DIR || '').trim();
  const rawBuiltin = String(process.env.ANTIGRAVITY_BUILTIN_SKILLS_DIR || '').trim();

  if (rawAg) {
    const realInput = safeRealDir(path.resolve(rawAg));
    if (realInput) {
      // Allow pointing to either ~/.gemini OR ~/.gemini/config
      const nestedConfig = safeRealDir(path.join(realInput, 'config'));
      const configDir = nestedConfig ?? realInput;
      const geminiRoot = nestedConfig ? realInput : path.dirname(realInput);

      meta.configured = true;
      meta.configLabel = path.basename(configDir) === 'config'
        ? `${path.basename(geminiRoot)}/config`
        : path.basename(configDir);

      // Scan top-level harness guides & LESSONS.md in configDir
      roots.push({
        dir: configDir,
        label: 'Antigravity Config',
        isGlobal: true,
        defaultGroup: 'memory',
        maxDepth: 0,
      });

      // Scan global skills (depth 5 catches nested skills like skills/unslop/skills/unslop/SKILL.md)
      const skillsDir = safeRealDir(path.join(configDir, 'skills'));
      if (skillsDir) {
        roots.push({
          dir: skillsDir,
          label: 'Antigravity Skill',
          isGlobal: true,
          defaultGroup: 'skill',
          maxDepth: 5,
        });
      }

      // Scan installed plugins (rules/AGENTS.md, plugin.json, skills/*/SKILL.md)
      const pluginsDir = safeRealDir(path.join(configDir, 'plugins'));
      if (pluginsDir) {
        let pluginEntries: fs.Dirent[] = [];
        try {
          pluginEntries = fs.readdirSync(pluginsDir, { withFileTypes: true });
        } catch {
          pluginEntries = [];
        }
        for (const pe of pluginEntries) {
          if (!pe.isDirectory()) continue;
          const pReal = safeRealDir(path.join(pluginsDir, pe.name));
          if (!pReal || !isWithinRoot(pReal, pluginsDir)) continue;
          roots.push({
            dir: pReal,
            label: `Plugin (${pe.name})`,
            isGlobal: true,
            defaultGroup: 'plugin_skill',
            pluginName: pe.name,
            maxDepth: 5,
          });
        }
      }

      // Read ONLY MCP server names (never commands, args, URLs, or env tokens)
      const mcpPath = path.join(configDir, 'mcp_config.json');
      if (fs.existsSync(mcpPath)) {
        try {
          const mcpReal = fs.realpathSync(mcpPath);
          if (isWithinRoot(mcpReal, configDir)) {
            const stat = fs.statSync(mcpReal);
            if (stat.size > 0 && stat.size <= 128 * 1024) {
              const parsed = JSON.parse(fs.readFileSync(mcpReal, 'utf8')) as {
                mcpServers?: Record<string, unknown>;
              };
              if (parsed.mcpServers && typeof parsed.mcpServers === 'object') {
                meta.mcpServerNames = Object.keys(parsed.mcpServers)
                  .filter((k) => /^[a-zA-Z0-9._-]{1,64}$/.test(k))
                  .slice(0, 32);
              }
            }
          }
        } catch {
          // Ignore malformed mcp_config.json
        }
      }

      // Presence-only check for hooks.json (never executes or reads script content)
      const hooksPath = path.join(configDir, 'hooks.json');
      meta.hasHooksJson = fs.existsSync(hooksPath);

      // Optional auto-resolved sibling builtin skills if present
      if (!rawBuiltin) {
        const autoBuiltin = safeRealDir(path.join(geminiRoot, 'antigravity', 'builtin', 'skills'));
        if (autoBuiltin) {
          roots.push({
            dir: autoBuiltin,
            label: 'Antigravity Built-in',
            isGlobal: true,
            defaultGroup: 'builtin',
            maxDepth: 3,
          });
        }
      }
    }
  }

  if (rawBuiltin) {
    const builtinReal = safeRealDir(path.resolve(rawBuiltin));
    if (builtinReal) {
      roots.push({
        dir: builtinReal,
        label: 'Antigravity Built-in',
        isGlobal: true,
        defaultGroup: 'builtin',
        maxDepth: 3,
      });
    }
  }

  return { roots, meta };
}

function getAllowedRoots(): { roots: ScanRoot[]; meta: AntigravityMeta } {
  const roots: ScanRoot[] = [];
  const cwd = process.cwd();

  const workspaceEntries: Array<{ rel: string; label: string; strict?: boolean }> = [
    { rel: '.', label: 'Workspace', strict: true },
    { rel: '.agents', label: 'Workspace .agents' },
    { rel: '.claude/skills', label: 'Workspace .claude/skills' },
    { rel: '.codex', label: 'Workspace .codex' },
  ];

  for (const entry of workspaceEntries) {
    const real = safeRealDir(path.resolve(cwd, entry.rel));
    if (real) {
      roots.push({
        dir: real,
        label: entry.label,
        isGlobal: false,
        defaultGroup: 'skill',
        maxDepth: entry.strict ? 1 : 4,
        strictWorkspace: entry.strict,
      });
    }
  }

  const ag = resolveAntigravityRoots();
  roots.push(...ag.roots);

  if (String(process.env.ENABLE_LOCAL_SKILL_DISCOVERY || '').toLowerCase() === 'true') {
    const configured = String(process.env.LOCAL_SKILLS_DIRS || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    for (const rawDir of configured) {
      const real = safeRealDir(path.resolve(rawDir));
      if (!real) continue;
      roots.push({
        dir: real,
        label: `Local Dir (${path.basename(real)})`,
        isGlobal: true,
        defaultGroup: 'skill',
        maxDepth: 5,
      });
    }
  }

  const seen = new Set<string>();
  const deduped = roots.filter((r) => {
    if (seen.has(r.dir)) return false;
    seen.add(r.dir);
    return true;
  });

  return { roots: deduped, meta: ag.meta };
}

function classifyFile(
  fileName: string,
  relPath: string,
): { kind: 'agents_md' | 'skill' | 'plugin'; groupOverride?: SkillGroup } | null {
  const lower = fileName.toLowerCase();
  if (lower === 'agents.md' || lower === 'claude.md') {
    return { kind: 'agents_md', groupOverride: 'rule' };
  }
  if (lower === 'workers.md' && relPath.toLowerCase().includes('rules')) {
    return { kind: 'agents_md', groupOverride: 'rule' };
  }
  if (
    lower === 'lessons.md' ||
    lower === 'effective_multi_agent_guide.md' ||
    lower === 'quickstart_guide.md' ||
    lower === 'power.md'
  ) {
    return { kind: 'agents_md', groupOverride: 'memory' };
  }
  if (lower === 'skill.md') return { kind: 'skill' };
  if (lower === 'plugin.json') return { kind: 'plugin', groupOverride: 'rule' };
  return null;
}

function inferNodeType(name: string, description: string, group: SkillGroup): SuggestedNodeType {
  const hay = `${name} ${description}`;
  if (group === 'rule' || group === 'memory') return 'agent';
  if (CRITIC_NAME_RE.test(hay)) return 'critic';
  if (OUTPUT_NAME_RE.test(name)) return 'output';
  return 'agent';
}

function extractDescription(
  kind: 'agents_md' | 'skill' | 'plugin',
  content: string,
  fallback: string,
): string {
  if (kind === 'plugin') {
    try {
      const parsed = JSON.parse(content) as { description?: unknown };
      if (typeof parsed.description === 'string' && parsed.description.trim()) {
        return redactSecrets(parsed.description.trim()).slice(0, 180);
      }
    } catch {
      return fallback;
    }
  }

  const lines = content.split(/\r?\n/);
  let inFrontmatter = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (i === 0 && trimmed === '---') {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === '---') {
        inFrontmatter = false;
        continue;
      }
      if (trimmed.toLowerCase().startsWith('description:')) {
        const val = trimmed.slice('description:'.length).trim().replace(/^["']|["']$/g, '');
        if (val && val !== '|' && val !== '>') {
          return redactSecrets(val).slice(0, 180);
        }
      }
      continue;
    }
    if (!trimmed || trimmed.startsWith('#')) continue;
    return redactSecrets(trimmed).slice(0, 180);
  }
  return fallback;
}

function extractDisplayName(
  kind: 'agents_md' | 'skill' | 'plugin',
  filePath: string,
  content: string,
): string {
  const base = path.basename(filePath);
  const parent = path.basename(path.dirname(filePath));

  if (kind === 'plugin') {
    try {
      const parsed = JSON.parse(content) as { name?: unknown };
      if (typeof parsed.name === 'string' && parsed.name.trim()) {
        return parsed.name.trim().slice(0, 64);
      }
    } catch {
      // Fallback below
    }
  }

  if (kind === 'skill') {
    const fmName = content.match(/^name:\s*["']?([^\r\n"']+)["']?$/m);
    if (fmName && fmName[1]) return fmName[1].trim().slice(0, 64);
    return parent || base;
  }

  return `${parent ? `${parent} / ` : ''}${base}`.slice(0, 64);
}

function walkDirectory(
  root: ScanRoot,
  currentDir: string,
  depth: number,
  collector: IndexedSkill[],
  seenRealPaths: Set<string>,
): void {
  if (depth > root.maxDepth || collector.length >= MAX_TOTAL_FILES) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (collector.length >= MAX_TOTAL_FILES) return;
    if (entry.name.startsWith('.env')) continue;

    const fullPath = path.join(currentDir, entry.name);
    let realPath: string;
    try {
      realPath = fs.realpathSync(fullPath);
    } catch {
      continue;
    }

    if (!isWithinRoot(realPath, root.dir)) continue;

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (
        depth === 0 &&
        root.strictWorkspace &&
        !['.agents', '.claude', '.codex'].includes(entry.name)
      ) {
        continue;
      }
      walkDirectory(root, realPath, depth + 1, collector, seenRealPaths);
      continue;
    }

    if (!entry.isFile() || seenRealPaths.has(realPath)) continue;

    const relPath = path.relative(root.dir, realPath);
    const classified = classifyFile(entry.name, relPath);
    if (!classified) continue;

    let stat: fs.Stats;
    try {
      stat = fs.statSync(realPath);
    } catch {
      continue;
    }
    if (stat.size <= 0 || stat.size > MAX_FILE_BYTES) continue;

    let rawContent: string;
    try {
      rawContent = fs.readFileSync(realPath, 'utf8');
    } catch {
      continue;
    }
    if (rawContent.includes('\u0000')) continue;

    seenRealPaths.add(realPath);
    const sanitized = redactSecrets(rawContent);
    const id = `skill_${crypto.createHash('sha256').update(realPath).digest('hex').slice(0, 16)}`;
    const name = extractDisplayName(classified.kind, realPath, sanitized);
    const description = extractDescription(
      classified.kind,
      sanitized,
      classified.kind === 'agents_md'
        ? 'Antigravity rule or memory document'
        : 'Reusable read-only agent skill',
    );
    const group: SkillGroup =
      classified.groupOverride || root.defaultGroup || 'skill';
    const nested =
      root.defaultGroup === 'skill' &&
      classified.kind === 'skill' &&
      relPath.split(path.sep).length >= 3;

    collector.push({
      id,
      name,
      kind: classified.kind,
      group,
      pluginName: root.pluginName,
      nested: nested || undefined,
      suggestedNodeType: inferNodeType(name, description, group),
      requiresApprovalHint: APPROVAL_NAME_RE.test(name) || undefined,
      sourceLabel: root.label,
      description,
      contentPreview: sanitized.slice(0, 1400),
      byteSize: stat.size,
      realPath,
      allowedRoot: root.dir,
    });
  }
}

export function discoverLocalSkills(force = false): {
  items: LocalSkillItem[];
  discoveryEnabled: boolean;
  rootsScanned: string[];
  antigravity: AntigravityMeta;
} {
  const now = Date.now();
  const { roots, meta } = getAllowedRoots();
  if (force || now - lastScanAt > 5000 || skillIndex.size === 0) {
    const collected: IndexedSkill[] = [];
    const seenRealPaths = new Set<string>();
    for (const root of roots) {
      walkDirectory(root, root.dir, 0, collected, seenRealPaths);
    }
    const nextMap = new Map<string, IndexedSkill>();
    for (const item of collected) {
      nextMap.set(item.id, item);
    }
    skillIndex = nextMap;
    meta.builtinSkillsFound = collected.filter((c) => c.group === 'builtin').length;
    cachedMeta = meta;
    lastScanAt = now;
  }

  return {
    items: Array.from(skillIndex.values()).map(({ realPath: _r, allowedRoot: _a, ...pub }) => pub),
    discoveryEnabled: String(process.env.ENABLE_LOCAL_SKILL_DISCOVERY || '').toLowerCase() === 'true',
    rootsScanned: roots.map((r) => r.label),
    antigravity: cachedMeta,
  };
}

export function getValidSkillIds(ids: string[]): string[] {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  discoverLocalSkills(false);
  return ids.filter((id) => typeof id === 'string' && skillIndex.has(id)).slice(0, 8);
}

export function resolveSkillContext(ids: string[]): string {
  if (!Array.isArray(ids) || ids.length === 0) return '';
  discoverLocalSkills(false);
  const blocks: string[] = [];

  for (const id of ids.slice(0, 8)) {
    if (typeof id !== 'string') continue;
    const entry = skillIndex.get(id);
    if (!entry) continue;

    try {
      const real = fs.realpathSync(entry.realPath);
      if (!isWithinRoot(real, entry.allowedRoot)) continue;
      const stat = fs.statSync(real);
      if (stat.size <= 0 || stat.size > MAX_FILE_BYTES) continue;
      const content = redactSecrets(fs.readFileSync(real, 'utf8')).slice(0, 12000);
      blocks.push(
        `--- Attached Context (${entry.sourceLabel}: ${entry.name}) [READ-ONLY TEXT] ---\n${content}\n--- End Attached Context ---`,
      );
    } catch {
      continue;
    }
  }

  return blocks.join('\n\n');
}
