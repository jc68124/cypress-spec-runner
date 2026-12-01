import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fixture } from './helpers';

test('two desktop launches use separate caches and retain preferences by project', async t => {
    const firstProject = await fixture(t);
    const secondProject = await fixture(t);
    const sharedData = await mkdtemp(path.join(os.tmpdir(), 'spec-runner-desktop-test-'));
    const children: Array<{ process: ReturnType<typeof spawn>; closed: Promise<number | null> }> = [];
    t.after(async () => {
        for (const child of children) {
            if (child.process.exitCode === null) child.process.kill();
            await child.closed.catch(() => {});
        }
        await rm(sharedData, { recursive: true, force: true, maxRetries: 3 });
    });
    function launch(project: string, stopFile?: string) {
        const env: NodeJS.ProcessEnv = { ...process.env, SPEC_RUNNER_PROJECT: project, TEST_DESKTOP_DATA: sharedData };
        delete env.ELECTRON_RUN_AS_NODE;
        if (stopFile) env.TEST_SESSION_STOP = stopFile;
        const processHandle = spawn(require('electron') as string, [
            ...(process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless'] : []),
            path.resolve(__dirname, '../../tests/fixtures/session-main.cjs'),
        ], { cwd: project, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
        const closed = new Promise<number | null>((resolve, reject) => {
            processHandle.once('error', reject);
            processHandle.once('close', resolve);
        });
        children.push({ process: processHandle, closed });
        let output = '';
        processHandle.stderr.on('data', chunk => { output += chunk; });
        const ready = new Promise<{ session: string; profile: string; sort: string } | null>((resolve, reject) => {
            let stdout = '';
            const marker = 'SESSION_READY:';
            processHandle.stdout.on('data', chunk => {
                stdout += chunk;
                output += chunk;
                const line = stdout.split('\n').slice(0, -1).find(line => line.startsWith(marker));
                if (line) resolve(JSON.parse(line.slice(marker.length)));
            });
            void closed.then(code => {
                if (stopFile) reject(Error(`Desktop closed before reporting its session (${code})\n${output}`));
                else resolve(null);
            }, reject);
        });
        return {
            ready,
            async finish() {
                if (stopFile) await writeFile(stopFile, '');
                assert.equal(await closed, 0, output);
                assert.doesNotMatch(output, /Unable to (?:move|create) (?:the )?cache|Gpu Cache Creation failed/i);
            },
        };
    }

    const legacy = launch(firstProject);
    await legacy.ready;
    await legacy.finish();
    const first = launch(firstProject, path.join(sharedData, 'stop-first'));
    const firstSession = await first.ready;
    const second = launch(secondProject, path.join(sharedData, 'stop-second'));
    const secondSession = await second.ready;
    assert.ok(firstSession && secondSession);
    assert.notEqual(firstSession.session, secondSession.session);
    assert.notEqual(firstSession.session, sharedData);
    assert.notEqual(secondSession.session, sharedData);
    assert.equal(firstSession.profile, firstSession.session);
    assert.equal(secondSession.profile, secondSession.session);
    assert.equal(firstSession.sort, 'modified-desc');
    assert.equal(secondSession.sort, 'name-asc');
    await Promise.all([first.finish(), second.finish()]);

    await rm(path.join(sharedData, 'Local Storage'), { recursive: true, force: true, maxRetries: 3 });
    const reopened = launch(firstProject, path.join(sharedData, 'stop-reopened'));
    assert.equal((await reopened.ready)?.sort, 'modified-desc');
    await reopened.finish();
});
