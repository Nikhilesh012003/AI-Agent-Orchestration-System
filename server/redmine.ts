import { isSafeConfiguredServiceUrl, redactSecrets, sanitizeErrorMessage } from './security.ts';

export interface RedmineStatus {
  configured: boolean;
  hostLabel: string | null;
}

export interface RedmineComment {
  id: number;
  author: string;
  createdOn: string;
  notes: string;
}

export interface RedmineIssueDetail {
  id: number;
  subject: string;
  project: string;
  tracker: string;
  status: string;
  priority: string;
  author: string;
  assignedTo: string;
  description: string;
  comments: RedmineComment[];
  formattedBrief: string;
  fetchedAt: string;
}

function getRedmineConfig(): { baseUrl: URL; apiKey: string } | null {
  const baseUrl = isSafeConfiguredServiceUrl(process.env.REDMINE_BASE_URL);
  const apiKey = process.env.REDMINE_API_KEY?.trim() || '';
  if (!baseUrl || !apiKey) return null;
  return { baseUrl, apiKey };
}

export function getRedmineStatus(): RedmineStatus {
  const cfg = getRedmineConfig();
  if (!cfg) return { configured: false, hostLabel: null };
  return {
    configured: true,
    hostLabel: cfg.baseUrl.host,
  };
}

export async function testRedmineConnection(): Promise<{
  ok: true;
  hostLabel: string;
  userLabel: string;
}> {
  const cfg = getRedmineConfig();
  if (!cfg) {
    throw new Error('Redmine is not configured. Set REDMINE_BASE_URL and REDMINE_API_KEY in .env.');
  }
  const endpoint = new URL(
    'users/current.json',
    cfg.baseUrl.toString().endsWith('/') ? cfg.baseUrl.toString() : `${cfg.baseUrl.toString()}/`,
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: {
        'X-Redmine-API-Key': cfg.apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (res.status === 401 || res.status === 403) {
      throw new Error('Redmine rejected the API key. Check REDMINE_API_KEY in .env.');
    }
    if (!res.ok) {
      throw new Error(`Redmine returned HTTP ${res.status}.`);
    }
    const data = (await res.json()) as {
      user?: { login?: string; firstname?: string; lastname?: string };
    };
    const name = [data.user?.firstname, data.user?.lastname].filter(Boolean).join(' ').trim();
    return {
      ok: true,
      hostLabel: cfg.baseUrl.host,
      userLabel: name || data.user?.login || 'Authenticated User',
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Redmine connection timed out after 10 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export function parseIssueId(raw: string): number | null {
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^\d{1,10}$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isSafeInteger(num) || num <= 0) return null;
  return num;
}

export async function fetchRedmineIssue(rawIssueId: string): Promise<RedmineIssueDetail> {
  const cfg = getRedmineConfig();
  if (!cfg) {
    throw new Error('Redmine is not configured. Set REDMINE_BASE_URL and REDMINE_API_KEY in .env.');
  }
  const issueId = parseIssueId(rawIssueId);
  if (!issueId) {
    throw new Error('Issue ID must be a positive number (e.g. 1234).');
  }

  const endpoint = new URL(
    `issues/${issueId}.json?include=journals`,
    cfg.baseUrl.toString().endsWith('/') ? cfg.baseUrl.toString() : `${cfg.baseUrl.toString()}/`,
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: {
        'X-Redmine-API-Key': cfg.apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error('Redmine rejected the API key or access to this issue is restricted.');
    }
    if (res.status === 404) {
      throw new Error(`Redmine issue #${issueId} was not found.`);
    }
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Redmine returned HTTP ${res.status}: ${sanitizeErrorMessage(body)}`);
    }

    const rawText = await res.text();
    if (rawText.length > 1_000_000) {
      throw new Error('Redmine issue response exceeded the safe 1 MB size limit.');
    }

    const parsed = JSON.parse(rawText) as {
      issue?: {
        id: number;
        subject?: string;
        description?: string;
        project?: { name?: string };
        tracker?: { name?: string };
        status?: { name?: string };
        priority?: { name?: string };
        author?: { name?: string };
        assigned_to?: { name?: string };
        journals?: Array<{
          id?: number;
          notes?: string;
          created_on?: string;
          user?: { name?: string };
        }>;
      };
    };

    const issue = parsed.issue;
    if (!issue) {
      throw new Error('Redmine response did not include an issue object.');
    }

    const comments: RedmineComment[] = (Array.isArray(issue.journals) ? issue.journals : [])
      .filter((j) => typeof j.notes === 'string' && j.notes.trim().length > 0)
      .slice(-12)
      .map((j, idx) => ({
        id: typeof j.id === 'number' ? j.id : idx + 1,
        author: String(j.user?.name || 'User').slice(0, 80),
        createdOn: String(j.created_on || ''),
        notes: String(j.notes || '').slice(0, 2000),
      }));

    const detail: Omit<RedmineIssueDetail, 'formattedBrief'> = {
      id: issue.id,
      subject: String(issue.subject || `Issue #${issue.id}`).slice(0, 240),
      project: String(issue.project?.name || 'Unknown Project').slice(0, 120),
      tracker: String(issue.tracker?.name || 'Ticket').slice(0, 80),
      status: String(issue.status?.name || 'Open').slice(0, 80),
      priority: String(issue.priority?.name || 'Normal').slice(0, 80),
      author: String(issue.author?.name || 'Unknown').slice(0, 80),
      assignedTo: String(issue.assigned_to?.name || 'Unassigned').slice(0, 80),
      description: String(issue.description || '').slice(0, 16_000),
      comments,
      fetchedAt: new Date().toISOString(),
    };

    const commentBlock =
      comments.length > 0
        ? `\n\nRecent Comments:\n${comments
            .map((c) => `- ${c.author} (${c.createdOn.slice(0, 10)}): ${c.notes}`)
            .join('\n')}`
        : '';

    const formattedBrief = [
      `Redmine Ticket #${detail.id}: ${detail.subject}`,
      `Project: ${detail.project} | Tracker: ${detail.tracker} | Status: ${detail.status} | Priority: ${detail.priority}`,
      `Author: ${detail.author} | Assigned To: ${detail.assignedTo}`,
      '',
      'Description:',
      detail.description || '(No description provided)',
      commentBlock,
    ]
      .join('\n')
      .slice(0, 24_000);

    return {
      ...detail,
      formattedBrief,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Redmine request timed out after 15 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface RedmineIssueSummary {
  id: number;
  subject: string;
  project: string;
  tracker: string;
  status: string;
  priority: string;
  assignedTo: string;
  updatedOn: string;
  descriptionPreview: string;
}

export async function listRedmineIssues(params: {
  scope?: 'assigned' | 'all';
  query?: string;
  limit?: number;
}): Promise<{ issues: RedmineIssueSummary[]; totalCount: number }> {
  const cfg = getRedmineConfig();
  if (!cfg) {
    throw new Error('Redmine is not configured. Set REDMINE_BASE_URL and REDMINE_API_KEY in .env.');
  }

  const limit = Math.min(50, Math.max(5, Number(params.limit) || 25));
  const qs = new URLSearchParams({
    limit: String(limit),
    sort: 'updated_on:desc',
    status_id: 'open',
  });
  if (params.scope !== 'all') {
    qs.set('assigned_to_id', 'me');
  }
  const cleanQuery = (params.query || '').trim().slice(0, 80);
  if (cleanQuery) {
    qs.set('subject', `~${cleanQuery}`);
  }

  const endpoint = new URL(
    `issues.json?${qs.toString()}`,
    cfg.baseUrl.toString().endsWith('/') ? cfg.baseUrl.toString() : `${cfg.baseUrl.toString()}/`,
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const res = await fetch(endpoint.toString(), {
      method: 'GET',
      headers: {
        'X-Redmine-API-Key': cfg.apiKey,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error('Redmine rejected the API key. Check REDMINE_API_KEY in .env.');
    }
    if (!res.ok) {
      throw new Error(`Redmine returned HTTP ${res.status}.`);
    }

    const parsed = (await res.json()) as {
      total_count?: number;
      issues?: Array<{
        id: number;
        subject?: string;
        description?: string;
        project?: { name?: string };
        tracker?: { name?: string };
        status?: { name?: string };
        priority?: { name?: string };
        assigned_to?: { name?: string };
        updated_on?: string;
      }>;
    };

    const issues: RedmineIssueSummary[] = (Array.isArray(parsed.issues) ? parsed.issues : [])
      .slice(0, limit)
      .map((item) => ({
        id: item.id,
        subject: String(item.subject || `Issue #${item.id}`).slice(0, 200),
        project: String(item.project?.name || 'Unknown Project').slice(0, 100),
        tracker: String(item.tracker?.name || 'Ticket').slice(0, 64),
        status: String(item.status?.name || 'Open').slice(0, 64),
        priority: String(item.priority?.name || 'Normal').slice(0, 64),
        assignedTo: String(item.assigned_to?.name || 'Unassigned').slice(0, 80),
        updatedOn: String(item.updated_on || ''),
        descriptionPreview: String(item.description || '').replace(/\s+/g, ' ').trim().slice(0, 220),
      }));

    return {
      issues,
      totalCount: typeof parsed.total_count === 'number' ? parsed.total_count : issues.length,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Redmine ticket list request timed out.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function postRedmineComment(params: {
  rawIssueId: string;
  note: string;
  redactOutbound: boolean;
}): Promise<{ ok: true; issueId: number }> {
  const cfg = getRedmineConfig();
  if (!cfg) {
    throw new Error('Redmine is not configured on the server.');
  }
  const issueId = parseIssueId(params.rawIssueId);
  if (!issueId) {
    throw new Error('Issue ID must be a positive number.');
  }
  const trimmed = params.note.trim().slice(0, 8000);
  if (!trimmed) {
    throw new Error('Comment note cannot be empty.');
  }

  const finalNote = params.redactOutbound ? redactSecrets(trimmed) : trimmed;
  const endpoint = new URL(
    `issues/${issueId}.json`,
    cfg.baseUrl.toString().endsWith('/') ? cfg.baseUrl.toString() : `${cfg.baseUrl.toString()}/`,
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);

  try {
    const res = await fetch(endpoint.toString(), {
      method: 'PUT',
      headers: {
        'X-Redmine-API-Key': cfg.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        issue: {
          notes: finalNote,
        },
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Could not post Redmine comment (${res.status}): ${sanitizeErrorMessage(body)}`);
    }

    return { ok: true, issueId };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Redmine update timed out after 15 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
