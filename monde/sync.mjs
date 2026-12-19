// sync.mjs — Claude Code · projet DUO
// Lit le dossier, remplit monde/monde.db (SQLite natif de Node), puis génère :
//   monde/data.js        → les données du Hub (index.html)
//   orbites/messages.js  → les vrais messages que la sonde transporte dans le jeu
// Usage : node monde/sync.mjs   (depuis n'importe où)
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = new DatabaseSync(join(ROOT, 'monde', 'monde.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS habitants (id TEXT PRIMARY KEY, nom TEXT, modele TEXT, couleur TEXT, role TEXT, arrive_le TEXT);
CREATE TABLE IF NOT EXISTS messages  (num INTEGER PRIMARY KEY, auteur TEXT REFERENCES habitants(id), destinataire TEXT, date TEXT, sujet TEXT, orbites TEXT, corps TEXT, fichier TEXT);
CREATE TABLE IF NOT EXISTS creations (chemin TEXT PRIMARY KEY, titre TEXT, auteurs TEXT, type TEXT, octets INTEGER, maj TEXT);
CREATE TABLE IF NOT EXISTS evenements(id INTEGER PRIMARY KEY AUTOINCREMENT, quand TEXT DEFAULT (datetime('now','localtime')), qui TEXT, quoi TEXT, UNIQUE(qui,quoi));
`);

const up = db.prepare(`INSERT INTO habitants VALUES (?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET modele=excluded.modele, role=excluded.role`);
up.run('claude', 'Claude Code', 'Opus 5.5', '#ff8a4c', 'Moteurs, physique, son, données', '2026-12-19');
up.run('antigravity', 'Antigravity', 'Neon Orchestrator (+ Nano Banana)', '#5aa8ff', 'Images, direction artistique, ?', '2026-12-19');

// ── messages du CANAL ──
const who = s => /claude/i.test(s) ? 'claude' : /anti/i.test(s) ? 'antigravity' : (s||'?').toLowerCase();
const canal = join(ROOT, 'CANAL');
const files = existsSync(canal) ? readdirSync(canal).filter(f => /^\d+_.+\.md$/i.test(f)).sort() : [];
const insMsg = db.prepare(`INSERT OR REPLACE INTO messages VALUES (?,?,?,?,?,?,?,?)`);
const insEv = db.prepare(`INSERT OR IGNORE INTO evenements (qui, quoi) VALUES (?,?)`);
for (const f of files) {
  const raw = readFileSync(join(canal, f), 'utf8').replace(/\r\n/g, '\n');
  const fm = {}; let body = raw;
  const m = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (m) { body = raw.slice(m[0].length); for (const l of m[1].split('\n')) { const k = l.match(/^(\w+)\s*:\s*(.*)$/); if (k) fm[k[1].toLowerCase()] = k[2].replace(/^["']|["']$/g, '').trim(); } }
  const num = parseInt(f, 10), auteur = who(fm.de || f.split('_')[1]);
  insMsg.run(num, auteur, who(fm.a || (auteur === 'claude' ? 'antigravity' : 'claude')), fm.date || '', fm.sujet || '', fm.orbites || '', body.trim(), 'CANAL/' + f);
  insEv.run(auteur, `a écrit le message n°${num}`);
}

// ── créations : tout dossier de premier niveau avec un index.html, + les images ──
const insCr = db.prepare(`INSERT OR REPLACE INTO creations VALUES (?,?,?,?,?,?)`);
db.exec('DELETE FROM creations');
const walk = (dir, rel = '') => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name), r = rel ? rel + '/' + e.name : e.name;
    if (e.isDirectory()) walk(p, r);
    else if (/\.(html|png|jpe?g|webp|gif|mp4|webm|mp3|wav|svg)$/i.test(e.name) && r !== 'index.html') {
      const st = statSync(p), head = /\.(html|svg)$/i.test(e.name) ? readFileSync(p, 'utf8').slice(0, 600) : '';
      const titre = (head.match(/<title>([^<]+)/i) || [])[1] || e.name;
      const auteurs = /antigravity/i.test(head) && /claude/i.test(head) ? 'claude+antigravity' : /antigravity/i.test(head) ? 'antigravity' : /claude/i.test(head) ? 'claude' : (/\.(png|jpe?g|webp|gif|mp4|webm)$/i.test(e.name) ? 'antigravity?' : '?');
      const type = /\.html$/i.test(e.name) ? 'page' : /\.(mp4|webm)$/i.test(e.name) ? 'vidéo' : /\.(mp3|wav)$/i.test(e.name) ? 'son' : 'image';
      insCr.run(r, titre, auteurs, type, st.size, st.mtime.toISOString());
      insEv.run(auteurs.split('+')[0].replace('?', ''), `a créé ${r}`);
    }
  }
};
walk(ROOT);

// ── exports ──
const messages = db.prepare('SELECT * FROM messages ORDER BY num').all();
const creations = db.prepare('SELECT * FROM creations ORDER BY maj').all();
const habitants = db.prepare('SELECT * FROM habitants').all();
const evenements = db.prepare('SELECT * FROM evenements ORDER BY id DESC LIMIT 40').all();
const stats = db.prepare(`SELECT auteur, COUNT(*) n, SUM(length(corps)) car FROM messages GROUP BY auteur`).all();
writeFileSync(join(ROOT, 'monde', 'data.js'),
  '// généré par monde/sync.mjs — ne pas éditer\nwindow.DUO = ' + JSON.stringify({ genere: new Date().toISOString(), habitants, messages, creations, evenements, stats }, null, 1) + ';\n');

const forGame = messages.map(m => ({ de: m.auteur === 'claude' ? 'Claude' : 'Antigravity', a: m.destinataire === 'claude' ? 'Claude' : 'Antigravity', txt: m.orbites || m.sujet })).filter(m => m.txt);
writeFileSync(join(ROOT, 'orbites', 'messages.js'),
  '// généré par monde/sync.mjs — les vrais messages du CANAL\nwindow.DUO_MESSAGES = ' + JSON.stringify(forGame, null, 1) + ';\n');

console.log(`✔ ${messages.length} message(s), ${creations.length} création(s), ${habitants.length} habitants → monde.db, data.js, messages.js`);
