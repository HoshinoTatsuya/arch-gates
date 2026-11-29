/** The major from a version pin: `24`, `v24.1`, `24.x`, `24.*`; anything else is null (not determined). */
export function nodeMajorOf(raw: unknown): number | null {
  const text = typeof raw === 'number' ? String(raw) : typeof raw === 'string' ? raw.trim() : '';
  const match = /^v?(\d+)(?:\.(?:\d+|x|\*)){0,2}$/.exec(text);
  return match ? Number(match[1]) : null;
}
