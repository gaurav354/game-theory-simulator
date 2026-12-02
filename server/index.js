import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import { Server } from 'socket.io';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, { cors: { origin: process.env.APP_ORIGIN || true } });
const PORT = Number(process.env.PORT || 3001);
const DB_FILE = process.env.SQLITE_PATH || path.join(__dirname, '..', 'data', 'auction-v2.sqlite');
const JWT_SECRET = process.env.JWT_SECRET || '';
// Optional hardening: comma-separated list of e-mail addresses allowed to act as professor.
const PROFESSOR_EMAILS = (process.env.PROFESSOR_EMAILS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
if (JWT_SECRET.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters.');
app.set('trust proxy', 1);

/* ------------------------------------------------------------------ database */
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new Database(DB_FILE);
db.pragma('journal_mode=WAL');
db.pragma('foreign_keys=ON');
const oldUsers = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='users'").get();
if (oldUsers && !db.prepare('PRAGMA table_info(users)').all().some(c => c.name === 'workspace_id'))
  throw new Error('This SQLite file belongs to the earlier single-workspace prototype. Set SQLITE_PATH to a new file.');
db.exec(`
CREATE TABLE IF NOT EXISTS workspaces(id TEXT PRIMARY KEY, invitation_code TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, full_name TEXT NOT NULL, roll_number TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('professor','student')), created_at TEXT NOT NULL, UNIQUE(workspace_id,roll_number));
CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ready', group_mode TEXT NOT NULL, group_target INTEGER NOT NULL, total_rounds INTEGER NOT NULL, round_seconds INTEGER NOT NULL, delta_percent REAL NOT NULL, auction_type TEXT NOT NULL DEFAULT 'sealed', opening_price REAL, price_step REAL, step_seconds INTEGER, max_price REAL, current_price REAL, price_updated_at TEXT, winner_user_id TEXT, winner_amount REAL, current_round INTEGER NOT NULL DEFAULT 0, registration_open INTEGER NOT NULL DEFAULT 1, deadline TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS groups(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, group_no INTEGER NOT NULL, item_name TEXT NOT NULL, ceiling_price REAL NOT NULL, current_price REAL, price_updated_at TEXT, winner_user_id TEXT, winner_amount REAL);
CREATE TABLE IF NOT EXISTS memberships(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, role TEXT NOT NULL, private_cost REAL, UNIQUE(session_id,user_id));
CREATE TABLE IF NOT EXISTS bids(id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, round_no INTEGER NOT NULL, amount REAL NOT NULL, submitted_at TEXT NOT NULL, UNIQUE(session_id,user_id,round_no));
CREATE TABLE IF NOT EXISTS audit_log(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, session_id TEXT, actor_id TEXT, action TEXT NOT NULL, details TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_sessions_workspace ON sessions(workspace_id,created_at);
CREATE INDEX IF NOT EXISTS idx_users_workspace ON users(workspace_id,role);
CREATE INDEX IF NOT EXISTS idx_bids_session_group_round ON bids(session_id,group_id,round_no);
`);
function addColumns(table, cols) {
  const have = db.prepare(`PRAGMA table_info(${table})`).all().map(c => c.name);
  for (const [name, ddl] of Object.entries(cols)) if (!have.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${ddl}`);
}
addColumns('sessions', { auction_type: "TEXT NOT NULL DEFAULT 'sealed'", opening_price: 'REAL', price_step: 'REAL', step_seconds: 'INTEGER', max_price: 'REAL', current_price: 'REAL', price_updated_at: 'TEXT', winner_user_id: 'TEXT', winner_amount: 'REAL', price_basis: "TEXT NOT NULL DEFAULT 'absolute'" });
addColumns('memberships', { japanese_active: 'INTEGER NOT NULL DEFAULT 1' });
addColumns('groups', { current_price: 'REAL', price_updated_at: 'TEXT', winner_user_id: 'TEXT', winner_amount: 'REAL', price_step: 'REAL', max_price: 'REAL', closed: 'INTEGER NOT NULL DEFAULT 0' });
db.exec(`CREATE TABLE IF NOT EXISTS live_actions(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,action_type TEXT NOT NULL,amount REAL NOT NULL,created_at TEXT NOT NULL); CREATE INDEX IF NOT EXISTS idx_live_actions_session ON live_actions(session_id,group_id,created_at);`);

const stmtCache = new Map();
const q = sql => { let s = stmtCache.get(sql); if (!s) { s = db.prepare(sql); stmtCache.set(sql, s); } return s; };
const now = () => new Date().toISOString();
const id = () => randomUUID();
const fail = (res, status, message) => res.status(status).json({ error: message });
const inr = v => '₹' + Math.round(Number(v)).toLocaleString('en-IN');

/* ------------------------------------------------------------------ scenario data */
const items = [['500 kVA Distribution Transformer', 850000], ['25 MT Structural Steel', 1400000], ['Industrial Air Compressor', 975000], ['CNC Machine Tooling Package', 1850000], ['Electrical Control Panel Package', 725000], ['Industrial Pump Set', 640000], ['Conveyor & Material Handling System', 1250000], ['Boiler Feedwater Pump Package', 1100000], ['Industrial Generator Set', 1650000], ['Plant Instrumentation Package', 920000], ['Warehouse Racking System', 580000], ['HVAC Chiller Package', 2100000]];
const publicUser = u => ({ id: u.id, full_name: u.full_name, roll_number: u.roll_number, email: u.email, role: u.role, workspace_id: u.workspace_id });
const tokenFor = u => jwt.sign({ sub: u.id }, JWT_SECRET, { expiresIn: '12h' });

/* ------------------------------------------------------------------ middleware */
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: process.env.APP_ORIGIN || true }));
app.use(express.json({ limit: '100kb' }));

const hits = new Map();
const rateLimit = (max, windowMs) => (req, res, next) => {
  const key = req.ip + '|' + req.path, t = Date.now();
  const list = (hits.get(key) || []).filter(x => t - x < windowMs);
  if (list.length >= max) return fail(res, 429, 'Too many attempts from this network. Please wait a minute and try again.');
  list.push(t); hits.set(key, list); next();
};
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (!v.some(x => t - x < 60000)) hits.delete(k); }, 60000).unref();

function auth(req, res, next) {
  let payload;
  try {
    const h = req.headers.authorization || '', t = h.startsWith('Bearer ') ? h.slice(7) : '';
    if (!t) return fail(res, 401, 'Sign in required');
    payload = jwt.verify(t, JWT_SECRET);
  } catch { return fail(res, 401, 'Session expired. Please sign in again.'); }
  req.user = q('SELECT id,workspace_id,full_name,roll_number,email,role FROM users WHERE id=?').get(payload.sub);
  if (!req.user) return fail(res, 401, 'Account or workspace no longer exists. Please register again.');
  next();
}
const professor = (req, res, next) => req.user.role === 'professor' ? next() : fail(res, 403, 'Professor access required');
const activeSession = wid => q("SELECT * FROM sessions WHERE workspace_id=? AND status!='archived' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(wid);
function log(wid, sid, uid, action, details = {}) { q('INSERT INTO audit_log VALUES(?,?,?,?,?,?,?)').run(id(), wid, sid, uid, action, JSON.stringify(details), now()); }
const notify = sid => io.to(sid).emit('changed');
const professorAllowed = email => PROFESSOR_EMAILS.length === 0 || PROFESSOR_EMAILS.includes(email);

/* ------------------------------------------------------------------ sealed-bid helpers */
function ranks(sid, gid, round) {
  return q(`SELECT b.user_id,b.amount,b.submitted_at,m.private_cost,u.full_name,u.roll_number,ROW_NUMBER() OVER(ORDER BY b.amount,b.submitted_at) rank_no
    FROM bids b JOIN memberships m ON m.session_id=b.session_id AND m.user_id=b.user_id JOIN users u ON u.id=b.user_id
    WHERE b.session_id=? AND b.group_id=? AND b.round_no=? AND m.role='supplier' AND b.amount<(SELECT ceiling_price FROM groups WHERE id=b.group_id)
    ORDER BY b.amount,b.submitted_at`).all(sid, gid, round);
}
/** What a supplier may bid this round (null prev = first round). A supplier whose previous bid was unranked (fallback to the ceiling) is NOT L1. */
function sealedRule(s, m) {
  const delta = m.ceiling_price * s.delta_percent / 100;
  const prev = s.current_round > 1 ? q('SELECT * FROM bids WHERE session_id=? AND user_id=? AND round_no=?').get(s.id, m.user_id, s.current_round - 1) : null;
  if (!prev) return { prev: null, delta, rank: 1, max: m.ceiling_price, maxInclusive: false };
  const found = ranks(s.id, m.group_id, s.current_round - 1).find(x => x.user_id === m.user_id);
  const rank = found ? found.rank_no : Infinity;
  return { prev, delta, rank, max: rank === 1 ? prev.amount : prev.amount - delta, maxInclusive: true };
}
function completeSession(s) {
  q("UPDATE sessions SET status='completed',deadline=NULL,registration_open=0 WHERE id=?").run(s.id);
  log(s.workspace_id, s.id, null, 'session_completed', { type: s.auction_type });
  notify(s.id);
}
function closeRound(sIn) {
  const s = q('SELECT * FROM sessions WHERE id=?').get(sIn.id);
  if (!s || s.status !== 'active' || s.auction_type !== 'sealed') return;
  const suppliers = q("SELECT m.*,g.ceiling_price FROM memberships m JOIN groups g ON g.id=m.group_id WHERE m.session_id=? AND m.role='supplier'").all(s.id);
  const r = s.current_round;
  db.transaction(() => {
    for (const m of suppliers) {
      if (q('SELECT 1 FROM bids WHERE session_id=? AND user_id=? AND round_no=?').get(s.id, m.user_id, r)) continue;
      const prior = q('SELECT amount FROM bids WHERE session_id=? AND user_id=? AND round_no=?').get(s.id, m.user_id, r - 1);
      q('INSERT OR IGNORE INTO bids VALUES(?,?,?,?,?,?,?)').run(id(), s.id, m.group_id, m.user_id, r, r === 1 ? m.ceiling_price : (prior?.amount ?? m.ceiling_price), now());
    }
    if (r >= s.total_rounds) q("UPDATE sessions SET status='completed',deadline=NULL,registration_open=0 WHERE id=?").run(s.id);
    else q('UPDATE sessions SET current_round=current_round+1,deadline=? WHERE id=?').run(new Date(Date.now() + s.round_seconds * 1000).toISOString(), s.id);
    log(s.workspace_id, s.id, null, 'round_closed', { round: r });
  })();
  notify(s.id);
}

/* ------------------------------------------------------------------ live-format helpers */
const groupsOpen = sid => q('SELECT COUNT(*) n FROM groups WHERE session_id=? AND winner_user_id IS NULL AND closed=0').get(sid).n;
function finishIfAllResolved(s) { if (groupsOpen(s.id) === 0) completeSession(s); }
function completeEnglish(s) {
  db.transaction(() => {
    for (const g of q('SELECT * FROM groups WHERE session_id=?').all(s.id)) {
      const best = q("SELECT user_id,amount FROM live_actions WHERE session_id=? AND group_id=? AND action_type='bid' ORDER BY amount,created_at LIMIT 1").get(s.id, g.id);
      q('UPDATE groups SET winner_user_id=?,winner_amount=?,closed=1 WHERE id=?').run(best?.user_id ?? null, best?.amount ?? null, g.id);
    }
  })();
  completeSession(s);
}
function setWinner(s, g, userId, amount, reason) {
  q('UPDATE groups SET winner_user_id=?,winner_amount=? WHERE id=?').run(userId, amount, g.id);
  log(s.workspace_id, s.id, null, reason, { group: g.group_no, price: amount });
}
function closeGroup(s, g, reason) { q('UPDATE groups SET closed=1 WHERE id=?').run(g.id); log(s.workspace_id, s.id, null, reason, { group: g.group_no }); }
const nextAnchor = (anchorMs, intervalMs) => (Date.now() - anchorMs > 2 * intervalMs ? Date.now() : anchorMs + intervalMs);
const groupStep = (s, g) => g.price_step ?? s.price_step;
const groupMax = (s, g) => g.max_price ?? s.max_price;

function dutchTick(s) {
  const interval = s.step_seconds * 1000;
  for (const g of q('SELECT * FROM groups WHERE session_id=? AND winner_user_id IS NULL AND closed=0').all(s.id)) {
    const anchor = Date.parse(g.price_updated_at || s.created_at);
    if (Date.now() - anchor < interval) continue;
    const max = groupMax(s, g);
    if (g.current_price >= max) closeGroup(s, g, 'dutch_group_closed_without_acceptance');
    else {
      const next = Math.min(max, g.current_price + groupStep(s, g));
      q('UPDATE groups SET current_price=?,price_updated_at=? WHERE id=?').run(next, new Date(nextAnchor(anchor, interval)).toISOString(), g.id);
    }
    notify(s.id);
  }
  finishIfAllResolved(s);
}

function activeSuppliers(sid, gid) { return q("SELECT * FROM memberships WHERE session_id=? AND group_id=? AND role='supplier' AND japanese_active=1").all(sid, gid); }
function stayTime(sid, gid, uid, price) { return q("SELECT created_at t FROM live_actions WHERE session_id=? AND group_id=? AND user_id=? AND action_type='japanese_stay' AND amount=?").get(sid, gid, uid, price)?.t; }
/** Called right after an explicit drop-out: resolve immediately if one (or none) remain. */
function japaneseResolveAfterDrop(s, g) {
  const left = activeSuppliers(s.id, g.id);
  if (left.length === 1) setWinner(s, g, left[0].user_id, g.current_price, 'japanese_winner');
  else if (left.length === 0) closeGroup(s, g, 'japanese_no_winner');
}
function japaneseTick(s) {
  const interval = s.step_seconds * 1000;
  for (const g of q('SELECT * FROM groups WHERE session_id=? AND winner_user_id IS NULL AND closed=0').all(s.id)) {
    const anchor = Date.parse(g.price_updated_at || s.created_at);
    if (Date.now() - anchor < interval) continue;
    const price = g.current_price;
    let active = activeSuppliers(s.id, g.id);
    if (active.length === 0) { closeGroup(s, g, 'japanese_no_winner'); notify(s.id); continue; }
    if (active.length === 1) { setWinner(s, g, active[0].user_id, price, 'japanese_winner'); notify(s.id); continue; }
    // non-response at the end of an interval counts as dropping out
    for (const m of active) if (!stayTime(s.id, g.id, m.user_id, price)) q('UPDATE memberships SET japanese_active=0 WHERE session_id=? AND user_id=?').run(s.id, m.user_id);
    active = activeSuppliers(s.id, g.id);
    if (active.length === 0) { closeGroup(s, g, 'japanese_no_winner'); notify(s.id); continue; }
    if (active.length === 1) { setWinner(s, g, active[0].user_id, price, 'japanese_winner'); notify(s.id); continue; }
    const next = price - groupStep(s, g);
    const survivors = next > 0 ? active.filter(m => m.private_cost <= next) : [];
    if (survivors.length === 0) {
      // Every remaining supplier is priced out at the same moment: the one who confirmed "stay" first at the current level wins at the current price.
      const first = [...active].sort((a, b) => String(stayTime(s.id, g.id, a.user_id, price)).localeCompare(String(stayTime(s.id, g.id, b.user_id, price))))[0];
      setWinner(s, g, first.user_id, price, 'japanese_winner_tiebreak');
    } else if (survivors.length === 1) {
      q('UPDATE groups SET current_price=?,price_updated_at=? WHERE id=?').run(next, now(), g.id);
      for (const m of active) if (m.user_id !== survivors[0].user_id) q('UPDATE memberships SET japanese_active=0 WHERE session_id=? AND user_id=?').run(s.id, m.user_id);
      setWinner(s, g, survivors[0].user_id, next, 'japanese_winner');
    } else {
      q('UPDATE groups SET current_price=?,price_updated_at=? WHERE id=?').run(next, new Date(nextAnchor(anchor, interval)).toISOString(), g.id);
      for (const m of active) if (m.private_cost > next) q('UPDATE memberships SET japanese_active=0 WHERE session_id=? AND user_id=?').run(s.id, m.user_id);
    }
    notify(s.id);
  }
  finishIfAllResolved(s);
}

function tick() {
  for (const s of q("SELECT * FROM sessions WHERE status='active'").all()) {
    try {
      const expired = s.deadline && Date.now() >= Date.parse(s.deadline);
      if (s.auction_type === 'sealed') { if (expired) closeRound(s); }
      else if (s.auction_type === 'english') { if (expired) completeEnglish(s); }
      else if (s.auction_type === 'dutch') dutchTick(s);
      else if (s.auction_type === 'japanese') japaneseTick(s);
    } catch (e) { console.error('tick error for session', s.id, e); }
  }
}
setInterval(tick, 1000).unref();

/* ------------------------------------------------------------------ auth */
app.get('/api/health', (_, r) => r.json({ ok: true, database: 'sqlite', tenantIsolation: true, version: '2.4.0' }));
const authLimit = rateLimit(120, 60000);
app.post('/api/auth/register', authLimit, (req, res) => {
  try {
    const role = String(req.body.role || '').trim(), email = String(req.body.email || '').trim().toLowerCase();
    const roll = String(req.body.roll_number || '').trim().slice(0, 40), workspaceCode = String(req.body.workspace_code || '').trim().toUpperCase();
    if (!['professor', 'student'].includes(role)) return fail(res, 400, 'Please select Professor or Student.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return fail(res, 400, 'Enter a valid email address.');
    if (role === 'professor' && !professorAllowed(email)) return fail(res, 403, 'This email address is not authorised for professor access.');
    if (role === 'student' && !roll) return fail(res, 400, 'Enter your roll number.');
    let wid = null, code = null;
    if (role === 'student') {
      const w = q('SELECT id FROM workspaces WHERE invitation_code=?').get(workspaceCode);
      if (!w) return fail(res, 400, 'Enter the invitation code shared by your professor.');
      wid = w.id;
    }
    const existing = q('SELECT * FROM users WHERE email=?').get(email);
    if (existing) {
      if (existing.role !== role) return fail(res, 409, 'This email is already registered under a different role.');
      if (role === 'student' && (existing.workspace_id !== wid || existing.roll_number.toLowerCase() !== roll.toLowerCase()))
        return fail(res, 409, 'This email is already registered with a different roll number or professor workspace.');
      const w = q('SELECT invitation_code FROM workspaces WHERE id=?').get(existing.workspace_id);
      return res.json({ token: tokenFor(existing), user: publicUser(existing), invitation_code: role === 'professor' ? w?.invitation_code : null, existing: true });
    }
    let u;
    db.transaction(() => {
      if (role === 'professor') { wid = id(); code = randomBytes(5).toString('hex').toUpperCase(); q('INSERT INTO workspaces VALUES(?,?,?)').run(wid, code, now()); }
      u = { id: id(), workspace_id: wid, full_name: role === 'professor' ? (email.split('@')[0] || 'Professor') : roll, roll_number: role === 'professor' ? 'PROFESSOR' : roll, email, role, created_at: now() };
      q('INSERT INTO users VALUES(?,?,?,?,?,?,?,?)').run(u.id, u.workspace_id, u.full_name, u.roll_number, u.email, '', u.role, u.created_at);
    })();
    res.json({ token: tokenFor(u), user: publicUser(u), invitation_code: code, existing: false });
  } catch (e) { fail(res, 409, e.message.includes('UNIQUE') ? 'That email or roll number is already registered.' : 'Registration failed.'); }
});
app.post('/api/auth/login', authLimit, (req, res) => {
  const role = String(req.body.role || '').trim(), email = String(req.body.email || '').trim().toLowerCase();
  const roll = String(req.body.roll_number || '').trim(), workspaceCode = String(req.body.workspace_code || '').trim().toUpperCase();
  if (!['professor', 'student'].includes(role)) return fail(res, 400, 'Please select Professor or Student.');
  if (role === 'professor' && !professorAllowed(email)) return fail(res, 403, 'This email address is not authorised for professor access.');
  const u = q('SELECT * FROM users WHERE email=? AND role=?').get(email, role);
  if (!u) return fail(res, 404, 'No matching account was found. Please register first.');
  if (role === 'student') {
    const w = q('SELECT id FROM workspaces WHERE invitation_code=?').get(workspaceCode);
    if (!w || w.id !== u.workspace_id || u.roll_number.toLowerCase() !== roll.toLowerCase()) return fail(res, 401, 'Roll number or professor invitation code does not match.');
  }
  const w = q('SELECT invitation_code FROM workspaces WHERE id=?').get(u.workspace_id);
  res.json({ token: tokenFor(u), user: publicUser(u), invitation_code: role === 'professor' ? w?.invitation_code : null, existing: true });
});
app.get('/api/me', auth, (req, res) => {
  const w = req.user.role === 'professor' ? q('SELECT invitation_code FROM workspaces WHERE id=?').get(req.user.workspace_id) : null;
  res.json({ user: publicUser(req.user), invitation_code: w?.invitation_code || null, now: Date.now() });
});
// Professor sign-out is deliberately destructive: remove the entire tenant in one FK-cascading transaction.
app.post('/api/auth/logout', auth, (req, res) => {
  if (req.user.role === 'professor') { q('DELETE FROM workspaces WHERE id=?').run(req.user.workspace_id); return res.json({ ok: true, workspace_deleted: true }); }
  res.json({ ok: true, workspace_deleted: false });
});

/* ------------------------------------------------------------------ professor: overview, sessions */
app.get('/api/session', auth, (req, res) => {
  const s = activeSession(req.user.workspace_id);
  res.json({ session: s || null, now: Date.now(), groups: s ? q('SELECT id,group_no,item_name,ceiling_price,current_price,closed FROM groups WHERE session_id=? ORDER BY group_no').all(s.id) : [] });
});
app.get('/api/participants', auth, professor, (req, res) => res.json({ students: q("SELECT id,full_name,roll_number,email,created_at FROM users WHERE workspace_id=? AND role='student' ORDER BY created_at").all(req.user.workspace_id) }));
app.get('/api/admin/overview', auth, professor, (req, res) => {
  const wid = req.user.workspace_id, s = activeSession(wid);
  const studentCount = q("SELECT COUNT(*) n FROM users WHERE workspace_id=? AND role='student'").get(wid).n;
  let groups = [], unassigned = 0;
  if (s) {
    unassigned = q("SELECT COUNT(*) n FROM users u WHERE u.workspace_id=? AND u.role='student' AND NOT EXISTS(SELECT 1 FROM memberships m WHERE m.session_id=? AND m.user_id=u.id)").get(wid, s.id).n;
    groups = q('SELECT * FROM groups WHERE session_id=? ORDER BY group_no').all(s.id).map(g => {
      const sup = q("SELECT m.user_id,m.japanese_active,u.roll_number FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.role='supplier'").all(g.id);
      const buyer = q("SELECT u.roll_number FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? AND m.role='buyer'").get(g.id);
      const winner = g.winner_user_id ? q('SELECT roll_number FROM users WHERE id=?').get(g.winner_user_id) : null;
      const best = s.auction_type === 'english' ? q("SELECT MIN(amount) a,COUNT(*) n FROM live_actions WHERE session_id=? AND group_id=? AND action_type='bid'").get(s.id, g.id) : null;
      const submitted = s.auction_type === 'sealed' ? q('SELECT COUNT(*) n FROM bids WHERE session_id=? AND group_id=? AND round_no=?').get(s.id, g.id, s.current_round).n : null;
      const anchor = g.price_updated_at ? Date.parse(g.price_updated_at) : null;
      return { id: g.id, group_no: g.group_no, item_name: g.item_name, ceiling_price: g.ceiling_price, current_price: g.current_price, max_price: g.max_price, price_step: g.price_step, closed: !!g.closed,
        buyer: buyer?.roll_number || null, suppliers: sup.length, active_suppliers: s.auction_type === 'japanese' ? sup.filter(x => x.japanese_active).length : sup.length,
        winner_roll: winner?.roll_number || null, winner_amount: g.winner_amount, best_bid: best?.a ?? null, bid_count: best?.n ?? null, submitted,
        next_change_at: (s.auction_type === 'dutch' || s.auction_type === 'japanese') && anchor && !g.closed && !g.winner_user_id ? anchor + s.step_seconds * 1000 : null };
    });
  }
  res.json({ students: studentCount, unassigned, session: s, groups, now: Date.now() });
});
app.post('/api/sessions', auth, professor, (req, res) => {
  try {
    const { title, group_mode, group_target, total_rounds, round_seconds, delta_percent } = req.body;
    const auctionType = ['sealed', 'english', 'dutch', 'japanese'].includes(req.body.auction_type) ? req.body.auction_type : 'sealed';
    const basis = req.body.price_basis === 'absolute' ? 'absolute' : 'percent';
    const opening = Number(req.body.opening_price), step = Number(req.body.price_step), maxPrice = Number(req.body.max_price);
    const stepSeconds = Math.round(Number(req.body.step_seconds)) || 10;
    const wid = req.user.workspace_id, n = q("SELECT COUNT(*) n FROM users WHERE workspace_id=? AND role='student'").get(wid).n;
    if (n < 2) return fail(res, 400, 'At least two students in your workspace must register first.');
    if (!['groups', 'size'].includes(group_mode) || !Number.isInteger(+group_target) || group_target < 1 || group_target > 100) return fail(res, 400, 'Check the grouping settings.');
    if (auctionType === 'sealed') {
      if (!Number.isInteger(+total_rounds) || total_rounds < 1 || total_rounds > 10 || !Number.isInteger(+round_seconds) || round_seconds < 15 || !Number.isFinite(+delta_percent) || delta_percent <= 0 || delta_percent >= 100)
        return fail(res, 400, 'Sealed bidding needs 1–10 rounds, a round time of at least 15 seconds and a minimum decrement between 0 and 100 percent.');
    }
    if (auctionType === 'english' && (!Number.isInteger(+round_seconds) || round_seconds < 15 || round_seconds > 7200)) return fail(res, 400, 'English auction duration must be between 15 and 7200 seconds.');
    if (auctionType === 'dutch') {
      if (!Number.isFinite(opening) || opening <= 0 || !Number.isFinite(step) || step <= 0 || !Number.isFinite(maxPrice) || maxPrice <= opening || stepSeconds < 2)
        return fail(res, 400, 'For Dutch reverse auction, set a positive starting offer, positive increment, an interval of at least 2 seconds and a maximum offer above the start.');
      if (basis === 'percent' && (maxPrice > 100 || opening >= 100)) return fail(res, 400, 'When prices are a percentage of each group ceiling, the starting offer must be below 100 and the maximum at most 100.');
    }
    if (auctionType === 'japanese' && (!Number.isFinite(step) || step <= 0 || stepSeconds < 2 || (basis === 'percent' && step >= 100))) return fail(res, 400, 'For Japanese reverse auction, set a positive price decrement (below 100% when using percentages) and an interval of at least 2 seconds.');

    const sid = id(), live = auctionType === 'dutch' || auctionType === 'japanese';
    const rounds = auctionType === 'sealed' ? +total_rounds : 1, secs = auctionType === 'sealed' || auctionType === 'english' ? +round_seconds : 60, delta = auctionType === 'sealed' ? +delta_percent : 0.5;
    db.transaction(() => {
      q("UPDATE sessions SET status='archived' WHERE workspace_id=? AND status NOT IN ('completed','archived')").run(wid);
      q('INSERT INTO sessions(id,workspace_id,title,status,group_mode,group_target,total_rounds,round_seconds,delta_percent,auction_type,opening_price,price_step,step_seconds,max_price,current_price,price_basis,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(sid, wid, String(title || 'Game Theory Reverse Auction').slice(0, 120), 'ready', group_mode, +group_target, rounds, secs, delta, auctionType,
          live ? (auctionType === 'dutch' ? opening : null) : null, live ? step : null, live ? stepSeconds : null, auctionType === 'dutch' ? maxPrice : null, null, basis, now());
      const students = q("SELECT * FROM users WHERE workspace_id=? AND role='student'").all(wid);
      for (let i = students.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [students[i], students[j]] = [students[j], students[i]]; } // Fisher–Yates
      const half = Math.floor(students.length / 2);
      const count = group_mode === 'groups' ? Math.max(1, Math.min(+group_target, half)) : Math.max(1, Math.min(Math.ceil(students.length / +group_target), half));
      const buckets = Array.from({ length: count }, () => []);
      students.forEach((u, i) => buckets[i % count].push(u));
      buckets.forEach((bucket, i) => {
        const [item, ceil] = items[i % items.length], gid = id();
        let cur = null, gStep = null, gMax = null;
        if (auctionType === 'dutch') {
          gMax = basis === 'percent' ? Math.min(ceil, Math.round(ceil * maxPrice / 100)) : Math.min(ceil, Math.round(maxPrice));
          cur = Math.min(gMax, basis === 'percent' ? Math.round(ceil * opening / 100) : Math.round(opening));
          gStep = Math.max(1, basis === 'percent' ? Math.round(ceil * step / 100) : Math.round(step));
        } else if (auctionType === 'japanese') { cur = ceil; gStep = Math.max(1, basis === 'percent' ? Math.round(ceil * step / 100) : Math.round(step)); }
        q('INSERT INTO groups(id,session_id,group_no,item_name,ceiling_price,current_price,price_updated_at,price_step,max_price) VALUES(?,?,?,?,?,?,?,?,?)').run(gid, sid, i + 1, item, ceil, cur, now(), gStep, gMax);
        bucket.forEach((u, j) => {
          const role = j === 0 ? 'buyer' : 'supplier';
          const cost = role === 'supplier' ? Math.round(ceil * (0.60 + Math.random() * 0.22)) : null; // whole rupees so the UI and the rules agree
          q('INSERT INTO memberships(id,session_id,group_id,user_id,role,private_cost) VALUES(?,?,?,?,?,?)').run(id(), sid, gid, u.id, role, cost);
        });
      });
      log(wid, sid, req.user.id, 'session_created', { students: n, groups: count, type: auctionType, basis });
    })();
    res.json({ ok: true, session: q('SELECT * FROM sessions WHERE id=?').get(sid) });
  } catch (e) { console.error(e); fail(res, 400, 'Could not create the session. Check the configuration.'); }
});
const ownSession = (req, res) => {
  const s = q('SELECT * FROM sessions WHERE id=? AND workspace_id=?').get(req.params.id, req.user.workspace_id);
  if (!s) fail(res, 404, 'Session not found in your workspace.');
  return s;
};
app.post('/api/sessions/:id/start', auth, professor, (req, res) => {
  const s = ownSession(req, res); if (!s) return;
  if (s.status !== 'ready') return fail(res, 400, 'Session is not ready to start.');
  const t = now();
  const deadline = s.auction_type === 'sealed' || s.auction_type === 'english' ? new Date(Date.now() + s.round_seconds * 1000).toISOString() : null;
  db.transaction(() => {
    q("UPDATE sessions SET status='active',registration_open=0,current_round=1,deadline=?,price_updated_at=? WHERE id=?").run(deadline, t, s.id);
    q('UPDATE groups SET price_updated_at=? WHERE session_id=?').run(t, s.id); // price clocks start NOW, not when the session was created
  })();
  log(s.workspace_id, s.id, req.user.id, 'session_started'); notify(s.id); res.json({ ok: true });
});
app.post('/api/sessions/:id/advance', auth, professor, (req, res) => {
  const s = ownSession(req, res); if (!s) return;
  if (s.status !== 'active' || s.auction_type !== 'sealed') return fail(res, 400, 'Only an active sealed-bid session has rounds to advance.');
  if (!req.body.force && s.deadline && Date.now() < Date.parse(s.deadline)) return fail(res, 400, 'Round timer has not expired. Use Force advance to override.');
  closeRound(s); res.json({ ok: true });
});
// End the live session now (any format): unresolved groups finish without a winner (English: current lowest bid wins).
app.post('/api/sessions/:id/end', auth, professor, (req, res) => {
  const s = ownSession(req, res); if (!s) return;
  if (s.status !== 'active') return fail(res, 400, 'Session is not running.');
  if (s.auction_type === 'sealed') {
    closeRound(s);
    const cur = q('SELECT * FROM sessions WHERE id=?').get(s.id);
    if (cur.status === 'active') { q("UPDATE sessions SET total_rounds=?,status='completed',deadline=NULL WHERE id=?").run(s.current_round, s.id); log(s.workspace_id, s.id, req.user.id, 'session_ended_early'); notify(s.id); }
  } else if (s.auction_type === 'english') completeEnglish(s);
  else { q('UPDATE groups SET closed=1 WHERE session_id=? AND winner_user_id IS NULL').run(s.id); completeSession(s); }
  res.json({ ok: true });
});
app.post('/api/sessions/:id/cancel', auth, professor, (req, res) => {
  const s = ownSession(req, res); if (!s) return;
  if (s.status === 'completed' || s.status === 'archived') return fail(res, 400, 'Only a ready or running session can be cancelled.');
  q("UPDATE sessions SET status='archived',deadline=NULL WHERE id=?").run(s.id);
  log(s.workspace_id, s.id, req.user.id, 'session_cancelled'); notify(s.id); res.json({ ok: true });
});

/* ------------------------------------------------------------------ supplier actions */
const supplierRow = (sid, uid) => q("SELECT m.*,g.ceiling_price,g.closed,g.winner_user_id FROM memberships m JOIN groups g ON g.id=m.group_id WHERE m.session_id=? AND m.user_id=?").get(sid, uid);
app.post('/api/bids', auth, (req, res) => {
  try {
    const amount = Number(req.body.amount), s = activeSession(req.user.workspace_id);
    if (!s || s.status !== 'active' || s.auction_type !== 'sealed') return fail(res, 400, 'There is no active sealed-bid round.');
    const m = supplierRow(s.id, req.user.id);
    if (!m || m.role !== 'supplier') return fail(res, 403, 'Only assigned suppliers can submit bids.');
    if (s.deadline && Date.now() > Date.parse(s.deadline)) { closeRound(s); return fail(res, 400, 'The round has closed.'); }
    if (q('SELECT 1 FROM bids WHERE session_id=? AND user_id=? AND round_no=?').get(s.id, req.user.id, s.current_round)) return fail(res, 409, 'You have already submitted a bid this round.');
    const rule = sealedRule(s, m);
    if (!Number.isFinite(amount) || amount < m.private_cost || amount >= m.ceiling_price) return fail(res, 400, `Bid must be at least your private cost (${inr(m.private_cost)}) and below the ceiling price (${inr(m.ceiling_price)}).`);
    if (rule.prev && amount > rule.prev.amount) return fail(res, 400, 'Bids cannot increase between rounds.');
    if (rule.prev && rule.rank > 1 && amount > rule.prev.amount - rule.delta + 1e-6) return fail(res, 400, `You were not L1 last round: reduce by at least ${inr(rule.delta)} (bid at most ${inr(rule.prev.amount - rule.delta)}).`);
    q('INSERT INTO bids VALUES(?,?,?,?,?,?,?)').run(id(), s.id, m.group_id, req.user.id, s.current_round, amount, now());
    log(s.workspace_id, s.id, req.user.id, 'bid_submitted', { round: s.current_round });
    const count = q('SELECT COUNT(*) n FROM bids WHERE session_id=? AND round_no=?').get(s.id, s.current_round).n;
    const total = q("SELECT COUNT(*) n FROM memberships WHERE session_id=? AND role='supplier'").get(s.id).n;
    if (count >= total) closeRound(s); else notify(s.id);
    res.json({ ok: true, message: 'Sealed bid submitted.' });
  } catch (e) { console.error(e); fail(res, 400, 'Bid could not be recorded.'); }
});
app.post('/api/live-bid', auth, (req, res) => {
  try {
    const amount = Number(req.body.amount), s = activeSession(req.user.workspace_id);
    if (!s || s.status !== 'active' || s.auction_type !== 'english') return fail(res, 400, 'There is no active English reverse auction.');
    const m = supplierRow(s.id, req.user.id);
    if (!m || m.role !== 'supplier') return fail(res, 403, 'Only suppliers can place bids.');
    if (Date.now() > Date.parse(s.deadline)) { completeEnglish(s); return fail(res, 400, 'The English auction has closed.'); }
    const best = q("SELECT MIN(amount) amount FROM live_actions WHERE session_id=? AND group_id=? AND action_type='bid'").get(s.id, m.group_id).amount;
    if (!Number.isFinite(amount) || amount < m.private_cost || amount >= m.ceiling_price || (best !== null && amount >= best))
      return fail(res, 400, `Your bid must be below the current lowest bid${best !== null ? ' (' + inr(best) + ')' : ''} and the ceiling, but not below your private cost (${inr(m.private_cost)}).`);
    q('INSERT INTO live_actions VALUES(?,?,?,?,?,?,?)').run(id(), s.id, m.group_id, req.user.id, 'bid', amount, now());
    log(s.workspace_id, s.id, req.user.id, 'english_bid', { amount }); notify(s.id);
    res.json({ ok: true, message: `Bid of ${inr(amount)} accepted. You now hold the lowest price.` });
  } catch (e) { console.error(e); fail(res, 400, 'Bid could not be recorded.'); }
});
app.post('/api/accept-offer', auth, (req, res) => {
  try {
    const s = activeSession(req.user.workspace_id);
    if (!s || s.status !== 'active' || s.auction_type !== 'dutch') return fail(res, 400, 'There is no active Dutch reverse auction.');
    const m = supplierRow(s.id, req.user.id);
    if (!m || m.role !== 'supplier') return fail(res, 403, 'Only suppliers can accept the offer.');
    const g = q('SELECT * FROM groups WHERE id=?').get(m.group_id), offer = g.current_price;
    if (g.winner_user_id) return fail(res, 409, 'A supplier in your group has already accepted an offer.');
    if (g.closed) return fail(res, 409, 'The maximum offer was reached without acceptance. Your group is closed.');
    if (offer < m.private_cost) return fail(res, 400, 'The current offer is below your private cost. You cannot accept it.');
    const changed = q('UPDATE groups SET winner_user_id=?,winner_amount=? WHERE id=? AND winner_user_id IS NULL AND closed=0').run(req.user.id, offer, g.id);
    if (!changed.changes) return fail(res, 409, 'The offer has already been accepted.');
    q('INSERT INTO live_actions VALUES(?,?,?,?,?,?,?)').run(id(), s.id, m.group_id, req.user.id, 'accept', offer, now());
    log(s.workspace_id, s.id, req.user.id, 'dutch_offer_accepted', { offer, group: g.group_no });
    finishIfAllResolved(s); notify(s.id);
    res.json({ ok: true, accepted_price: offer, message: `You accepted ${inr(offer)} and won the contract.` });
  } catch (e) { console.error(e); fail(res, 400, 'Could not record acceptance.'); }
});
app.post('/api/japanese-decision', auth, (req, res) => {
  try {
    const decision = req.body.decision, s = activeSession(req.user.workspace_id);
    if (!s || s.status !== 'active' || s.auction_type !== 'japanese') return fail(res, 400, 'There is no active Japanese reverse auction.');
    if (!['stay', 'drop'].includes(decision)) return fail(res, 400, 'Choose stay or drop out.');
    const m = supplierRow(s.id, req.user.id);
    if (!m || m.role !== 'supplier') return fail(res, 403, 'Only suppliers can respond in the Japanese auction.');
    if (!m.japanese_active) return fail(res, 409, 'You have already dropped out.');
    const g = q('SELECT * FROM groups WHERE id=?').get(m.group_id);
    if (g.winner_user_id || g.closed) return fail(res, 409, 'This group has already been decided.');
    const price = g.current_price;
    if (decision === 'stay' && price < m.private_cost) return fail(res, 400, 'The clock price is below your private cost. You cannot remain active.');
    if (q("SELECT 1 FROM live_actions WHERE session_id=? AND group_id=? AND user_id=? AND action_type IN ('japanese_stay','japanese_drop') AND amount=?").get(s.id, g.id, req.user.id, price)) return fail(res, 409, 'You have already responded at this price level.');
    db.transaction(() => {
      q('INSERT INTO live_actions VALUES(?,?,?,?,?,?,?)').run(id(), s.id, g.id, req.user.id, decision === 'stay' ? 'japanese_stay' : 'japanese_drop', price, now());
      if (decision === 'drop') { q('UPDATE memberships SET japanese_active=0 WHERE session_id=? AND user_id=?').run(s.id, req.user.id); japaneseResolveAfterDrop(s, g); }
    })();
    if (decision === 'drop') finishIfAllResolved(s);
    log(s.workspace_id, s.id, req.user.id, 'japanese_' + decision, { price, group: g.group_no }); notify(s.id);
    res.json({ ok: true, message: decision === 'stay' ? `Staying in at ${inr(price)}.` : 'You dropped out of the auction.' });
  } catch (e) { console.error(e); fail(res, 400, 'Decision could not be recorded.'); }
});

/* ------------------------------------------------------------------ participant workspace */
app.get('/api/workspace', auth, (req, res) => {
  const s = activeSession(req.user.workspace_id);
  if (!s) return res.json({ session: null, workspace: null, now: Date.now() });
  const m = q('SELECT m.*,g.group_no,g.item_name,g.ceiling_price,g.current_price,g.winner_user_id,g.winner_amount,g.closed,g.price_step,g.max_price,g.price_updated_at FROM memberships m JOIN groups g ON g.id=m.group_id WHERE m.session_id=? AND m.user_id=?').get(s.id, req.user.id);
  if (!m) return res.json({ session: s, workspace: null, now: Date.now() });
  const type = s.auction_type, supplier = m.role === 'supplier';
  const w = { role: m.role, auction_type: type, closed: !!m.closed,
    group: { group_no: m.group_no, item_name: m.item_name, ceiling_price: m.ceiling_price, current_price: m.current_price, price_step: m.price_step ?? s.price_step, max_price: m.max_price ?? s.max_price, winner_user_id: m.winner_user_id, winner_amount: m.winner_amount },
    private_cost: supplier ? m.private_cost : null, winner_is_me: !!m.winner_user_id && m.winner_user_id === req.user.id,
    supplier_count: q("SELECT COUNT(*) n FROM memberships WHERE session_id=? AND group_id=? AND role='supplier'").get(s.id, m.group_id).n,
    current_price: m.current_price, opening_price: s.opening_price, price_step: m.price_step ?? s.price_step, step_seconds: s.step_seconds,
    next_change_at: (type === 'dutch' || type === 'japanese') && s.status === 'active' && !m.closed && !m.winner_user_id && m.price_updated_at ? Date.parse(m.price_updated_at) + s.step_seconds * 1000 : null,
    japanese_active: !!m.japanese_active, winner_amount: m.winner_amount };
  w.submitted_count = q('SELECT COUNT(*) n FROM bids WHERE session_id=? AND group_id=? AND round_no=?').get(s.id, m.group_id, s.current_round).n;
  w.has_submitted = !!q('SELECT 1 FROM bids WHERE session_id=? AND user_id=? AND round_no=?').get(s.id, req.user.id, s.current_round);
  if (type === 'sealed' && supplier) {
    const rr = s.status === 'completed' ? s.total_rounds : (s.status === 'active' ? s.current_round - 1 : 0);
    const rank = rr > 0 ? (ranks(s.id, m.group_id, rr).find(x => x.user_id === req.user.id)?.rank_no || null) : null;
    w.rank_label = rank ? `L${rank}` : null;
    w.own_bids = q('SELECT round_no,amount,submitted_at FROM bids WHERE session_id=? AND user_id=? ORDER BY round_no').all(s.id, req.user.id);
    if (s.status === 'active') {
      const rule = sealedRule(s, { ...m, user_id: req.user.id });
      w.bid_limit = { min: m.private_cost, max: rule.max, max_inclusive: rule.maxInclusive, must_decrement: rule.rank > 1 && !!rule.prev, decrement: rule.delta, prev_amount: rule.prev ? rule.prev.amount : null, ceiling: m.ceiling_price };
      w.bid_limit.can_bid = rule.maxInclusive ? rule.max >= m.private_cost : rule.max > m.private_cost;
    }
  }
  if (type === 'english') {
    const best = q("SELECT MIN(amount) a,COUNT(*) n FROM live_actions WHERE session_id=? AND group_id=? AND action_type='bid'").get(s.id, m.group_id);
    w.best_bid = best.a; w.bid_count = best.n;
    if (supplier) {
      const mine = q("SELECT MIN(amount) a FROM live_actions WHERE session_id=? AND group_id=? AND user_id=? AND action_type='bid'").get(s.id, m.group_id, req.user.id).a;
      w.my_best = mine; w.is_leading = mine !== null && mine === best.a;
    }
    w.live_bids = best.a === null ? [] : q("SELECT amount FROM live_actions WHERE session_id=? AND group_id=? AND action_type='bid' ORDER BY amount LIMIT 5").all(s.id, m.group_id); // amounts only: bidder identity stays hidden
  }
  if (type === 'japanese') {
    w.active_suppliers = q("SELECT COUNT(*) n FROM memberships WHERE session_id=? AND group_id=? AND role='supplier' AND japanese_active=1").get(s.id, m.group_id).n;
    w.japanese_responded = !!q("SELECT 1 FROM live_actions WHERE session_id=? AND group_id=? AND user_id=? AND action_type IN ('japanese_stay','japanese_drop') AND amount=?").get(s.id, m.group_id, req.user.id, m.current_price);
  }
  res.json({ session: s, workspace: w, now: Date.now() });
});

/* ------------------------------------------------------------------ results */
app.get('/api/results', auth, (req, res) => {
  const s = q("SELECT * FROM sessions WHERE workspace_id=? AND status='completed' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(req.user.workspace_id);
  if (!s) return res.json({ published: false });
  if (req.user.role !== 'professor' && !q('SELECT 1 FROM memberships WHERE session_id=? AND user_id=?').get(s.id, req.user.id)) return res.json({ published: false });
  const groups = q('SELECT * FROM groups WHERE session_id=? ORDER BY group_no').all(s.id);
  const reveals = groups.map(g => {
    const members = q('SELECT u.id user_id,u.full_name,u.roll_number,m.role,m.private_cost FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.group_id=? ORDER BY m.role,u.roll_number').all(g.id);
    let win, bids;
    if (s.auction_type === 'sealed') {
      win = ranks(s.id, g.id, s.total_rounds)[0];
      bids = q("SELECT b.round_no,b.amount,b.submitted_at,'bid' action,u.full_name,u.roll_number,m.private_cost FROM bids b JOIN users u ON u.id=b.user_id JOIN memberships m ON m.user_id=b.user_id AND m.session_id=b.session_id WHERE b.group_id=? ORDER BY b.round_no,b.amount").all(g.id);
    } else {
      win = s.auction_type === 'english'
        ? q("SELECT a.user_id,a.amount,a.created_at submitted_at,m.private_cost,u.full_name,u.roll_number FROM live_actions a JOIN memberships m ON m.user_id=a.user_id AND m.session_id=a.session_id JOIN users u ON u.id=a.user_id WHERE a.session_id=? AND a.group_id=? AND a.action_type='bid' ORDER BY a.amount,a.created_at LIMIT 1").get(s.id, g.id)
        : q('SELECT m.user_id,g.winner_amount amount,m.private_cost,u.full_name,u.roll_number FROM groups g JOIN memberships m ON m.session_id=g.session_id AND m.user_id=g.winner_user_id JOIN users u ON u.id=m.user_id WHERE g.id=?').get(g.id);
      bids = q("SELECT 1 round_no,a.amount,a.created_at submitted_at,REPLACE(a.action_type,'japanese_','') action,u.full_name,u.roll_number,m.private_cost FROM live_actions a JOIN users u ON u.id=a.user_id JOIN memberships m ON m.user_id=a.user_id AND m.session_id=a.session_id WHERE a.session_id=? AND a.group_id=? ORDER BY a.created_at").all(s.id, g.id);
    }
    return { group_no: g.group_no, item_name: g.item_name, ceiling_price: g.ceiling_price, members, bids,
      winner: win ? { ...win, surplus: g.ceiling_price - win.amount, saving_percent: (g.ceiling_price - win.amount) / g.ceiling_price * 100, contribution: win.amount - win.private_cost, extraction: g.ceiling_price === win.private_cost ? 0 : ((win.amount - win.private_cost) / (g.ceiling_price - win.private_cost)) * 100 } : null };
  });
  const leaderboard = reveals.filter(g => g.winner).map(g => ({ ...g.winner, group_no: g.group_no, item_name: g.item_name, ceiling_price: g.ceiling_price, surplus_percent: 100 - g.winner.extraction })).sort((a, b) => a.surplus_percent - b.surplus_percent);
  // Player rankings. Supplier surplus = winning price - own cost (0 if the supplier did not win).
  // Buyer surplus = ceiling - winning price (0 if the group closed without a deal).
  // "Share" expresses each side's part of the negotiable pool (ceiling - winner's cost), so groups with different ceilings are comparable; supplier share + buyer share = 100% in a group that made a deal.
  const supplierRows = [], buyerRows = [];
  for (const g of reveals) {
    const w = g.winner, pool = w ? g.ceiling_price - w.private_cost : 0;
    for (const m of g.members) {
      if (m.role === 'supplier') {
        const won = !!w && w.user_id === m.user_id, surplus = won ? w.amount - m.private_cost : 0;
        supplierRows.push({ user_id: m.user_id, full_name: m.full_name, roll_number: m.roll_number, group_no: g.group_no, item_name: g.item_name, ceiling_price: g.ceiling_price, private_cost: m.private_cost,
          outcome: won ? 'Won' : (w ? 'Lost' : 'No deal'), winning_price: won ? w.amount : null, surplus, share: won && pool > 0 ? surplus / pool * 100 : 0 });
      } else {
        const surplus = w ? g.ceiling_price - w.amount : 0;
        buyerRows.push({ user_id: m.user_id, full_name: m.full_name, roll_number: m.roll_number, group_no: g.group_no, item_name: g.item_name, ceiling_price: g.ceiling_price,
          outcome: w ? 'Deal' : 'No deal', winning_price: w ? w.amount : null, surplus, saving_percent: w ? surplus / g.ceiling_price * 100 : 0, share: w && pool > 0 ? surplus / pool * 100 : 0 });
      }
    }
  }
  const competitionRank = (rows, key, out) => { const sorted = [...rows].sort((a, b) => b[key] - a[key]); let last = null, rank = 0; sorted.forEach((r, i) => { if (last === null || Math.abs(r[key] - last) > 1e-9) { rank = i + 1; last = r[key]; } r[out] = rank; }); };
  for (const rows of [supplierRows, buyerRows]) { competitionRank(rows, 'surplus', 'rank_amount'); competitionRank(rows, 'share', 'rank_share'); rows.sort((a, b) => a.rank_share - b.rank_share || b.surplus - a.surplus || a.roll_number.localeCompare(b.roll_number)); }
  res.json({ published: true, session: { title: s.title, auction_type: s.auction_type }, reveals, leaderboard, supplier_ranking: supplierRows, buyer_ranking: buyerRows });
});

/* ------------------------------------------------------------------ realtime + static */
io.on('connection', socket => {
  socket.on('join-session', sid => {
    try {
      const p = jwt.verify(String(socket.handshake.auth?.token || ''), JWT_SECRET);
      const u = q('SELECT workspace_id FROM users WHERE id=?').get(p.sub);
      if (u && typeof sid === 'string' && q('SELECT 1 FROM sessions WHERE id=? AND workspace_id=?').get(sid, u.workspace_id)) socket.join(sid);
    } catch { /* unauthenticated sockets simply receive nothing */ }
  });
});
app.use('/api', (req, res) => fail(res, 404, 'Unknown API endpoint.'));
const dist = path.join(__dirname, '..', 'dist');
app.use(express.static(dist, { setHeaders: (res, p) => { if (p.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache'); } }));
app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
app.use((err, req, res, next) => { console.error(err); if (res.headersSent) return next(err); fail(res, err.status || 500, err.status === 400 ? 'Malformed request.' : 'Server error. Please try again.'); });
process.on('unhandledRejection', e => console.error('unhandledRejection', e));
httpServer.listen(PORT, () => console.log(`Corporate Reverse Auction listening on ${PORT}; SQLite: ${DB_FILE}`));
