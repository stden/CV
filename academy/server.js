const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const ACADEMY_ROOT = fs.realpathSync(__dirname);
const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.md': 'text/markdown; charset=utf-8',
};

function createAcademyServer({ rootDir = ACADEMY_ROOT } = {}) {
    const resolvedRoot = fs.realpathSync(rootDir);
    return http.createServer((req, res) => {
        let reqPath;
        try {
            reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        } catch {
            res.writeHead(400).end('Bad Request');
            return;
        }
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
        const resolved = path.resolve(resolvedRoot, rel);
        if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) {
            res.writeHead(403).end('Forbidden');
            return;
        }
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
            res.writeHead(404).end('Not Found');
            return;
        }
        const ext = path.extname(resolved).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(resolved).pipe(res);
    });
}

function startAcademyCli({
    argv = process.argv,
    env = process.env,
    logger = console,
    createServer = createAcademyServer,
} = {}) {
    const portArg = argv.indexOf('--port');
    const port = portArg !== -1 ? Number(argv[portArg + 1]) : Number(env.PORT || 4180);
    const server = createServer();
    server.listen(port, 'localhost', () => {
        logger.log(`Senior Developer Academy running at http://localhost:${server.address().port}/`);
    });
    return server;
}

if (require.main === module) {
    startAcademyCli();
}

module.exports = { createAcademyServer, startAcademyCli };
