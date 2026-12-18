/** What's new: the CHANGELOG shipped in the build, cut into versions (dev skill: footer, clickable version). */

export interface Release {
  version: string;
  date: string | null;
  lines: string[];
}

const HEAD = /^## \[([^\]]+)\](?: - (\d{4}-\d{2}-\d{2}))?\s*$/;

/** The latest `limit` released versions, newest first; « Unreleased » is left out. */
export function releases(text: string, limit = 5): Release[] {
  const out: Release[] = [];
  let current: Release | null = null;
  for (const line of text.split('\n')) {
    const m = HEAD.exec(line);
    if (m) {
      current = { version: m[1], date: m[2] ?? null, lines: [] };
      if (m[1].toLowerCase() !== 'unreleased') out.push(current);
    } else if (current && line.trim()) current.lines.push(line);
  }
  return out.slice(0, limit);
}
