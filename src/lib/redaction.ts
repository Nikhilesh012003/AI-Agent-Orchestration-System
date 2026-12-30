export interface SecretFinding {
  kind: string;
  start: number;
  end: number;
  preview: string;
}

const CLIENT_SECRET_PATTERNS: Array<{ kind: string; regex: RegExp }> = [
  {
    kind: 'Private Key Block',
    regex:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/g,
  },
  { kind: 'API Token', regex: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g },
  { kind: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { kind: 'GitHub Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b/g },
  { kind: 'AWS Access Key', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { kind: 'Bearer Token', regex: /Bearer\s+[A-Za-z0-9\-._~+/]{24,}=*/gi },
  {
    kind: 'Credential Assignment',
    regex: /\b(?:API_KEY|SECRET_KEY|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD|DB_PASSWORD)\s*[:=]\s*["']?[A-Za-z0-9_\-./+=]{12,}["']?/gi,
  },
];

export function scanForSecrets(text: string): SecretFinding[] {
  if (!text) return [];
  const findings: SecretFinding[] = [];
  for (const { kind, regex } of CLIENT_SECRET_PATTERNS) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const value = match[0];
      findings.push({
        kind,
        start: match.index,
        end: match.index + value.length,
        preview: value.length <= 10 ? '[redacted]' : `${value.slice(0, 4)}…${value.slice(-3)}`,
      });
    }
  }
  return findings;
}

export function redactSecretsInText(text: string): string {
  if (!text) return '';
  let result = text;
  for (const { kind, regex } of CLIENT_SECRET_PATTERNS) {
    regex.lastIndex = 0;
    result = result.replace(regex, `[REDACTED:${kind.toUpperCase().replace(/\s+/g, '_')}]`);
  }
  return result;
}
