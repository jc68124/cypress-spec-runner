import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { readJsonFile, writeJsonFile } from './local-state';

export function createDesktopSession(temporaryDirectory: string, previousSession: string): string {
    const directory = mkdtempSync(path.join(temporaryDirectory, 'cypress-spec-runner-'));
    const legacyStorage = path.join(previousSession, 'Local Storage');
    if (existsSync(legacyStorage)) {
        const copy = path.join(directory, 'Local Storage');
        try {
            // Chromium can read its old preferences from a copy without opening the shared database.
            cpSync(legacyStorage, copy, { recursive: true, filter: file => path.basename(file) !== 'LOCK' });
        } catch {
            // A previous version may still be running and have its storage locked.
            try { rmSync(copy, { recursive: true, force: true }); } catch { /* Migration can be retried on the next launch. */ }
        }
    }
    return directory;
}

export class ProjectPreferences {
    private readonly relativeFilename: string;
    private pending = Promise.resolve();

    constructor(private readonly userData: string, projectRoot: string) {
        const project = createHash('sha256').update(projectRoot).digest('hex');
        this.relativeFilename = path.join('project-preferences', project + '.json');
    }

    async read(): Promise<string | null> {
        const saved = await readJsonFile(path.join(this.userData, this.relativeFilename), null, this.userData);
        return saved && typeof saved === 'object' && !Array.isArray(saved) ? JSON.stringify(saved) : null;
    }

    async write(serialized: string): Promise<void> {
        if (typeof serialized !== 'string' || Buffer.byteLength(serialized) > 5 * 1024 * 1024) throw Error('Invalid project preferences.');
        const value: unknown = JSON.parse(serialized);
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid project preferences.');
        const write = this.pending.then(async () => {
            await mkdir(this.userData, { recursive: true });
            const directory = await realpath(this.userData);
            await writeJsonFile(directory, path.join(directory, this.relativeFilename), value);
        });
        this.pending = write.catch(() => {});
        await write;
    }

    flush(): Promise<void> { return this.pending; }
}
