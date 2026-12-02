import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { io } from 'socket.io-client';
import { Gavel, Users, Trophy, LogOut, RefreshCw, ShieldCheck, Copy, AlertTriangle, BookOpen, Download, TrendingDown as TrendingDownIcon, Clock as ClockIcon } from 'lucide-react';
import './style.css';
import { api, ApiError, setAuthToken } from './api';
import Student from './Student';
import ProfessorOverview from './Professor';
import Results from './Results';

type User = { id: string; full_name: string; roll_number: string; email: string; role: 'professor' | 'student' };

function App() {
  const [token, setToken] = useState(() => { try { return localStorage.getItem('cra_token') || ''; } catch { return ''; } });
  setAuthToken(token);
  const [user, setUser] = useState<User | null>(null), [mode, setMode] = useState<'register' | 'login'>('register'), [role, setRole] = useState<'professor' | 'student'>('professor');
  const [roll, setRoll] = useState(''), [email, setEmail] = useState(''), [code, setCode] = useState(''), [invite, setInvite] = useState('');
  const [tab, setTab] = useState('overview'), [msg, setMsg] = useState(''), [busy, setBusy] = useState(false), [offline, setOffline] = useState(false);
  const [students, setStudents] = useState<any[]>([]), [overview, setOverview] = useState<any>(null), [session, setSession] = useState<any>(null), [workspace, setWorkspace] = useState<any>(null), [results, setResults] = useState<any>(null);
  const [bid, setBidRaw] = useState(''), [bidError, setBidError] = useState(''), [confirmDelete, setConfirmDelete] = useState(false), [auctionChoice, setAuctionChoice] = useState('');

  const setBid = (v: string) => { setBidRaw(v); setBidError(''); }; // editing the field clears the previous rejection
  const userRef = useRef<User | null>(null); userRef.current = user;
  const inflight = useRef(false), pending = useRef(false);

  const clearLocal = useCallback((message = '') => {
    try { localStorage.removeItem('cra_token'); } catch { /* ignore */ }
    setAuthToken(''); setToken(''); setUser(null); setSession(null); setWorkspace(null); setResults(null); setOverview(null); setStudents([]); setConfirmDelete(false); setAuctionChoice(''); setTab('overview'); setMsg(message);
  }, []);

  const load = useCallback(async () => {
    if (!token) return;
    if (inflight.current) { pending.current = true; return; }
    inflight.current = true;
    try {
      let u = userRef.current;
      if (!u) { const me = await api('/me'); u = me.user; setUser(u); setInvite(me.invitation_code || ''); }
      let sess: any;
      if (u!.role === 'professor') {
        const [ov, pa] = await Promise.all([api('/admin/overview'), api('/participants')]);
        sess = ov.session; setOverview(ov); setStudents(pa.students); setSession(ov.session);
      } else { const d = await api('/workspace'); sess = d.session; setSession(d.session); setWorkspace(d.workspace); }
      if (sess?.status === 'completed') { const r = await api('/results'); setResults(r.published ? r : null); } else setResults(null);
      setOffline(false);
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 401) clearLocal(e.message); // only an invalid/expired session signs you out
      else setOffline(true);                                               // a network blip or server hiccup must NOT log anyone out
    } finally { inflight.current = false; if (pending.current) { pending.current = false; setTimeout(load, 0); } }
  }, [token, clearLocal]);
  const loadRef = useRef(load); loadRef.current = load;

  useEffect(() => { if (token) load(); }, [token]);
  const liveRunning = session?.status === 'active';
  useEffect(() => { if (!token) return; const t = setInterval(() => loadRef.current(), liveRunning ? 1000 : 3000); return () => clearInterval(t); }, [token, liveRunning]);
  // Instant updates through Socket.IO; polling above is the fallback.
  useEffect(() => {
    if (!token || !session?.id) return;
    const socket = io({ auth: { token }, transports: ['websocket', 'polling'] });
    socket.on('connect', () => socket.emit('join-session', session.id));
    socket.on('changed', () => loadRef.current());
    return () => { socket.disconnect(); };
  }, [token, session?.id]);
  useEffect(() => { if (!msg) return; const t = setTimeout(() => setMsg(''), 6000); return () => clearTimeout(t); }, [msg]);

  async function authSubmit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setMsg('');
    try {
      const d = await api(`/auth/${mode === 'login' ? 'login' : 'register'}`, { body: { role, email, roll_number: roll, workspace_code: code } });
      try { localStorage.setItem('cra_token', d.token); } catch { /* private mode */ }
      setAuthToken(d.token); setInvite(d.invitation_code || ''); setUser(d.user); setToken(d.token); setMsg(d.existing ? 'Welcome back.' : 'Registration successful.');
    } catch (err: any) { setMsg(err.message); } finally { setBusy(false); }
  }
  // `inline` actions (bids, accept, stay/drop) show a rejection reason next to the control instead of in the page banner.
  async function action(path: string, body: any = {}, inline = false) {
    setBusy(true); setMsg(''); if (inline) setBidError('');
    try { const d = await api(path, { body }); setMsg(d.message || 'Done.'); if (inline) { setBidRaw(''); setBidError(''); } await load(); }
    catch (e: any) {
      if (e instanceof ApiError && e.status === 401) clearLocal(e.message);
      else if (inline) setBidError(e.message); else setMsg(e.message);
    } finally { setBusy(false); }
  }
  async function logout() {
    if (user?.role === 'professor' && !confirmDelete) { setConfirmDelete(true); return; }
    try { await api('/auth/logout', { body: {} }); } catch { /* ignore */ }
    clearLocal();
  }

  if (!token || !user) return <main className="auth"><section className="auth-card"><div className="brand"><div className="mark">⇄</div><div><b>Corporate Reverse Auction</b><small>Game Theory · Procurement Strategy Lab</small></div></div><h1>Welcome</h1><p className="muted">Select your role to continue.</p>
    <form onSubmit={authSubmit}>
      <label>Select your role<select value={role} onChange={e => { setRole(e.target.value as any); setMsg(''); }}><option value="student">Student</option><option value="professor">Professor</option></select></label>
      {role === 'student' && <label>Roll number<input required value={roll} onChange={e => setRoll(e.target.value)} placeholder="Enter your roll number" /></label>}
      <label>Email ID<input type="email" required value={email} onChange={e => setEmail(e.target.value.trim())} placeholder="name@example.com" /></label>
      {role === 'student' && <label>Professor invitation code<input required value={code} onChange={e => setCode(e.target.value.toUpperCase().trim())} placeholder="Enter the code shared by your professor" /></label>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : mode === 'register' ? 'Continue' : 'Continue to dashboard'}</button>
    </form>
    {msg && <div className="notice">{msg}</div>}
    <button className="link" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setMsg(''); }}>{mode === 'login' ? 'New user? Register' : 'Already registered? Continue as existing user'}</button>
    <p className="hint">No password or OTP required. Students need the invitation code provided by their professor. Use an email address you can identify later.</p>
    <a className="manual-link" href="/Corporate_Reverse_Auction_Game_Manual.pdf" target="_blank" rel="noreferrer"><BookOpen size={17} /> Read Game Manual <span>·</span> <Download size={15} /> Download PDF</a></section>
    <footer className="site-footer">Created by Gaurav Kumar <span>|</span> Corporate Reverse Auction Portal</footer></main>;

  if (user.role === 'professor' && !auctionChoice) return <main className="auth"><section className="auth-card auction-picker"><div className="brand"><div className="mark">⇄</div><div><b>Corporate Reverse Auction</b><small>Professor · Select auction format</small></div></div><h1>Select Auction Type</h1><p className="muted">Choose the format for the session you want to conduct. Your existing workspace and student registrations remain unchanged.</p>
    <div className="auction-options">
      <button onClick={() => setAuctionChoice('sealed')}><Gavel /><b>Multi-Round Sealed-Bid Reverse Auction</b><small>Private bids, multiple rounds and L1/L2/L3 rank feedback.</small></button>
      <button onClick={() => setAuctionChoice('english')}><TrendingDownIcon /><b>English Reverse Auction</b><small>Suppliers openly lower their bids; the lowest eligible bid wins.</small></button>
      <button onClick={() => setAuctionChoice('dutch')}><ClockIcon /><b>Dutch Reverse Auction</b><small>The buyer's offer rises in steps; the first eligible supplier to accept wins.</small></button>
      <button onClick={() => setAuctionChoice('japanese')}><TrendingDownIcon /><b>Japanese Reverse Auction</b><small>The buyer's price clock descends; suppliers stay in or drop out at each level.</small></button>
    </div>
    <button className="link" onClick={() => setAuctionChoice(session?.auction_type || 'sealed')}>Skip — continue to the dashboard</button></section>
    <footer className="site-footer">Created by Gaurav Kumar <span>|</span> Corporate Reverse Auction Portal</footer></main>;

  const isProf = user.role === 'professor';
  const tabs: any[] = isProf ? [['overview', 'Admin dashboard', Gavel], ['participants', 'Participants', Users], ['results', 'Results & rankings', Trophy]] : [['overview', 'My auction', Gavel], ['results', 'Results', Trophy]];
  return <div className="app">
    <header><div className="brand"><div className="mark">⇄</div><div><b>Corporate Reverse Auction</b><small>Game Theory · Procurement Strategy Lab</small></div></div><div className="user"><span>{user.full_name} · {user.role}</span><button className="iconbtn" onClick={() => logout()}><LogOut size={17} /> Sign out</button></div></header>
    <div className="layout"><aside><div className="side-label">WORKSPACE</div>
      <a className="manual-nav" href="/Corporate_Reverse_Auction_Game_Manual.pdf" target="_blank" rel="noreferrer"><BookOpen size={17} /> Game manual <Download size={14} /></a>
      {tabs.map(([id, label, Icon]: any) => <button key={id} className={tab === id ? 'selected' : ''} onClick={() => setTab(id)}><Icon size={17} />{label}</button>)}
      <div className="side-note"><ShieldCheck size={18} /><span>Private costs and rival bids are protected by server-side access controls.</span></div></aside>
      <main className="content">
        <div className="page-head"><div><div className="eyebrow">{isProf ? 'PROFESSOR CONSOLE' : 'STUDENT WORKSPACE'}</div><h1>{tab === 'overview' ? 'Auction overview' : tab === 'participants' ? 'Registered participants' : 'Results & rankings'}</h1><p className="muted">{session?.title || 'No session has been configured yet.'}</p></div><button className="outline" onClick={() => load()}><RefreshCw size={16} /> Refresh</button></div>
        {offline && <div className="notice warn">Connection problem — retrying automatically. You are still signed in.</div>}
        {msg && <div className="notice" role="status">{msg}</div>}
        {isProf && <div className="panel invite"><b>Student invitation code</b><div className="sessionline"><strong className="invite-code">{invite || 'Loading…'}</strong><button className="outline" onClick={() => { navigator.clipboard?.writeText(invite); setMsg('Invitation code copied.'); }}><Copy size={15} /> Copy</button></div><p className="hint">Share this code and the portal URL with your students. Their registrations will belong only to your workspace.</p></div>}
        {tab === 'overview' && (isProf
          ? <ProfessorOverview students={students} overview={overview} session={session} format={auctionChoice} setFormat={setAuctionChoice} busy={busy} action={action} />
          : <Student session={session} data={workspace} userId={user.id} busy={busy} bid={bid} setBid={setBid} bidError={bidError} setBidError={setBidError} submit={() => action('/bids', { amount: Number(bid) }, true)} liveBid={() => action('/live-bid', { amount: Number(bid) }, true)} accept={() => action('/accept-offer', {}, true)} japaneseDecision={(decision: string) => action('/japanese-decision', { decision }, true)} />)}
        {tab === 'participants' && isProf && <div className="panel"><h3>Registered students ({students.length})</h3><div className="tablewrap"><table><thead><tr><th>Name</th><th>Roll number</th><th>Email</th></tr></thead><tbody>{students.map(s => <tr key={s.id}><td>{s.full_name}</td><td>{s.roll_number}</td><td>{s.email}</td></tr>)}</tbody></table></div></div>}
        {tab === 'results' && <Results data={results} isProfessor={isProf} userId={user.id} />}
        {confirmDelete && <div className="modalback"><div className="modal"><AlertTriangle size={30} /><h2>Delete this entire professor workspace?</h2><p>Signing out will permanently delete your professor account, all student accounts, registrations, sessions, groups, private costs, bids, results and audit records. Every student will need to register again using a new invitation code. If you only want to leave the page, close the tab instead — you stay signed in for 12 hours.</p><div className="actions"><button className="outline" onClick={() => setConfirmDelete(false)}>Cancel</button><button className="danger" onClick={logout}>Delete workspace &amp; sign out</button></div></div></div>}
      </main></div>
    <footer className="site-footer">Created by Gaurav Kumar <span>|</span> Corporate Reverse Auction Portal</footer></div>;
}
createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
