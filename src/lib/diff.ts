export interface DiffLine {
  kind: 'same' | 'add' | 'remove';
  text: string;
  oldNum: number | null;
  newNum: number | null;
}

/**
 * Pure line-level diff helper for human review before writing any approved file patch.
 * Caps LCS matrix memory safely for large files while falling back cleanly to line comparison.
 */
export function computeLineDiff(before: string, after: string): {
  lines: DiffLine[];
  added: number;
  removed: number;
} {
  const a = before ? before.split(/\r?\n/) : [];
  const b = after ? after.split(/\r?\n/) : [];

  if (a.length * b.length > 220_000) {
    // Fallback for very large files: compact changed-range display
    const maxLen = Math.max(a.length, b.length);
    const lines: DiffLine[] = [];
    let added = 0;
    let removed = 0;
    for (let i = 0; i < maxLen; i += 1) {
      if (i < a.length && i < b.length && a[i] === b[i]) {
        lines.push({ kind: 'same', text: a[i], oldNum: i + 1, newNum: i + 1 });
      } else {
        if (i < a.length) {
          lines.push({ kind: 'remove', text: a[i], oldNum: i + 1, newNum: null });
          removed += 1;
        }
        if (i < b.length) {
          lines.push({ kind: 'add', text: b[i], oldNum: null, newNum: i + 1 });
          added += 1;
        }
      }
    }
    return { lines, added, removed };
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'same', text: a[i], oldNum: i + 1, newNum: j + 1 });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ kind: 'remove', text: a[i], oldNum: i + 1, newNum: null });
      removed += 1;
      i += 1;
    } else {
      lines.push({ kind: 'add', text: b[j], oldNum: null, newNum: j + 1 });
      added += 1;
      j += 1;
    }
  }
  while (i < m) {
    lines.push({ kind: 'remove', text: a[i], oldNum: i + 1, newNum: null });
    removed += 1;
    i += 1;
  }
  while (j < n) {
    lines.push({ kind: 'add', text: b[j], oldNum: null, newNum: j + 1 });
    added += 1;
    j += 1;
  }

  return { lines, added, removed };
}
