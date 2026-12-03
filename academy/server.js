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

function createAcademyServer() {
    return http.createServer((req, res) => {
        let reqPath;
        try {
            reqPath = decodeURIComponent((req.url || '/').split('?')[0]);
        } catch {
            res.writeHead(400).end('Bad Request');
            return;
        }
        const rel = reqPath === '/' ? 'index.html' : reqPath.replace(/^\/+/, '');
        const resolved = path.resolve(ACADEMY_ROOT, rel);
        if (resolved !== ACADEMY_ROOT && !resolved.startsWith(ACADEMY_ROOT + path.sep)) {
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

if (require.main === module) {
    const portArg = process.argv.indexOf('--port');
    const port = portArg !== -1 ? Number(process.argv[portArg + 1]) : Number(process.env.PORT || 4180);
    const server = createAcademyServer();
    server.listen(port, 'localhost', () => {
        console.log(`Senior Developer Academy running at http://localhost:${port}/`);
    });
}

module.exports = { createAcademyServer };
