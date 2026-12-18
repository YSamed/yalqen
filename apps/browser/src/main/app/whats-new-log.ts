import fs from 'node:fs';
import path from 'node:path';
import { writeFileAtomic } from '../storage/json-file.js';

// Kept apart from settings.json: saving that writes every default into it, so a later change of a default would not reach the user.
export class WhatsNewLog {
  private readonly file: string;

  constructor(directory: string) {
    this.file = path.join(directory, 'whats-new.json');
  }

  seen(): string | null {
    try {
      const { version } = JSON.parse(fs.readFileSync(this.file, 'utf8')) as { version?: unknown };
      return typeof version === 'string' ? version : null;
    } catch {
      return null;
    }
  }

  markSeen(version: string): void {
    if (!writeFileAtomic(this.file, JSON.stringify({ version }))) console.warn('[whats-new] could not save');
  }
}
