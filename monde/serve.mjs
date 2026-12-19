// serve.mjs — petit serveur statique du village DUO (Claude Code). Usage : node monde/serve.mjs [port]
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..'), PORT = +process.argv[2] || 4173;
const T = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.mjs':'text/javascript', '.json':'application/json', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.svg':'image/svg+xml', '.mp4':'video/mp4', '.webm':'video/webm', '.wav':'audio/wav', '.mp3':'audio/mpeg', '.css':'text/css', '.md':'text/markdown; charset=utf-8' };
createServer(async (req, res) => {
  try {
    let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^([/\\])+/, '');
    let f = join(ROOT, p); if (!f.startsWith(ROOT)) throw 0;
    if ((await stat(f)).isDirectory()) f = join(f, 'index.html');
    const data = await readFile(f), size = data.length, range = req.headers.range;
    const h = { 'Content-Type': T[extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store', 'Accept-Ranges': 'bytes' };
    if (range) { const [a, b] = range.replace('bytes=', '').split('-'); const s = +a, e = b ? +b : size - 1;
      res.writeHead(206, { ...h, 'Content-Range': `bytes ${s}-${e}/${size}`, 'Content-Length': e - s + 1 }); return res.end(data.subarray(s, e + 1)); }
    res.writeHead(200, { ...h, 'Content-Length': size }); res.end(data);
  } catch { res.writeHead(404); res.end('404'); }
}).listen(PORT, () => console.log(`DUO → http://localhost:${PORT}`));
