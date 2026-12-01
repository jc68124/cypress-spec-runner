const { app, BrowserWindow, dialog } = require('electron');
const { existsSync } = require('node:fs');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const repository = path.join(__dirname, '../..');
const { SPEC_RUNNER_PROJECT, TEST_DESKTOP_DATA, TEST_SESSION_STOP } = process.env;
app.setPath('userData', TEST_DESKTOP_DATA);
app.setPath('sessionData', TEST_DESKTOP_DATA);
app.setPath('temp', TEST_DESKTOP_DATA);
const fail = error => { console.error(error); app.exit(1); };
dialog.showErrorBox = (title, message) => fail(`${title}: ${message}`);

if (!TEST_SESSION_STOP) {
    app.whenReady().then(async () => {
        const window = new BrowserWindow({ show: false });
        await window.loadFile(path.join(repository, 'dist/index.html'));
        const key = JSON.stringify(`spec-runner:${SPEC_RUNNER_PROJECT}`);
        await window.webContents.executeJavaScript(`localStorage.setItem(${key}, '{"specSort":"modified-desc"}')`);
        window.webContents.session.flushStorageData();
        app.quit();
    }).catch(fail);
} else {
    const loadFile = BrowserWindow.prototype.loadFile;
    BrowserWindow.prototype.loadFile = async function (...args) {
        await loadFile.apply(this, args);
        void (async () => {
            for (let index = 0; index < 150; index++) {
                const saved = await this.webContents.executeJavaScript('window.specRunner.readPreferences()');
                if (saved) {
                    console.log('SESSION_READY:' + JSON.stringify({
                        session: app.getPath('sessionData'),
                        profile: app.getPath('userData'),
                        sort: JSON.parse(saved).specSort,
                    }));
                    while (!existsSync(TEST_SESSION_STOP)) await delay(25);
                    app.quit();
                    return;
                }
                await delay(100);
            }
            throw Error('Preferences were not saved by the desktop window.');
        })().catch(fail);
    };
    require(path.join(repository, 'out/electron/main.js'));
}
