const fs = require('node:fs');
const { chromium } = require('playwright');

function resolveChromeExecutable({
    env = process.env,
    existsSync = fs.existsSync,
    executablePath = () => chromium.executablePath(),
} = {}) {
    if (env.CHROME_PATH && existsSync(env.CHROME_PATH)) {
        return env.CHROME_PATH;
    }
    const defaultPath = executablePath();
    if (defaultPath && existsSync(defaultPath)) {
        return defaultPath;
    }
    for (const candidate of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
        if (existsSync(candidate)) {
            return candidate;
        }
    }
    return undefined;
}

async function launchChromium({ launcher = chromium, env, existsSync, executablePath } = {}) {
    const resolvedPath = resolveChromeExecutable({ env, existsSync, executablePath });
    return launcher.launch({
        ...(resolvedPath ? { executablePath: resolvedPath } : {}),
        args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
}

module.exports = {
    resolveChromeExecutable,
    launchChromium,
};
