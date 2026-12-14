import { execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import path from 'node:path';

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

function isExecutable(file: string): boolean {
  if (!isFile(file)) return false;
  if (process.platform === 'win32') return true;
  try {
    accessSync(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// Every executable named `command` on PATH, in PATH order, as `which -a` lists them. On Windows each PATHEXT
// extension is tried, as cmd.exe does. Unlike cmd.exe the current directory is not searched.
export function findOnPath(command: string, options: { all?: boolean } = {}): string[] {
  const windows = process.platform === 'win32';
  const extensions = windows ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean) : [''];
  const names =
    windows && extensions.some((extension) => command.toLowerCase().endsWith(extension.toLowerCase()))
      ? [command, ...extensions.map((extension) => command + extension)]
      : extensions.map((extension) => command + extension);
  const found: string[] = [];
  for (const directory of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) {
      const candidate = path.join(directory, name);
      if (found.includes(candidate) || !isExecutable(candidate)) continue;
      found.push(candidate);
      if (!options.all) return found;
    }
  }
  return found;
}

// Git Bash and MSYS write C:\tools as /c/tools.
export function toWindowsPath(file: string): string {
  const [first, ...rest] = file.split(/[\\/]/);
  const segments = [first, ...rest.filter(Boolean)];
  if (segments[0] === '' && segments.length > 1 && /^[A-Za-z]$/.test(segments[1])) {
    segments.splice(0, 2, `${segments[1].toUpperCase()}:`);
  }
  if (segments.length === 1 && /^[A-Za-z]:$/.test(segments[0])) return `${segments[0]}\\`;
  return segments.join('\\');
}

// PowerShell's tokenizer ends a string at any of these quotes, so each is doubled.
function powerShellString(value: string): string {
  return `'${value.replace(/['\u2018\u2019\u201a\u201b]/g, (quote) => quote + quote)}'`;
}

// Starts the first of `apps` that Windows can find (PATH or App Paths), with `file` as its argument.
export function startFirstWindowsApp(apps: readonly string[], file: string): Promise<void> {
  // Windows PowerShell joins -ArgumentList items with spaces, so a path that has one is quoted here.
  const script = [
    "$ProgressPreference = 'SilentlyContinue'",
    `foreach ($app in @(${apps.map(powerShellString).join(', ')})) {`,
    `  try { Start-Process -FilePath $app -ArgumentList ${powerShellString(`"${file}"`)} -ErrorAction Stop; exit 0 } catch {}`,
    '}',
    'exit 1',
  ].join('\n');
  const systemRoot = process.env.SYSTEMROOT || process.env.windir || String.raw`C:\Windows`;
  const powerShell = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand'];
  return new Promise((resolve, reject) => {
    execFile(
      powerShell,
      [...args, Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true },
      (error) => (error ? reject(error) : resolve()),
    );
  });
}
