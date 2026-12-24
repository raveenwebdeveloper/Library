import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from './api.ts';
import {
  formatINR,
  type AuditEvent, type Book, type ExpenseRecord, type FeePaymentRecord, type FeeSettings,
  type Feedback, type Fine, type Loan, type MonthlyExpenseTotal, type StockRequest, type StudentFeeRow, type User,
} from './types.ts';

type AppPage =
  | 'books'
  | 'add_book'
  | 'requests'
  | 'orders'
  | 'expenses'
  | 'issue_info'
  | 'expired'
  | 'fees'
  | 'fines'
  | 'students'
  | 'feedback'
  | 'profile'
  | 'reports'
  | 'audit';

const VALID_PAGES: AppPage[] = [
  'books', 'add_book', 'requests', 'orders', 'expenses', 'issue_info', 'expired',
  'fees', 'fines', 'students', 'feedback', 'profile', 'reports', 'audit',
];

function readSavedPage(): AppPage {
  const fromHash = window.location.hash.replace(/^#\/?/, '') as AppPage;
  if (VALID_PAGES.includes(fromHash)) return fromHash;
  const fromStore = window.localStorage.getItem('lib_page') as AppPage;
  if (VALID_PAGES.includes(fromStore)) return fromStore;
  return 'books';
}

function allowedPageForRole(p: AppPage, role: User['role']): AppPage {
  if (role === 'student' && (p === 'add_book' || p === 'orders' || p === 'expenses' || p === 'students' || p === 'reports' || p === 'audit')) {
    return 'books';
  }
  if (role === 'librarian' && (p === 'students' || p === 'reports' || p === 'audit')) {
    return 'books';
  }
  if (role === 'owner' && (p === 'add_book' || p === 'requests')) {
    return 'books';
  }
  return p;
}

function initials(name: string): string {
  const parts = (name || 'U').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'U').slice(0, 2).toUpperCase();
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState<AppPage>(() => readSavedPage());
  const [authMode, setAuthMode] = useState<'login' | 'reset'>('login');
  const [navOpen, setNavOpen] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const notify = useCallback((kind: 'ok' | 'err', text: string) => {
    setToast({ kind, text });
    window.setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshMe = useCallback(async () => {
    const r = await api<{ user: User }>('/auth/me');
    setUser(r.user);
  }, []);

  useEffect(() => {
    api<{ user: User }>('/auth/me')
      .then((r) => {
        setUser(r.user);
        setPage((cur) => allowedPageForRole(cur, r.user.role));
      })
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    const onHash = () => {
      const next = window.location.hash.replace(/^#\/?/, '') as AppPage;
      if (VALID_PAGES.includes(next)) {
        setPage(user ? allowedPageForRole(next, user.role) : next);
      }
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [user]);

  const go = (p: AppPage) => {
    const target = user ? allowedPageForRole(p, user.role) : p;
    setPage(target);
    window.localStorage.setItem('lib_page', target);
    if (window.location.hash !== `#${target}`) {
      window.location.hash = target;
    }
    setNavOpen(false);
  };

  if (loading) return <div style={{ padding: '3rem', textAlign: 'center' }}>Loading LIBRARY…</div>;

  const isStaff = Boolean(user && (user.role === 'owner' || user.role === 'librarian'));
  const isOwner = user?.role === 'owner';

  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setNavOpen(false);
    setAuthMode('login');
    window.localStorage.removeItem('lib_page');
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    setPage('books');
  };

  if (!user) {
    return (
      <LoginView
        mode={authMode}
        onSwitchMode={setAuthMode}
        onAuthed={(u) => {
          const target = allowedPageForRole(readSavedPage(), u.role);
          setUser(u);
          setPage(target);
          window.localStorage.setItem('lib_page', target);
          window.location.hash = target;
        }}
      />
    );
  }

  const hasSidenav = true;

  return (
    <div className="lib-app">
      {/* Exact Bootstrap 3 navbar-inverse (admin/navbar.php) */}
      <nav className="navbar-inv">
        <div className="navbar-left">
          <span className="navbar-brand" onClick={() => go('books')}>LIBRARY</span>
          <button className={`nav-link ${page === 'books' ? 'active' : ''}`} onClick={() => go('books')}>BOOKS</button>
          {isStaff && (
            <>
              <button className={`nav-link ${page === 'orders' ? 'active' : ''}`} onClick={() => go('orders')}>ORDERS</button>
              <button className={`nav-link ${page === 'expenses' ? 'active' : ''}`} onClick={() => go('expenses')}>EXPENSES</button>
            </>
          )}
          <button className={`nav-link ${page === 'fees' ? 'active' : ''}`} onClick={() => go('fees')}>FEES</button>
          <button className={`nav-link ${page === 'fines' ? 'active' : ''}`} onClick={() => go('fines')}>FINES</button>
          <button className={`nav-link ${page === 'feedback' ? 'active' : ''}`} onClick={() => go('feedback')}>FEEDBACK</button>
          {isOwner && (
            <>
              <button className={`nav-link ${page === 'students' ? 'active' : ''}`} onClick={() => go('students')}>STUDENTS</button>
              <button className={`nav-link ${page === 'reports' ? 'active' : ''}`} onClick={() => go('reports')}>REPORTS</button>
              <button className={`nav-link ${page === 'audit' ? 'active' : ''}`} onClick={() => go('audit')}>AUDIT</button>
            </>
          )}
        </div>

        <div className="navbar-right">
          <div className="nav-avatar-wrap" onClick={() => go('profile')} title="Open Profile">
            <span className="nav-avatar-initials">{initials(user.displayName)}</span>
            <span className="nav-avatar-name">{user.displayName}</span>
          </div>
          <button className="nav-link nav-logout" onClick={logout}>LOGOUT</button>
        </div>
      </nav>

      {toast && (
        <div className={`toast-lib ${toast.kind === 'err' ? 'alert-err' : 'alert-ok'}`}>{toast.text}</div>
      )}

      {/* Exact slide-out #mySidenav drawer */}
      {hasSidenav && user && (
        <>
          {navOpen && <div className="sidenav-backdrop" onClick={() => setNavOpen(false)} />}
          <aside className={`sidenav ${navOpen ? 'open' : ''}`}>
            <button className="closebtn" onClick={() => setNavOpen(false)} aria-label="Close menu">&times;</button>
            <div className="sidenav-profile">
              <span className="sidenav-avatar-initials">{initials(user.displayName)}</span>
              <div>Welcome {user.displayName}</div>
            </div>
            <button className={`sidenav-item ${page === 'books' ? 'active' : ''}`} onClick={() => go('books')}>Books</button>
            {user.role === 'librarian' && (
              <button className={`sidenav-item ${page === 'add_book' ? 'active' : ''}`} onClick={() => go('add_book')}>Add Books</button>
            )}
            {user.role !== 'owner' && (
              <button className={`sidenav-item ${page === 'requests' ? 'active' : ''}`} onClick={() => go('requests')}>
                {user.role === 'librarian' ? 'Student Requests' : 'Book Request'}
              </button>
            )}
            {isStaff && (
              <>
                <button className={`sidenav-item ${page === 'orders' ? 'active' : ''}`} onClick={() => go('orders')}>
                  {isOwner ? 'Stock Orders (Librarian)' : 'Order Books (Admin)'}
                </button>
                <button className={`sidenav-item ${page === 'expenses' ? 'active' : ''}`} onClick={() => go('expenses')}>
                  Monthly Expenses
                </button>
              </>
            )}
            <button className={`sidenav-item ${page === 'issue_info' ? 'active' : ''}`} onClick={() => go('issue_info')}>Issue Information</button>
            <button className={`sidenav-item ${page === 'expired' ? 'active' : ''}`} onClick={() => go('expired')}>Expired List</button>
            <button className={`sidenav-item ${page === 'fees' ? 'active' : ''}`} onClick={() => go('fees')}>Fees</button>
            <button className={`sidenav-item ${page === 'fines' ? 'active' : ''}`} onClick={() => go('fines')}>Fines</button>
            {isOwner && (
              <>
                <button className={`sidenav-item ${page === 'students' ? 'active' : ''}`} onClick={() => go('students')}>Student Info</button>
                <button className={`sidenav-item ${page === 'reports' ? 'active' : ''}`} onClick={() => go('reports')}>Reports</button>
                <button className={`sidenav-item ${page === 'audit' ? 'active' : ''}`} onClick={() => go('audit')}>Audit Log</button>
              </>
            )}
          </aside>
        </>
      )}

      <div className={`lib-body page-push ${hasSidenav && navOpen ? 'shifted' : ''}`}>
        {page === 'books' && (
          <BooksView user={user} onOpenNav={() => setNavOpen(true)} onGoAdd={() => go('add_book')} onGoOrders={() => go('orders')} notify={notify} />
        )}
        {user && page === 'add_book' && user.role === 'librarian' && (
          <AddBookView onOpenNav={() => setNavOpen(true)} onDone={() => go('books')} notify={notify} />
        )}
        {user && page === 'requests' && user.role !== 'owner' && (
          <RequestsView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'orders' && isStaff && (
          <StockOrdersView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'expenses' && isStaff && (
          <ExpensesView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'issue_info' && (
          <IssueInfoView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'expired' && (
          <ExpiredView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'fees' && (
          <FeesView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'fines' && (
          <FinesView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'students' && isStaff && (
          <StudentsView isOwner={Boolean(isOwner)} currentUserId={user.id} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'feedback' && (
          <FeedbackView user={user} onOpenNav={() => setNavOpen(true)} notify={notify} />
        )}
        {user && page === 'profile' && (
          <ProfileView user={user} onOpenNav={() => setNavOpen(true)} onLoggedOut={logout} onRefresh={refreshMe} notify={notify} />
        )}
        {user && page === 'reports' && isOwner && (
          <ReportsView onOpenNav={() => setNavOpen(true)} />
        )}
        {user && page === 'audit' && isOwner && (
          <AuditView onOpenNav={() => setNavOpen(true)} />
        )}
      </div>

      <footer className="lib-footer">
        <div className="lib-footer-line" aria-hidden="true" />
        <div className="lib-footer-inner">
          <div className="lib-footer-left">
            <span className="lib-footer-dot" />
            <strong>LIBRARY</strong>
            <span className="lib-footer-sep">•</span>
            <span>© {new Date().getFullYear()} All rights reserved</span>
            <span className="lib-footer-sep">•</span>
            <span>library@gmail.com · +91 8696362498</span>
          </div>
          <div className="lib-credit-pill">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#99f6e4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3l1.9 5.8L20 10.7l-5.8 1.9L12 18.4l-1.9-5.8L4 10.7l6.1-1.9L12 3z"/>
            </svg>
            <span>Design by</span>
            <strong>Raveen Poonia</strong>
          </div>
        </div>
      </footer>
    </div>
  );
}

/* Effective full-screen split-screen Login matching Software style — zero background images */
function LoginView({ mode, onSwitchMode, onAuthed }: {
  mode: 'login' | 'reset';
  onSwitchMode: (m: 'login' | 'reset') => void;
  onAuthed: (u: User) => void;
}) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(''); setMsg(''); setBusy(true);
    try {
      if (mode === 'reset') {
        await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, newPassword: password }) });
        setMsg('Password updated successfully. Please sign in.');
        setToken('');
        setPassword('');
        onSwitchMode('login');
      } else {
        const r = await api<{ user: User }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
        onAuthed(r.user);
      }
    } catch (e) {
      setErr(e instanceof ApiError
        ? (mode === 'reset' ? 'Invalid or expired reset token.' : 'Invalid email or password.')
        : 'Connection failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lib-login-page">
      <section className="lib-login-hero">
        <div className="lib-hero-brand">
          <div className="lib-logo-badge">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
            </svg>
          </div>
          <strong>LIBRARY</strong>
        </div>

        <div>
          <h1>Smart Library &amp; Book Management</h1>
          <p className="lib-hero-lead">
            Manage book catalogs, issue requests, return tracking, automatic INR fines, and member feedback — all from one unified dashboard.
          </p>

          <div className="lib-hero-features">
            <div className="lib-hero-feat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5eead4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>
              </svg>
              <span>Complete Book Catalog &amp; Stock Control</span>
            </div>
            <div className="lib-hero-feat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5eead4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>
              </svg>
              <span>Instant Issue, Return &amp; Overdue Alerts</span>
            </div>
            <div className="lib-hero-feat">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#5eead4" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
              </svg>
              <span>Unified Admin &amp; Student Security (Argon2id)</span>
            </div>
          </div>
        </div>

        <div className="lib-hero-foot">
          Library Hours: 8:00 AM – 8:00 PM (Sunday Off) &nbsp;·&nbsp; PostgreSQL
        </div>
      </section>

      <section className="lib-login-right">
        <form className="lib-login-card" onSubmit={submit}>
          <h2>{mode === 'reset' ? 'Reset Password' : 'Admin / Student Login'}</h2>
          <p className="lib-login-sub">
            {mode === 'reset'
              ? 'Paste your one-time token and choose a new password'
              : 'Sign in to access books, loans, fines, and reports'}
          </p>

          {err && <div className="lib-login-alert err">{err}</div>}
          {msg && <div className="lib-login-alert ok">{msg}</div>}

          {mode === 'reset' ? (
            <div className="lib-lfield">
              <label>One-Time Reset Token</label>
              <div className="lib-linput-wrap">
                <span className="lib-linput-icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4"/></svg>
                </span>
                <input className="lib-linput" type="text" placeholder="Paste reset token" required value={token} onChange={(e) => setToken(e.target.value)} />
              </div>
            </div>
          ) : (
            <div className="lib-lfield">
              <label>Email</label>
              <div className="lib-linput-wrap">
                <span className="lib-linput-icon">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/></svg>
                </span>
                <input className="lib-linput" type="email" placeholder="owner@library.local" required value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
            </div>
          )}

          <div className="lib-lfield">
            <label>{mode === 'reset' ? 'New Password' : 'Password'}</label>
            <div className="lib-linput-wrap">
              <span className="lib-linput-icon">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
              </span>
              <input
                className="lib-linput has-eye"
                type={showPwd ? 'text' : 'password'}
                placeholder={mode === 'reset' ? 'Minimum 8 characters' : '••••••••'}
                minLength={mode === 'reset' ? 8 : undefined}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <button
                type="button"
                className="lib-leye"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? 'Hide password' : 'Show password'}
              >
                {showPwd ? (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                ) : (
                  <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                )}
              </button>
            </div>
          </div>

          <button type="submit" className="lib-login-btn" disabled={busy}>
            {busy ? (mode === 'reset' ? 'Updating…' : 'Logging in…') : (mode === 'reset' ? 'Update Password' : 'Login')}
          </button>

          <div className="lib-forgot-row">
            <button type="button" className="lib-forgot-btn" onClick={() => { setErr(''); setMsg(''); onSwitchMode(mode === 'reset' ? 'login' : 'reset'); }}>
              {mode === 'reset' ? '← Back to Login' : 'Forgot password?'}
            </button>
          </div>
        </form>

        <div className="lib-login-credit-wrap">
          <div className="lib-credit-pill">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#99f6e4" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3l1.9 5.8L20 10.7l-5.8 1.9L12 18.4l-1.9-5.8L4 10.7l6.1-1.9L12 3z"/>
            </svg>
            <span>Design by</span>
            <strong>Raveen Poonia</strong>
          </div>
        </div>
      </section>
    </div>
  );
}

/* Books:
   - Student: Request button only (no Edit/Archive/Restore)
   - Librarian: Add, Edit (price/qty/info), Archive, Restore (NO Request button)
   - Owner/Admin: Read-only inventory view + shortcut to Stock Orders from Librarian */
function BooksView({ user, onOpenNav, onGoAdd, onGoOrders, notify }: {
  user: User;
  onOpenNav: () => void;
  onGoAdd: () => void;
  onGoOrders: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isLibrarian = user.role === 'librarian';
  const isOwner = user.role === 'owner';
  const isStudent = user.role === 'student';
  const isStaff = isLibrarian || isOwner;
  const [books, setBooks] = useState<Book[]>([]);
  const [q, setQ] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [deleteCode, setDeleteCode] = useState('');
  const [editing, setEditing] = useState<Book | null>(null);
  const [editForm, setEditForm] = useState({ title: '', authors: '', edition: '', department: '', totalQty: '0', priceRupees: '0' });
  const [savingEdit, setSavingEdit] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (isStaff) params.set('includeArchived', 'true');
    const r = await api<{ books: Book[] }>(`/books?${params.toString()}`);
    setBooks(r.books);
  }, [q, isStaff]);

  useEffect(() => { load().catch((e) => notify('err', e.message)); }, [load, notify]);

  const archiveByCode = async (e: FormEvent) => {
    e.preventDefault();
    const match = books.find((b) => b.bookCode.toLowerCase() === deleteCode.trim().toLowerCase() && !b.isArchived);
    if (!match) { notify('err', `Book ID "${deleteCode}" not found.`); return; }
    await api(`/books/${match.id}`, { method: 'DELETE' });
    setDeleteCode('');
    notify('ok', `Book ${match.bookCode} archived.`);
    load();
  };

  const openEdit = (b: Book) => {
    setEditing(b);
    setEditForm({
      title: b.title,
      authors: b.authors,
      edition: b.edition,
      department: b.department,
      totalQty: String(b.totalQty),
      priceRupees: String((b.pricePaise ?? 0) / 100),
    });
  };

  const saveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await api(`/books/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          title: editForm.title,
          authors: editForm.authors,
          edition: editForm.edition,
          department: editForm.department,
          totalQty: Number(editForm.totalQty),
          priceRupees: Number(editForm.priceRupees || 0),
        }),
      });
      notify('ok', `Updated "${editForm.title}".`);
      setEditing(null);
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setSavingEdit(false);
    }
  };

  const activeBooks = books.filter((b) => !b.isArchived);
  const totalCopies = activeBooks.reduce((s, b) => s + (b.totalQty ?? 0), 0);
  const availCopies = activeBooks.reduce((s, b) => s + (b.availableQty ?? 0), 0);
  const totalVal = activeBooks.reduce((s, b) => s + (b.totalQty ?? 0) * (b.pricePaise ?? 0), 0);

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>

        {isOwner && (
          <div className="grid-kpi" style={{ marginBottom: 14 }}>
            <div className="kpi"><span>Active Titles</span><strong>{activeBooks.length}</strong></div>
            <div className="kpi"><span>Total Copies</span><strong>{totalCopies}</strong></div>
            <div className="kpi"><span>Available</span><strong>{availCopies}</strong></div>
            <div className="kpi"><span>Inventory Value</span><strong>{formatINR(totalVal)}</strong></div>
          </div>
        )}

        <div className="srch-bar">
          <form className="srch-group" onSubmit={(e) => { e.preventDefault(); setQ(searchInput); }}>
            <input placeholder="search books.." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
            <button type="submit" className="srch-btn">Search</button>
          </form>
          {q && (
            <button type="button" className="btn sm outline" onClick={() => { setSearchInput(''); setQ(''); }}>Clear</button>
          )}
          {isLibrarian && (
            <>
              <form className="srch-group" onSubmit={archiveByCode}>
                <input placeholder="Enter Book ID" value={deleteCode} onChange={(e) => setDeleteCode(e.target.value)} />
                <button type="submit" className="srch-btn">Archive</button>
              </form>
              <button type="button" className="btn sm success" onClick={onGoAdd}>+ Add Books</button>
              <button type="button" className="btn sm outline" onClick={onGoOrders}>Order Stock</button>
            </>
          )}
          {isOwner && (
            <button type="button" className="btn sm" onClick={onGoOrders}>View Librarian Orders</button>
          )}
        </div>

        <h2 style={{ margin: '6px 0 8px' }}>List Of Books</h2>
        {isStudent && (
          <div className="alert-ok" style={{ fontSize: 12.5 }}>
            Notice: Late return fine is <strong>₹10 / day</strong> after the due date. If a book is damaged or lost, the <strong>book price</strong> shown below must be paid.
          </div>
        )}
        <div className="table-wrap">
          <table className="bs-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Book-Name</th>
                <th>Authors Name</th>
                <th>Edition</th>
                <th>Price (₹)</th>
                <th>Status</th>
                <th>Quantity</th>
                <th>Department</th>
                {!isOwner && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {books.map((b) => (
                <tr key={b.id}>
                  <td>{b.bookCode}</td>
                  <td><strong>{b.title}</strong></td>
                  <td>{b.authors}</td>
                  <td>{b.edition}</td>
                  <td><strong>{formatINR(b.pricePaise ?? 0)}</strong></td>
                  <td>{b.isArchived ? <span className="badge gray">Archived</span> : b.availableQty > 0 ? <span className="badge green">Available</span> : <span className="badge red">Out</span>}</td>
                  <td>{b.availableQty} / {b.totalQty}</td>
                  <td>{b.department}</td>
                  {!isOwner && (
                    <td>
                      <div className="row" style={{ gap: 5 }}>
                        {isStudent && !b.isArchived && b.availableQty > 0 && (
                          <button className="btn sm" onClick={async () => {
                            try { await api('/loans/request', { method: 'POST', body: JSON.stringify({ bookId: b.id }) }); notify('ok', 'Book request sent to Librarian.'); }
                            catch (err) { notify('err', (err as Error).message); }
                          }}>Request</button>
                        )}
                        {isLibrarian && (
                          <>
                            <button className="btn sm outline" onClick={() => openEdit(b)}>Edit</button>
                            {b.isArchived ? (
                              <button className="btn sm success" onClick={async () => {
                                await api(`/books/${b.id}/restore`, { method: 'POST' });
                                notify('ok', `${b.title} restored.`);
                                load();
                              }}>Restore</button>
                            ) : (
                              <button className="btn sm danger" onClick={async () => {
                                await api(`/books/${b.id}`, { method: 'DELETE' });
                                notify('ok', `${b.title} archived.`);
                                load();
                              }}>Archive</button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {!books.length && <tr><td colSpan={isOwner ? 8 : 9} style={{ textAlign: 'center', padding: 20 }}>Sorry! No book found. Try searching again.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {editing && (
        <div className="lib-modal-bg">
          <form className="lib-modal-box" onSubmit={saveEdit}>
            <h3>Edit Book — {editing.bookCode}</h3>
            <p className="lib-modal-sub">Update book details, total quantity, or price (₹).</p>
            <label className="field">Book Name<input required value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} /></label>
            <label className="field">Authors Name<input required value={editForm.authors} onChange={(e) => setEditForm({ ...editForm, authors: e.target.value })} /></label>
            <div className="form-grid">
              <label className="field">Edition<input required value={editForm.edition} onChange={(e) => setEditForm({ ...editForm, edition: e.target.value })} /></label>
              <label className="field">Department<input required value={editForm.department} onChange={(e) => setEditForm({ ...editForm, department: e.target.value })} /></label>
              <label className="field">Total Quantity<input type="number" min={0} required value={editForm.totalQty} onChange={(e) => setEditForm({ ...editForm, totalQty: e.target.value })} /></label>
              <label className="field">Price (₹)<input type="number" min={0} step="1" required value={editForm.priceRupees} onChange={(e) => setEditForm({ ...editForm, priceRupees: e.target.value })} /></label>
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn outline" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn" disabled={savingEdit}>{savingEdit ? 'Saving…' : 'Save Changes'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* Librarian -> Admin Book Stock Orders
   - Librarian requests books (existing or new) with qty needed
   - Admin sees all Librarian requests and sends exact qty (can be less/equal/more than requested!) + unit price per book */
function StockOrdersView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isOwner = user.role === 'owner';
  const [requests, setRequests] = useState<StockRequest[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBookId, setSelectedBookId] = useState('');
  const [bookCode, setBookCode] = useState('');
  const [bookTitle, setBookTitle] = useState('');
  const [authors, setAuthors] = useState('');
  const [edition, setEdition] = useState('1st');
  const [department, setDepartment] = useState('General');
  const [requestedQty, setRequestedQty] = useState('5');
  const [requestNote, setRequestNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Admin fulfill modal
  const [fulfilling, setFulfilling] = useState<StockRequest | null>(null);
  const [sentQty, setSentQty] = useState('');
  const [unitPrice, setUnitPrice] = useState('');
  const [sendCode, setSendCode] = useState('');
  const [adminNote, setAdminNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [sr, br] = await Promise.all([
      api<{ requests: StockRequest[] }>('/stock-requests'),
      api<{ books: Book[] }>('/books?includeArchived=true'),
    ]);
    setRequests(sr.requests);
    setBooks(br.books);
  }, []);

  useEffect(() => { load().catch((e) => notify('err', (e as Error).message)); }, [load, notify]);

  const submitOrder = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/stock-requests', {
        method: 'POST',
        body: JSON.stringify(
          selectedBookId
            ? { bookId: selectedBookId, requestedQty: Number(requestedQty), requestNote }
            : { bookCode, bookTitle, authors, edition, department, requestedQty: Number(requestedQty), requestNote },
        ),
      });
      notify('ok', 'Book stock request sent to Admin!');
      setSelectedBookId(''); setBookCode(''); setBookTitle(''); setAuthors(''); setEdition('1st'); setDepartment('General'); setRequestedQty('5'); setRequestNote('');
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const openFulfill = (r: StockRequest) => {
    setFulfilling(r);
    setSentQty(String(r.requestedQty));
    const existing = r.bookId ? books.find((b) => b.id === r.bookId) : null;
    setUnitPrice(existing && existing.pricePaise ? String(existing.pricePaise / 100) : '');
    setSendCode(r.bookCode || '');
    setAdminNote('');
  };

  const confirmFulfill = async (e: FormEvent) => {
    e.preventDefault();
    if (!fulfilling) return;
    setBusy(true);
    try {
      await api(`/stock-requests/${fulfilling.id}/fulfill`, {
        method: 'POST',
        body: JSON.stringify({
          sentQty: Number(sentQty),
          unitPriceRupees: Number(unitPrice || 0),
          bookCode: sendCode || undefined,
          adminNote,
        }),
      });
      notify('ok', `Sent ${sentQty} copy/copies of "${fulfilling.bookTitle}" @ ₹${unitPrice || 0} each. Added to Library stock!`);
      setFulfilling(null);
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const pendingCount = requests.filter((r) => r.status === 'pending').length;
  const sentCount = requests.filter((r) => r.status === 'sent').length;
  const totalBooksSent = requests.reduce((s, r) => s + (r.sentQty ?? 0), 0);
  const totalShipmentValue = requests.reduce((s, r) => s + (r.sentQty ?? 0) * (r.unitPricePaise ?? 0), 0);

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
        <h2 style={{ margin: '6px 0 14px' }}>
          {isOwner ? 'Librarian Stock Orders' : 'Order Books from Admin'}
        </h2>

        <div className="grid-kpi">
          <div className="kpi"><span>Pending Orders</span><strong>{pendingCount}</strong></div>
          <div className="kpi"><span>Fulfilled Orders</span><strong>{sentCount}</strong></div>
          <div className="kpi"><span>Total Books Sent</span><strong>{totalBooksSent}</strong></div>
          <div className="kpi"><span>Total Value</span><strong>{formatINR(totalShipmentValue)}</strong></div>
        </div>

        {/* Librarian Order Form */}
        {!isOwner && (
          <form className="panel-card" onSubmit={submitOrder}>
            <h3 style={{ margin: '0 0 12px', color: 'var(--teal-900)', fontSize: 16 }}>Send Book Requirement to Admin</h3>
            <div className="form-grid">
              <label className="field">Select Existing Book (or New)
                <select value={selectedBookId} onChange={(e) => setSelectedBookId(e.target.value)}>
                  <option value="">-- Request New Book --</option>
                  {books.map((b) => <option key={b.id} value={b.id}>{b.bookCode} · {b.title} (Stock: {b.totalQty})</option>)}
                </select>
              </label>
              <label className="field">Quantity Needed
                <input type="number" min={1} max={1000} required value={requestedQty} onChange={(e) => setRequestedQty(e.target.value)} />
              </label>
              {!selectedBookId && (
                <>
                  <label className="field">Book ID / Code<input value={bookCode} onChange={(e) => setBookCode(e.target.value)} /></label>
                  <label className="field">Book Name<input required value={bookTitle} onChange={(e) => setBookTitle(e.target.value)} /></label>
                  <label className="field">Author<input value={authors} onChange={(e) => setAuthors(e.target.value)} /></label>
                  <label className="field">Edition<input value={edition} onChange={(e) => setEdition(e.target.value)} /></label>
                  <label className="field">Department<input value={department} onChange={(e) => setDepartment(e.target.value)} /></label>
                </>
              )}
              <label className="field">Note for Admin<input value={requestNote} onChange={(e) => setRequestNote(e.target.value)} /></label>
            </div>
            <button className="btn" disabled={submitting}>{submitting ? 'Sending…' : 'Send Request to Admin'}</button>
          </form>
        )}

        <div className="table-wrap">
          <table className="bs-table">
            <thead>
              <tr>
                <th>Book</th>
                <th>Requested By</th>
                <th>Requested Qty</th>
                <th>Admin Sent Qty</th>
                <th>Price / Book (₹)</th>
                <th>Status</th>
                <th>Notes</th>
                {isOwner && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>
                    <strong>{r.bookTitle}</strong>
                    <div style={{ fontSize: 12, color: 'var(--muted)' }}>{r.bookCode || 'NEW'} · {r.authors}</div>
                  </td>
                  <td>{r.requestedByName}<div style={{ fontSize: 11.5, color: 'var(--muted)' }}>{new Date(r.createdAt).toLocaleDateString('en-IN')}</div></td>
                  <td><strong>{r.requestedQty}</strong></td>
                  <td>
                    {r.status === 'sent' ? (
                      <div>
                        <strong>{r.sentQty}</strong>
                        {r.sentQty !== null && r.sentQty !== r.requestedQty && (
                          <div style={{ fontSize: 11, color: r.sentQty < r.requestedQty ? 'var(--warn-ink)' : 'var(--ok-ink)', fontWeight: 700 }}>
                            {r.sentQty < r.requestedQty ? `${r.requestedQty - r.sentQty} less` : `+${r.sentQty - r.requestedQty} extra`}
                          </div>
                        )}
                      </div>
                    ) : '—'}
                  </td>
                  <td>{r.unitPricePaise !== null && r.status === 'sent' ? formatINR(r.unitPricePaise) : '—'}</td>
                  <td>
                    <span className={`badge ${r.status === 'sent' ? 'green' : r.status === 'rejected' ? 'red' : 'yellow'}`}>
                      {r.status === 'sent' ? 'Sent' : r.status === 'rejected' ? 'Rejected' : 'Pending'}
                    </span>
                  </td>
                  <td style={{ fontSize: 12.5 }}>
                    {r.requestNote && <div><strong>Lib:</strong> {r.requestNote}</div>}
                    {r.adminNote && <div style={{ color: 'var(--teal-800)' }}><strong>Admin:</strong> {r.adminNote}</div>}
                    {!r.requestNote && !r.adminNote && '—'}
                  </td>
                  {isOwner && (
                    <td>
                      {r.status === 'pending' ? (
                        <div className="row" style={{ gap: 5 }}>
                          <button className="btn sm success" onClick={() => openFulfill(r)}>Send Books</button>
                          <button className="btn sm danger" onClick={async () => {
                            if (!window.confirm(`Reject order for "${r.bookTitle}"?`)) return;
                            await api(`/stock-requests/${r.id}/reject`, { method: 'POST', body: '{}' });
                            notify('ok', 'Order rejected.');
                            load();
                          }}>Reject</button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                          {r.respondedAt ? new Date(r.respondedAt).toLocaleDateString('en-IN') : 'Done'}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!requests.length && <tr><td colSpan={isOwner ? 8 : 7} style={{ textAlign: 'center', padding: 18 }}>No stock orders yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {fulfilling && (
        <div className="lib-modal-bg">
          <form className="lib-modal-box" onSubmit={confirmFulfill}>
            <h3>Send Books to Library</h3>
            <p className="lib-modal-sub">
              <strong>{fulfilling.bookTitle}</strong> · Librarian requested <strong>{fulfilling.requestedQty}</strong> copy/copies.
            </p>
            {!fulfilling.bookId && (
              <label className="field">Book ID / Code<input required value={sendCode} onChange={(e) => setSendCode(e.target.value)} /></label>
            )}
            <div className="form-grid">
              <label className="field">Quantity Sent
                <input type="number" min={1} max={10000} required value={sentQty} onChange={(e) => setSentQty(e.target.value)} />
              </label>
              <label className="field">Price per 1 Book (₹)
                <input type="number" min={0} step="1" required value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} />
              </label>
            </div>
            {sentQty && Number(sentQty) > 0 && (
              <div className="alert-ok" style={{ fontSize: 12.5 }}>
                Sending <strong>{sentQty}</strong> (requested {fulfilling.requestedQty})
                {Number(sentQty) < fulfilling.requestedQty && ` — ${fulfilling.requestedQty - Number(sentQty)} fewer`}
                {Number(sentQty) > fulfilling.requestedQty && ` — +${Number(sentQty) - fulfilling.requestedQty} extra`}
                {' · '}Total: <strong>{formatINR(Number(sentQty) * Number(unitPrice || 0) * 100)}</strong>
              </div>
            )}
            <label className="field">Note for Librarian<input value={adminNote} onChange={(e) => setAdminNote(e.target.value)} /></label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn outline" onClick={() => setFulfilling(null)}>Cancel</button>
              <button type="submit" className="btn success" disabled={busy}>{busy ? 'Sending…' : 'Confirm & Add Stock'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* Add New Books with Book Price (₹) */
function AddBookView({ onOpenNav, onDone, notify }: {
  onOpenNav: () => void;
  onDone: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const [form, setForm] = useState({ bookCode: '', title: '', authors: '', edition: '', department: '', totalQty: '1', priceRupees: '' });
  const [busy, setBusy] = useState(false);

  return (
    <div className="add-bg">
      <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      <h2 className="add-title">Add New Books</h2>
      <form className="add-form-box" onSubmit={async (e) => {
        e.preventDefault(); setBusy(true);
        try {
          await api('/books', {
            method: 'POST',
            body: JSON.stringify({
              ...form,
              totalQty: Number(form.totalQty),
              priceRupees: Number(form.priceRupees || 0),
            }),
          });
          notify('ok', 'Book Added Successfully.');
          setForm({ bookCode: '', title: '', authors: '', edition: '', department: '', totalQty: '1', priceRupees: '' });
          onDone();
        } catch (err) {
          notify('err', (err as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <input className="add-input" placeholder="Book ID" required value={form.bookCode} onChange={(e) => setForm({ ...form, bookCode: e.target.value })} />
        <input className="add-input" placeholder="Book Name" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        <input className="add-input" placeholder="Authors Name" required value={form.authors} onChange={(e) => setForm({ ...form, authors: e.target.value })} />
        <input className="add-input" placeholder="Edition" required value={form.edition} onChange={(e) => setForm({ ...form, edition: e.target.value })} />
        <input className="add-input" placeholder="Book Price (₹)" type="number" min={0} step="1" required value={form.priceRupees} onChange={(e) => setForm({ ...form, priceRupees: e.target.value })} />
        <input className="add-input" placeholder="Quantity" type="number" min={0} required value={form.totalQty} onChange={(e) => setForm({ ...form, totalQty: e.target.value })} />
        <input className="add-input" placeholder="Department" required value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} />
        <button className="btn-default-leg" disabled={busy}>{busy ? 'Adding…' : 'ADD BOOK'}</button>
      </form>
    </div>
  );
}

/* Book Requests with Approve Date-Range Modal (Issue Date → Return Due Date, ₹10/day fine notice) */
function RequestsView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  const [loans, setLoans] = useState<Loan[]>([]);
  const [approving, setApproving] = useState<Loan | null>(null);
  const todayStr = new Date().toISOString().slice(0, 10);
  const plus14Str = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10);
  const [issueDate, setIssueDate] = useState(todayStr);
  const [dueDate, setDueDate] = useState(plus14Str);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ loans: Loan[] }>('/loans?status=requested');
    setLoans(r.loans);
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const openApprove = (l: Loan) => {
    setApproving(l);
    setIssueDate(todayStr);
    setDueDate(plus14Str);
  };

  const confirmApprove = async (e: FormEvent) => {
    e.preventDefault();
    if (!approving) return;
    if (dueDate < issueDate) {
      notify('err', 'Return date must be on or after the issue date.');
      return;
    }
    setBusy(true);
    try {
      await api(`/loans/${approving.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ issueDate, dueDate }),
      });
      notify('ok', `Approved "${approving.bookTitle}" from ${issueDate} to ${dueDate}.`);
      setApproving(null);
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reject = async (id: string) => {
    try { await api(`/loans/${id}/reject`, { method: 'POST', body: '{}' }); notify('ok', 'Rejected.'); load(); }
    catch (e) { notify('err', (e as Error).message); }
  };

  return (
    <div className="overlay-bg-books">
      <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      <div className="overlay-box">
        <h3>Request of Book</h3>
        {!loans.length ? (
          <h4 className="empty-msg">There&apos;s no pending request.</h4>
        ) : (
          <div className="scroll-box">
            <table className="bs-table">
              <thead>
                <tr>
                  {isStaff && <th>Member</th>}
                  <th>BID</th>
                  <th>Book Name</th>
                  <th>Price (₹)</th>
                  <th>Status</th>
                  <th>Requested</th>
                  {isStaff && <th>Action</th>}
                </tr>
              </thead>
              <tbody>
                {loans.map((l) => (
                  <tr key={l.id}>
                    {isStaff && <td>{l.memberName} ({l.memberEmail})</td>}
                    <td>{l.bookCode}</td>
                    <td><strong>{l.bookTitle}</strong></td>
                    <td>{formatINR(l.bookPricePaise ?? 0)}</td>
                    <td><span className="badge yellow">Pending</span></td>
                    <td>{new Date(l.requestedAt).toLocaleDateString('en-IN')}</td>
                    {isStaff && (
                      <td>
                        <div className="row">
                          <button className="btn sm success" onClick={() => openApprove(l)}>Approve</button>
                          <button className="btn sm danger" onClick={() => reject(l.id)}>Reject</button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {approving && (
        <div className="lib-modal-bg">
          <form className="lib-modal-box" onSubmit={confirmApprove}>
            <h3>Approve Book Request</h3>
            <p className="lib-modal-sub">
              <strong>{approving.bookTitle}</strong> ({approving.bookCode}) for <strong>{approving.memberName}</strong>
              <br />Book Price: <strong>{formatINR(approving.bookPricePaise ?? 0)}</strong>
            </p>
            <label className="field">Issue Date (From)
              <input type="date" required value={issueDate} onChange={(e) => setIssueDate(e.target.value)} />
            </label>
            <label className="field">Return Due Date (To)
              <input type="date" required min={issueDate} value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
            <div className="alert-err" style={{ fontSize: 12.5 }}>
              Late return fine: <strong>₹10 per day</strong> will apply automatically after <strong>{dueDate}</strong>. If damaged/lost, book price ({formatINR(approving.bookPricePaise ?? 0)}) applies.
            </div>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn outline" onClick={() => setApproving(null)}>Cancel</button>
              <button type="submit" className="btn success" disabled={busy}>{busy ? 'Approving…' : 'Confirm & Issue'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* Borrowed Books History: shows Issued, Returned (with exact returned date!), and Damaged + live ₹10/day fine */
function IssueInfoView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  const [loans, setLoans] = useState<Loan[]>([]);
  const [filter, setFilter] = useState<'all' | 'issued' | 'returned' | 'damaged'>('all');
  const [damaging, setDamaging] = useState<Loan | null>(null);
  const [damageRupees, setDamageRupees] = useState('');
  const [damageNote, setDamageNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ loans: Loan[] }>('/loans');
    setLoans(r.loans.filter((l) => l.status === 'issued' || l.status === 'returned' || l.status === 'damaged'));
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const markReturn = async (id: string) => {
    try {
      const r = await api<{ finePaise?: number; overdueDays?: number }>(`/loans/${id}/return`, { method: 'POST', body: '{}' });
      notify('ok', 'Book returned.' + (r.finePaise ? ` Late Fine (${r.overdueDays}d × ₹10): ${formatINR(r.finePaise)}` : ''));
      load();
    } catch (e) { notify('err', (e as Error).message); }
  };

  const openDamage = (l: Loan) => {
    setDamaging(l);
    setDamageRupees(String((l.bookPricePaise ?? 0) / 100));
    setDamageNote('');
  };

  const confirmDamage = async (e: FormEvent) => {
    e.preventDefault();
    if (!damaging) return;
    setBusy(true);
    try {
      const r = await api<{ damageAmountPaise: number; lateFinePaise: number }>(`/loans/${damaging.id}/damage`, {
        method: 'POST',
        body: JSON.stringify({ damageAmountRupees: Number(damageRupees || 0), note: damageNote || 'Damaged book returned' }),
      });
      notify('ok', `Marked Damaged · Charge: ${formatINR(r.damageAmountPaise)}${r.lateFinePaise ? ` + Late Fine: ${formatINR(r.lateFinePaise)}` : ''}. Removed 1 copy from total stock.`);
      setDamaging(null);
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const issuedCount = loans.filter((l) => l.status === 'issued').length;
  const returnedCount = loans.filter((l) => l.status === 'returned').length;
  const damagedCount = loans.filter((l) => l.status === 'damaged').length;
  const shown = loans.filter((l) => (filter === 'all' ? true : l.status === filter));

  return (
    <div className="overlay-bg-books">
      <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      <div className="overlay-box">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <h3 style={{ margin: 0 }}>Information of Borrowed Books</h3>
          <div className="row" style={{ gap: 6 }}>
            <button className={`btn sm ${filter === 'all' ? '' : 'outline'}`} onClick={() => setFilter('all')}>All ({loans.length})</button>
            <button className={`btn sm ${filter === 'issued' ? '' : 'outline'}`} onClick={() => setFilter('issued')}>Issued ({issuedCount})</button>
            <button className={`btn sm ${filter === 'returned' ? 'success' : 'outline'}`} onClick={() => setFilter('returned')}>Returned ({returnedCount})</button>
            <button className={`btn sm ${filter === 'damaged' ? 'danger' : 'outline'}`} onClick={() => setFilter('damaged')}>Damaged ({damagedCount})</button>
          </div>
        </div>
        {!isStaff && (
          <div className="alert-ok" style={{ fontSize: 12.5 }}>
            Return by the due date to avoid <strong>₹10/day automatic late fine</strong>. If a book is damaged or lost, its <strong>book price</strong> must be paid.
          </div>
        )}
        <div className="scroll-box">
          <table className="bs-table">
            <thead>
              <tr>
                {isStaff && <th>Member</th>}
                <th>BID</th>
                <th>Book Name</th>
                <th>Price (₹)</th>
                <th>Issue Date</th>
                <th>Return Due</th>
                <th>Returned Date</th>
                <th>Status / Fine</th>
                {isStaff && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id}>
                  {isStaff && <td>{l.memberName}</td>}
                  <td>{l.bookCode}</td>
                  <td>
                    <strong>{l.bookTitle}</strong>
                    {l.status === 'damaged' && l.damageNote && (
                      <div style={{ fontSize: 11.5, color: 'var(--err-ink)' }}>{l.damageNote}</div>
                    )}
                  </td>
                  <td>{formatINR(l.bookPricePaise ?? 0)}</td>
                  <td>{l.issueDate ?? '—'}</td>
                  <td>{l.dueDate ?? '—'}</td>
                  <td>
                    {l.returnedAt ? (
                      <strong>{new Date(l.returnedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</strong>
                    ) : '—'}
                  </td>
                  <td>
                    {l.status === 'returned' ? (
                      <div>
                        <span className="tag-returned">RETURNED</span>
                        {(l.finePaise ?? 0) > 0 && (
                          <div style={{ fontSize: 11.5, color: 'var(--err-ink)', fontWeight: 700, marginTop: 3 }}>
                            Fine: {formatINR(l.finePaise ?? 0)}
                          </div>
                        )}
                      </div>
                    ) : l.status === 'damaged' ? (
                      <div>
                        <span className="badge red">DAMAGED</span>
                        {(l.finePaise ?? 0) > 0 && (
                          <div style={{ fontSize: 11.5, color: 'var(--err-ink)', fontWeight: 700, marginTop: 3 }}>
                            Charge: {formatINR(l.finePaise ?? 0)}
                          </div>
                        )}
                      </div>
                    ) : l.isOverdue ? (
                      <div>
                        <span className="tag-expired">EXPIRED · {l.overdueDays}d late</span>
                        <div style={{ fontSize: 12, color: 'var(--err-ink)', fontWeight: 700, marginTop: 3 }}>
                          Fine: {formatINR(l.accruedFinePaise ?? l.overdueDays * 1000)} (₹10/day)
                        </div>
                      </div>
                    ) : (
                      <span className="badge blue">Issued</span>
                    )}
                  </td>
                  {isStaff && (
                    <td>
                      {l.status === 'issued' ? (
                        <div className="row" style={{ gap: 5 }}>
                          <button className="btn sm success" onClick={() => markReturn(l.id)}>Return</button>
                          <button className="btn sm danger" onClick={() => openDamage(l)}>Damaged</button>
                        </div>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--muted)' }}>Done</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={isStaff ? 9 : 7} style={{ textAlign: 'center', padding: 18 }}>No borrowed book records found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {damaging && (
        <div className="lib-modal-bg">
          <form className="lib-modal-box danger-top" onSubmit={confirmDamage}>
            <h3>Mark Book as Damaged / Lost</h3>
            <p className="lib-modal-sub">
              <strong>{damaging.bookTitle}</strong> ({damaging.bookCode}) — {damaging.memberName}
              <br />1 copy will be <strong>permanently removed</strong> from total library stock.
            </p>
            <label className="field">Damage Charge (₹) — Book Price: {formatINR(damaging.bookPricePaise ?? 0)}
              <input type="number" min={0} step="1" required value={damageRupees} onChange={(e) => setDamageRupees(e.target.value)} />
            </label>
            <label className="field">Damage Reason / Note
              <input value={damageNote} onChange={(e) => setDamageNote(e.target.value)} />
            </label>
            {damaging.isOverdue && (
              <div className="alert-err" style={{ fontSize: 12.5 }}>
                Plus overdue late fine: <strong>{damaging.overdueDays} day(s) × ₹10 = {formatINR(damaging.accruedFinePaise)}</strong>
              </div>
            )}
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn outline" onClick={() => setDamaging(null)}>Cancel</button>
              <button type="submit" className="btn danger" disabled={busy}>{busy ? 'Saving…' : 'Confirm Damaged & Deduct Stock'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* Expired / Returned / Damaged List */
function ExpiredView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  const [filter, setFilter] = useState<'all' | 'returned' | 'overdue' | 'damaged'>('all');
  const [loans, setLoans] = useState<Loan[]>([]);

  const load = useCallback(async () => {
    const r = await api<{ loans: Loan[] }>('/loans');
    setLoans(r.loans.filter((l) => l.status === 'returned' || l.status === 'damaged' || l.isOverdue));
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const shown = loans.filter((l) => {
    if (filter === 'returned') return l.status === 'returned';
    if (filter === 'overdue') return l.isOverdue;
    if (filter === 'damaged') return l.status === 'damaged';
    return true;
  });

  return (
    <div className="overlay-bg-books">
      <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      <div className="overlay-box">
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 18 }}>
          <div className="row">
            <button className="btn-returned-leg" onClick={() => setFilter('returned')}>RETURNED</button>
            <button className="btn-expired-leg" onClick={() => setFilter('overdue')}>EXPIRED</button>
            <button className="btn sm warn" onClick={() => setFilter('damaged')}>DAMAGED</button>
            <button className="btn sm outline" onClick={() => setFilter('all')}>ALL ({loans.length})</button>
          </div>
          <h3 style={{ margin: 0 }}>Expired, Returned &amp; Damaged</h3>
        </div>

        <div className="scroll-box">
          <table className="bs-table">
            <thead>
              <tr>
                {isStaff && <th>Member</th>}
                <th>BID</th>
                <th>Book Name</th>
                <th>Status</th>
                <th>Issue Date</th>
                <th>Return Due</th>
                <th>Returned Date</th>
                <th>Fine / Charge</th>
                {isStaff && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((l) => (
                <tr key={l.id}>
                  {isStaff && <td>{l.memberName}</td>}
                  <td>{l.bookCode}</td>
                  <td>
                    <strong>{l.bookTitle}</strong>
                    {l.status === 'damaged' && l.damageNote && (
                      <div style={{ fontSize: 11.5, color: 'var(--err-ink)' }}>{l.damageNote}</div>
                    )}
                  </td>
                  <td>
                    {l.status === 'returned' ? <span className="tag-returned">RETURNED</span>
                      : l.status === 'damaged' ? <span className="badge red">DAMAGED</span>
                        : <span className="tag-expired">EXPIRED · {l.overdueDays}d</span>}
                  </td>
                  <td>{l.issueDate ?? '—'}</td>
                  <td>{l.dueDate ?? '—'}</td>
                  <td>
                    {l.returnedAt ? (
                      <strong>{new Date(l.returnedAt).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}</strong>
                    ) : '—'}
                  </td>
                  <td>
                    {l.isOverdue
                      ? <span style={{ color: 'var(--err-ink)', fontWeight: 700 }}>{formatINR(l.accruedFinePaise)}</span>
                      : l.finePaise ? formatINR(l.finePaise) : '₹0.00'}
                  </td>
                  {isStaff && (
                    <td>
                      {l.isOverdue && (
                        <button className="btn sm success" onClick={async () => {
                          await api(`/loans/${l.id}/return`, { method: 'POST', body: '{}' });
                          notify('ok', 'Returned & fine calculated.');
                          load();
                        }}>Mark Returned</button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!shown.length && <tr><td colSpan={isStaff ? 9 : 7} style={{ textAlign: 'center', padding: 18 }}>No records found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* Fines List: shows both Late Fee (₹10/day) and Damaged Book charges */
function FinesView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  const [fines, setFines] = useState<Fine[]>([]);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    const r = await api<{ fines: Fine[] }>('/fines');
    setFines(r.fines);
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const settle = async (id: string, action: 'paid' | 'waived', method: string) => {
    await api(`/fines/${id}/pay`, { method: 'PATCH', body: JSON.stringify({ action, method }) });
    notify('ok', `Fine ${action}.`);
    load();
  };

  const filtered = fines.filter((f) =>
    `${f.memberName} ${f.bookCode} ${f.bookTitle} ${f.fineType ?? ''} ${f.note ?? ''}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>

        <div className="srch-bar">
          <div className="srch-group">
            <input placeholder="Student or book.." value={search} onChange={(e) => setSearch(e.target.value)} />
            <span className="srch-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>Search</span>
          </div>
        </div>

        <h2 style={{ margin: '6px 0 8px' }}>List Of Fines &amp; Damage Charges (INR)</h2>
        <div className="alert-ok" style={{ fontSize: 12.5 }}>
          Late return rate: <strong>₹10 / day</strong>. Damaged/lost book charges are billed at the book&apos;s price and removed from library stock.
        </div>
        <div className="table-wrap">
          <table className="bs-table">
            <thead>
              <tr>
                <th>Bid</th>
                <th>Book</th>
                {isStaff && <th>Member</th>}
                <th>Type</th>
                <th>Days / Note</th>
                <th>Amount (₹)</th>
                <th>Status</th>
                <th>Method</th>
                {isStaff && <th>Action</th>}
              </tr>
            </thead>
            <tbody>
              {filtered.map((f) => (
                <tr key={f.id}>
                  <td>{f.bookCode}</td>
                  <td><strong>{f.bookTitle}</strong></td>
                  {isStaff && <td>{f.memberName}</td>}
                  <td>
                    <span className={`badge ${f.fineType === 'damage' ? 'red' : 'yellow'}`}>
                      {f.fineType === 'damage' ? 'Damaged' : 'Late (₹10/d)'}
                    </span>
                  </td>
                  <td>{f.fineType === 'damage' ? (f.note || 'Damaged book') : `${f.overdueDays} day(s)`}</td>
                  <td><strong>{formatINR(f.amountPaise)}</strong></td>
                  <td><span className={`badge ${f.status === 'paid' ? 'green' : f.status === 'waived' ? 'gray' : 'red'}`}>{f.status}</span></td>
                  <td>{f.paidMethod ?? '—'}</td>
                  {isStaff && (
                    <td>
                      {f.status === 'unpaid' && (
                        <div className="row">
                          <button className="btn sm success" onClick={() => settle(f.id, 'paid', 'cash')}>Cash</button>
                          <button className="btn sm" onClick={() => settle(f.id, 'paid', 'upi')}>Online</button>
                          <button className="btn sm outline" onClick={() => settle(f.id, 'waived', 'waiver')}>Waive</button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!filtered.length && <tr><td colSpan={isStaff ? 9 : 7} style={{ textAlign: 'center', padding: 18 }}>No fines found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* Exact admin/student.php + Owner full profile creation, disable/enable, and delete */
function StudentsView({ isOwner, currentUserId, onOpenNav, notify }: {
  isOwner: boolean;
  currentUserId: string;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const [users, setUsers] = useState<User[]>([]);
  const [search, setSearch] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [form, setForm] = useState({
    displayName: '',
    email: '',
    password: '',
    role: 'student',
    rollNo: '',
    department: '',
    phone: '',
    joiningDate: new Date().toISOString().slice(0, 10),
  });

  const load = useCallback(async () => {
    if (!isOwner) return;
    const r = await api<{ users: User[] }>('/admin/users');
    setUsers(r.users);
  }, [isOwner]);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const filtered = users.filter((u) =>
    `${u.displayName} ${u.email} ${u.role} ${u.rollNo ?? ''} ${u.department ?? ''} ${u.phone ?? ''}`.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>

        <div className="srch-bar">
          <div className="srch-group">
            <input placeholder="Search name, email, roll.." value={search} onChange={(e) => setSearch(e.target.value)} />
            <span className="srch-btn" style={{ display: 'inline-flex', alignItems: 'center' }}>Search</span>
          </div>
        </div>

        <h2 style={{ margin: '6px 0 14px' }}>List Of Students &amp; Staff</h2>

        {!isOwner ? (
          <div className="alert-err">Only Owner can view and manage full user directory.</div>
        ) : (
          <>
            <form className="panel-card" onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api('/admin/users', {
                  method: 'POST',
                  body: JSON.stringify({
                    displayName: form.displayName,
                    email: form.email,
                    password: form.password,
                    role: form.role,
                    rollNo: form.rollNo || undefined,
                    department: form.department || undefined,
                    phone: form.phone || undefined,
                    joiningDate: form.joiningDate || undefined,
                  }),
                });
                setForm({
                  displayName: '', email: '', password: '', role: 'student',
                  rollNo: '', department: '', phone: '',
                  joiningDate: new Date().toISOString().slice(0, 10),
                });
                notify('ok', 'Account created with all details.');
                load();
              } catch (err) { notify('err', (err as Error).message); }
            }}>
              <div className="form-grid">
                <label className="field">Full Name<input required value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} /></label>
                <label className="field">Email<input type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
                <label className="field">Password
                  <div className="field-pwd-wrap">
                    <input
                      className="field-pwd-input"
                      type={showPwd ? 'text' : 'password'}
                      minLength={8}
                      required
                      autoComplete="new-password"
                      value={form.password}
                      onChange={(e) => setForm({ ...form, password: e.target.value })}
                    />
                    <button
                      type="button"
                      className="field-eye-btn"
                      onClick={() => setShowPwd((v) => !v)}
                      aria-label={showPwd ? 'Hide password' : 'Show password'}
                    >
                      {showPwd ? (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                      ) : (
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                      )}
                    </button>
                  </div>
                </label>
                <label className="field">Role
                  <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                    <option value="student">Student</option>
                    <option value="librarian">Librarian</option>
                    <option value="owner">Owner</option>
                  </select>
                </label>
                <label className="field">Roll No / Staff ID<input value={form.rollNo} onChange={(e) => setForm({ ...form, rollNo: e.target.value })} /></label>
                <label className="field">Department<input value={form.department} onChange={(e) => setForm({ ...form, department: e.target.value })} /></label>
                <label className="field">Contact<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
                <label className="field">Joining Date<input type="date" value={form.joiningDate} onChange={(e) => setForm({ ...form, joiningDate: e.target.value })} /></label>
              </div>
              <button className="btn" style={{ marginTop: 4 }}>Create Account</button>
            </form>

            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr><th>Name</th><th>Email</th><th>Role</th><th>Roll No</th><th>Department</th><th>Contact</th><th>Joining Date</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {filtered.map((u) => {
                    const isSelf = u.id === currentUserId;
                    const enabled = u.isEnabled !== false;
                    const left = u.membershipStatus === 'left';
                    return (
                      <tr key={u.id}>
                        <td><strong>{u.displayName}</strong></td>
                        <td>{u.email}</td>
                        <td><span className="badge blue">{u.role}</span></td>
                        <td>{u.rollNo || '—'}</td>
                        <td>{u.department || '—'}</td>
                        <td>{u.phone || '—'}</td>
                        <td>{u.joiningDate || '—'}</td>
                        <td>
                          {left ? (
                            <span className="badge gray">Left</span>
                          ) : (
                            <span className={`badge ${enabled ? 'green' : 'red'}`}>{enabled ? 'Active' : 'Disabled'}</span>
                          )}
                        </td>
                        <td>
                          <div className="row" style={{ gap: 6 }}>
                            <button className="btn sm outline" onClick={async () => {
                              try {
                                const r = await api<{ resetToken: string }>(`/admin/users/${u.id}/reset-token`, { method: 'POST' });
                                notify('ok', `Reset token: ${r.resetToken}`);
                              } catch (err) { notify('err', (err as Error).message); }
                            }}>Reset Token</button>
                            {!isSelf && (
                              <>
                                <button
                                  className={`btn sm ${enabled ? 'warn' : 'success'}`}
                                  onClick={async () => {
                                    try {
                                      const r = await api<{ isEnabled: boolean }>(`/admin/users/${u.id}/toggle`, { method: 'PATCH' });
                                      notify('ok', `${u.displayName} ${r.isEnabled ? 'enabled' : 'disabled'}.`);
                                      load();
                                    } catch (err) { notify('err', (err as Error).message); }
                                  }}
                                >
                                  {enabled ? 'Disable' : 'Enable'}
                                </button>
                                <button
                                  className="btn sm danger"
                                  onClick={async () => {
                                    if (!window.confirm(`Delete account "${u.displayName}" (${u.role})? This cannot be undone.`)) return;
                                    try {
                                      await api(`/admin/users/${u.id}`, { method: 'DELETE' });
                                      notify('ok', `${u.displayName} deleted.`);
                                      load();
                                    } catch (err) { notify('err', (err as Error).message); }
                                  }}
                                >
                                  Delete
                                </button>
                              </>
                            )}
                            {isSelf && <span className="badge gray">You</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {!filtered.length && <tr><td colSpan={9} style={{ textAlign: 'center', padding: 18 }}>Sorry! No account found.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* Shared Feedback Board: visible to all; Admin & Librarian can Reply; only Admin/Owner can Delete */
function FeedbackView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  const isOwner = user.role === 'owner';
  const [items, setItems] = useState<Feedback[]>([]);
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [replyingTo, setReplyingTo] = useState<Feedback | null>(null);
  const [replyText, setReplyText] = useState('');
  const [sendingReply, setSendingReply] = useState(false);

  const load = useCallback(async () => {
    const r = await api<{ feedback: Feedback[] }>('/feedback');
    setItems(r.feedback);
  }, []);
  useEffect(() => { load().catch(() => {}); }, [load]);

  const sendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!replyingTo || !replyText.trim()) return;
    setSendingReply(true);
    try {
      await api(`/feedback/${replyingTo.id}/reply`, {
        method: 'POST',
        body: JSON.stringify({ replyText: replyText.trim() }),
      });
      setReplyText('');
      setReplyingTo(null);
      notify('ok', 'Reply posted — visible to all students and staff.');
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setSendingReply(false);
    }
  };

  const deleteFeedback = async (fb: Feedback) => {
    if (!window.confirm(`Delete feedback message "${fb.subject}" by ${fb.memberName}?`)) return;
    try {
      await api(`/feedback/${fb.id}`, { method: 'DELETE' });
      notify('ok', 'Feedback deleted.');
      load();
    } catch (err) {
      notify('err', (err as Error).message);
    }
  };

  return (
    <div className="overlay-bg-feedback">
      <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      <div className="overlay-box">
        <h4 style={{ fontSize: 18, marginTop: 0 }}>If you have any suggestions or questions please comment below.</h4>
        <form onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api('/feedback', { method: 'POST', body: JSON.stringify({ subject, message }) });
            setSubject(''); setMessage(''); notify('ok', 'Comment submitted.'); load();
          } catch (err) {
            notify('err', (err as Error).message);
          }
        }}>
          <div style={{ marginBottom: 10 }}>
            <input className="dark-input" placeholder="Subject" required value={subject} onChange={(e) => setSubject(e.target.value)} />
          </div>
          <div>
            <textarea className="feedback-input" placeholder="Write something..." required value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <button className="btn-default-leg" type="submit">Comment</button>
        </form>

        <div className="scroll-box" style={{ marginTop: 22 }}>
          <table className="bs-table">
            <thead>
              <tr><th>Member</th><th>Subject</th><th>Message &amp; Replies</th><th>Status</th>{isStaff && <th>Action</th>}</tr>
            </thead>
            <tbody>
              {items.map((fb) => (
                <tr key={fb.id}>
                  <td>
                    <strong>{fb.memberName}</strong>
                    {fb.memberRole && (
                      <div style={{ marginTop: 3 }}>
                        <span className={`badge ${fb.memberRole === 'owner' ? 'blue' : fb.memberRole === 'librarian' ? 'green' : 'gray'}`}>
                          {fb.memberRole === 'owner' ? 'Admin' : fb.memberRole}
                        </span>
                      </div>
                    )}
                  </td>
                  <td><strong>{fb.subject}</strong></td>
                  <td>
                    <div>{fb.message}</div>
                    {(fb.replies ?? []).length > 0 && (
                      <div style={{ marginTop: 10, display: 'grid', gap: 6 }}>
                        {(fb.replies ?? []).map((rep) => (
                          <div
                            key={rep.id}
                            style={{
                              padding: '7px 10px',
                              borderRadius: 8,
                              background: 'var(--teal-50)',
                              borderLeft: '3px solid var(--teal-600)',
                              fontSize: 12.5,
                            }}
                          >
                            <div className="row" style={{ gap: 6, marginBottom: 3 }}>
                              <strong style={{ color: 'var(--teal-900)' }}>{rep.repliedByName}</strong>
                              <span className={`badge ${rep.repliedByRole === 'owner' ? 'blue' : 'green'}`}>
                                {rep.repliedByRole === 'owner' ? 'Admin' : 'Librarian'}
                              </span>
                              <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                                {new Date(rep.createdAt).toLocaleString('en-IN')}
                              </span>
                            </div>
                            <div style={{ color: 'var(--ink-2)' }}>{rep.replyText}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className={`badge ${fb.status === 'resolved' ? 'green' : fb.status === 'reviewed' ? 'blue' : 'yellow'}`}>
                      {fb.status}
                    </span>
                  </td>
                  {isStaff && (
                    <td>
                      <div className="row" style={{ gap: 6 }}>
                        <select value={fb.status} onChange={async (e) => {
                          await api(`/feedback/${fb.id}`, { method: 'PATCH', body: JSON.stringify({ status: e.target.value }) });
                          load();
                        }}>
                          <option value="open">Open</option>
                          <option value="reviewed">Reviewed</option>
                          <option value="resolved">Resolved</option>
                        </select>
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => { setReplyingTo(fb); setReplyText(''); }}
                        >
                          Reply
                        </button>
                        {isOwner && (
                          <button
                            type="button"
                            className="btn sm danger"
                            onClick={() => deleteFeedback(fb)}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
              {!items.length && <tr><td colSpan={isStaff ? 5 : 4} style={{ textAlign: 'center', padding: 18 }}>No comments yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {replyingTo && (
        <div className="lib-modal-bg">
          <form className="lib-modal-box" onSubmit={sendReply}>
            <h3>Reply to {replyingTo.memberName}</h3>
            <p className="lib-modal-sub">
              <strong>{replyingTo.subject}:</strong> {replyingTo.message}
            </p>
            <label className="field">Your Reply (visible to all Students &amp; Staff)
              <textarea
                rows={4}
                required
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
              />
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn outline" onClick={() => setReplyingTo(null)}>Cancel</button>
              <button type="submit" className="btn" disabled={sendingReply}>{sendingReply ? 'Sending…' : 'Send Reply'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

/* My Profile:
   - Owner/Admin: Full Name, Email, Role + Update Profile (left) & Reset Password (right)
   - Librarian & Student: Read-only profile details (no Update Profile / Reset Password) */
function ProfileView({ user, onOpenNav, onLoggedOut, onRefresh, notify }: {
  user: User;
  onOpenNav: () => void;
  onLoggedOut: () => void;
  onRefresh: () => Promise<void>;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isOwner = user.role === 'owner';
  const [panel, setPanel] = useState<'none' | 'edit' | 'pwd'>('none');
  const [displayName, setDisplayName] = useState(user.displayName);
  const [email, setEmail] = useState(user.email);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showCur, setShowCur] = useState(false);
  const [showNew, setShowNew] = useState(false);

  useEffect(() => { onRefresh().catch(() => {}); }, [onRefresh]);

  useEffect(() => {
    setDisplayName(user.displayName);
    setEmail(user.email);
  }, [user]);

  return (
    <div className="profile-bg">
      <div className="row" style={{ justifyContent: 'flex-start' }}>
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
      </div>

      <div className="profile-wrapper">
        <h2>My Profile</h2>
        <div style={{ textAlign: 'center' }}>
          <span className="profile-avatar-initials">{initials(user.displayName)}</span>
          <div style={{ marginTop: 12 }}><b>Welcome,</b></div>
          <h4 style={{ margin: '4px 0 0', fontSize: 18 }}>{user.displayName}</h4>
        </div>

        <table className="profile-table">
          <tbody>
            <tr><td><b>Full Name:</b></td><td>{user.displayName}</td></tr>
            <tr><td><b>Email:</b></td><td>{user.email}</td></tr>
            <tr><td><b>Role:</b></td><td style={{ textTransform: 'uppercase' }}>{user.role}</td></tr>
            {!isOwner && (
              <>
                <tr><td><b>Roll No:</b></td><td>{user.rollNo || '—'}</td></tr>
                <tr><td><b>Department:</b></td><td>{user.department || '—'}</td></tr>
                <tr><td><b>Contact:</b></td><td>{user.phone || '—'}</td></tr>
                <tr><td><b>Joining Date:</b></td><td>{user.joiningDate || '—'}</td></tr>
                <tr>
                  <td><b>Membership:</b></td>
                  <td>
                    <span className={`badge ${user.membershipStatus === 'left' ? 'red' : 'green'}`}>
                      {user.membershipStatus === 'left' ? `Left${user.leftDate ? ` (${user.leftDate})` : ''}` : 'Active'}
                    </span>
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>

        {isOwner && (
          <>
            <div className="row" style={{ justifyContent: 'space-between', marginTop: 20 }}>
              <button
                type="button"
                className="btn-default-leg"
                onClick={() => setPanel((p) => (p === 'edit' ? 'none' : 'edit'))}
              >
                Update Profile
              </button>
              <button
                type="button"
                className="btn outline"
                style={{ padding: '9px 18px', borderRadius: 10, fontWeight: 700 }}
                onClick={() => setPanel((p) => (p === 'pwd' ? 'none' : 'pwd'))}
              >
                Reset Password
              </button>
            </div>

            {panel === 'edit' && (
              <form style={{ marginTop: 20 }} onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api('/auth/me', {
                    method: 'PATCH',
                    body: JSON.stringify({ displayName, email }),
                  });
                  await onRefresh();
                  setPanel('none');
                  notify('ok', 'Profile updated.');
                } catch (err) { notify('err', (err as Error).message); }
              }}>
                <label className="field">Full Name<input required value={displayName} onChange={(e) => setDisplayName(e.target.value)} /></label>
                <label className="field">Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
                <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
                  <button type="button" className="btn outline" onClick={() => setPanel('none')}>Cancel</button>
                  <button type="submit" className="btn-default-leg">Save Changes</button>
                </div>
              </form>
            )}

            {panel === 'pwd' && (
              <form style={{ marginTop: 20 }} onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api('/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword }) });
                  notify('ok', 'Password changed. Please login again.');
                  onLoggedOut();
                } catch (err) { notify('err', (err as Error).message); }
              }}>
            <label className="field">Current Password
              <div className="field-pwd-wrap">
                <input
                  className="field-pwd-input"
                  type={showCur ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
                <button type="button" className="field-eye-btn" onClick={() => setShowCur((v) => !v)} aria-label={showCur ? 'Hide password' : 'Show password'}>
                  {showCur ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                  )}
                </button>
              </div>
            </label>
            <label className="field">New Password
              <div className="field-pwd-wrap">
                <input
                  className="field-pwd-input"
                  type={showNew ? 'text' : 'password'}
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button type="button" className="field-eye-btn" onClick={() => setShowNew((v) => !v)} aria-label={showNew ? 'Hide password' : 'Show password'}>
                  {showNew ? (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>
                  ) : (
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
                  )}
                </button>
              </div>
            </label>
            <div className="row" style={{ justifyContent: 'flex-end', marginTop: 8 }}>
              <button type="button" className="btn outline" onClick={() => setPanel('none')}>Cancel</button>
              <button type="submit" className="btn-default-leg">Update Password</button>
            </div>
          </form>
        )}
          </>
        )}
      </div>
    </div>
  );
}

/* Library Fees Management: Owner configures Monthly/Yearly fee; Librarian/Owner collects Cash/Online & marks Left Library; Student sees only own fee status & joining date */
function FeesView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isStaff = user.role === 'owner' || user.role === 'librarian';
  if (!isStaff) return <StudentFeesView onOpenNav={onOpenNav} notify={notify} />;
  return <StaffFeesView isOwner={user.role === 'owner'} onOpenNav={onOpenNav} notify={notify} />;
}

function StudentFeesView({ onOpenNav, notify }: {
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const [data, setData] = useState<{
    profile: { joiningDate: string | null; membershipStatus: 'active' | 'left'; leftDate: string | null };
    settings: FeeSettings;
    periodLabel: string;
    currentStatus: 'paid' | 'pending';
    currentPayment: FeePaymentRecord | null;
    history: FeePaymentRecord[];
  } | null>(null);

  useEffect(() => {
    api<typeof data>('/fees/my').then((r) => setData(r)).catch((e) => notify('err', (e as Error).message));
  }, [notify]);

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
        <h2 style={{ margin: '6px 0 16px' }}>My Library Fees</h2>

        {!data ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>Loading…</div>
        ) : (
          <>
            <div className="grid-kpi">
              <div className="kpi">
                <span>Joining Date</span>
                <strong>{data.profile.joiningDate || '—'}</strong>
              </div>
              <div className="kpi">
                <span>Membership</span>
                <strong>{data.profile.membershipStatus === 'left' ? 'Left' : 'Active'}</strong>
              </div>
              <div className="kpi">
                <span>Library Fee ({data.settings.feeType})</span>
                <strong>{formatINR(data.settings.feeAmountPaise)}</strong>
              </div>
              <div className="kpi">
                <span>Current Status ({data.periodLabel})</span>
                <strong style={{ color: data.currentStatus === 'paid' ? 'var(--ok-ink)' : 'var(--err-ink)' }}>
                  {data.currentStatus === 'paid' ? 'PAID' : 'PENDING'}
                </strong>
              </div>
            </div>

            {data.currentPayment?.status === 'paid' && (
              <div className="alert-ok">
                Fee paid for <strong>{data.periodLabel}</strong> via{' '}
                <strong style={{ textTransform: 'uppercase' }}>{data.currentPayment.paidMethod || 'cash'}</strong>
                {data.currentPayment.paidAt ? ` on ${new Date(data.currentPayment.paidAt).toLocaleDateString('en-IN')}` : ''}.
              </div>
            )}
            {data.currentStatus === 'pending' && (
              <div className="alert-err">
                Your library fee ({formatINR(data.settings.feeAmountPaise)} · {data.settings.feeType}) for <strong>{data.periodLabel}</strong> is pending.
              </div>
            )}

            <h3 style={{ margin: '20px 0 10px', color: 'var(--teal-900)' }}>Payment History</h3>
            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr><th>Period</th><th>Type</th><th>Amount</th><th>Status</th><th>Method</th><th>Paid Date</th></tr>
                </thead>
                <tbody>
                  {data.history.map((h) => (
                    <tr key={h.id}>
                      <td><strong>{h.periodLabel}</strong></td>
                      <td style={{ textTransform: 'capitalize' }}>{h.planType}</td>
                      <td>{formatINR(h.amountPaise)}</td>
                      <td><span className={`badge ${h.status === 'paid' ? 'green' : 'yellow'}`}>{h.status}</span></td>
                      <td style={{ textTransform: 'uppercase' }}>{h.paidMethod || '—'}</td>
                      <td>{h.paidAt ? new Date(h.paidAt).toLocaleDateString('en-IN') : '—'}</td>
                    </tr>
                  ))}
                  {!data.history.length && <tr><td colSpan={6} style={{ textAlign: 'center', padding: 18 }}>No fee payments recorded yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function StaffFeesView({ isOwner, onOpenNav, notify }: {
  isOwner: boolean;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const [period, setPeriod] = useState('');
  const [filter, setFilter] = useState<'all' | 'pending' | 'paid' | 'active' | 'left'>('all');
  const [search, setSearch] = useState('');
  const [feeAmount, setFeeAmount] = useState('');
  const [feeType, setFeeType] = useState<'monthly' | 'yearly'>('monthly');
  const [savingSettings, setSavingSettings] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [data, setData] = useState<{
    settings: FeeSettings;
    periodLabel: string;
    summary: {
      activeStudents: number;
      leftStudents: number;
      paidCount: number;
      pendingCount: number;
      collectedPaise: number;
      cashCollectedPaise: number;
      onlineCollectedPaise: number;
    };
    students: StudentFeeRow[];
    recentPayments: FeePaymentRecord[];
  } | null>(null);

  const load = useCallback(async (targetPeriod?: string) => {
    const p = targetPeriod ?? period;
    const qs = p ? `?period=${encodeURIComponent(p)}` : '';
    const r = await api<NonNullable<typeof data>>(`/fees/students${qs}`);
    setData(r);
    if (!p) setPeriod(r.periodLabel);
    setFeeAmount(String(r.settings.feeAmountPaise / 100));
    setFeeType(r.settings.feeType);
  }, [period]);

  useEffect(() => { load('').catch((e) => notify('err', (e as Error).message)); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const collect = async (student: StudentFeeRow, paidMethod: 'cash' | 'online') => {
    if (!data) return;
    setBusyId(student.userId);
    try {
      await api('/fees/collect', {
        method: 'POST',
        body: JSON.stringify({ userId: student.userId, periodLabel: data.periodLabel, paidMethod }),
      });
      notify('ok', `${student.displayName} fee marked Paid (${paidMethod.toUpperCase()}).`);
      await load(data.periodLabel);
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const undo = async (student: StudentFeeRow) => {
    if (!student.feeId || !data) return;
    setBusyId(student.userId);
    try {
      await api(`/fees/${student.feeId}/undo`, { method: 'PATCH' });
      notify('ok', `${student.displayName} fee reset to Pending.`);
      await load(data.periodLabel);
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const toggleLeft = async (student: StudentFeeRow) => {
    if (!data) return;
    const nextStatus = student.membershipStatus === 'left' ? 'active' : 'left';
    const msg = nextStatus === 'left'
      ? `Mark "${student.displayName}" as Left Library?`
      : `Rejoin "${student.displayName}" as Active student?`;
    if (!window.confirm(msg)) return;
    setBusyId(student.userId);
    try {
      await api(`/students/${student.userId}/membership`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      notify('ok', nextStatus === 'left' ? `${student.displayName} marked as Left Library.` : `${student.displayName} rejoined as Active.`);
      await load(data.periodLabel);
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const shown = (data?.students ?? []).filter((s) => {
    const matchesSearch = `${s.displayName} ${s.email} ${s.rollNo ?? ''} ${s.phone ?? ''}`
      .toLowerCase().includes(search.toLowerCase());
    if (!matchesSearch) return false;
    if (filter === 'pending') return s.membershipStatus === 'active' && s.feeStatus === 'pending';
    if (filter === 'paid') return s.feeStatus === 'paid';
    if (filter === 'active') return s.membershipStatus === 'active';
    if (filter === 'left') return s.membershipStatus === 'left';
    return true;
  });

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>

        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>Library Fees &amp; Membership</h2>
          {data && (
            <span className="badge blue" style={{ fontSize: 12.5, padding: '6px 12px' }}>
              Current Fee: {formatINR(data.settings.feeAmountPaise)} / {data.settings.feeType.toUpperCase()}
            </span>
          )}
        </div>

        {/* Owner Fee Settings Card */}
        {isOwner && (
          <form className="panel-card" onSubmit={async (e) => {
            e.preventDefault();
            setSavingSettings(true);
            try {
              const r = await api<{ settings: FeeSettings }>('/fees/settings', {
                method: 'PATCH',
                body: JSON.stringify({ feeAmountRupees: Number(feeAmount), feeType }),
              });
              notify('ok', `Fee updated to ${formatINR(r.settings.feeAmountPaise)} (${r.settings.feeType}).`);
              setPeriod('');
              await load('');
            } catch (err) {
              notify('err', (err as Error).message);
            } finally {
              setSavingSettings(false);
            }
          }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
              <div className="row" style={{ alignItems: 'flex-end', gap: 12 }}>
                <label className="field" style={{ marginBottom: 0 }}>
                  Library Fee Amount (₹)
                  <input type="number" min={0} step="1" required value={feeAmount} onChange={(e) => setFeeAmount(e.target.value)} style={{ width: 170 }} />
                </label>
                <label className="field" style={{ marginBottom: 0 }}>
                  Fee Type
                  <select value={feeType} onChange={(e) => setFeeType(e.target.value as 'monthly' | 'yearly')} style={{ width: 160 }}>
                    <option value="monthly">Monthly</option>
                    <option value="yearly">Yearly</option>
                  </select>
                </label>
                <button className="btn" disabled={savingSettings}>{savingSettings ? 'Saving…' : 'Save Fee Settings'}</button>
              </div>
            </div>
          </form>
        )}

        {!data ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>Loading…</div>
        ) : (
          <>
            <div className="grid-kpi">
              <div className="kpi"><span>Active Students</span><strong>{data.summary.activeStudents}</strong></div>
              <div className="kpi"><span>Left Library</span><strong>{data.summary.leftStudents}</strong></div>
              <div className="kpi"><span>Paid ({data.periodLabel})</span><strong>{data.summary.paidCount}</strong></div>
              <div className="kpi"><span>Pending</span><strong>{data.summary.pendingCount}</strong></div>
              <div className="kpi"><span>Cash Collected</span><strong>{formatINR(data.summary.cashCollectedPaise)}</strong></div>
              <div className="kpi"><span>Online Collected</span><strong>{formatINR(data.summary.onlineCollectedPaise)}</strong></div>
              <div className="kpi"><span>Total Collected</span><strong>{formatINR(data.summary.collectedPaise)}</strong></div>
            </div>

            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
              <div className="row" style={{ gap: 6 }}>
                <button className={`btn sm ${filter === 'all' ? '' : 'outline'}`} onClick={() => setFilter('all')}>All ({data.students.length})</button>
                <button className={`btn sm ${filter === 'pending' ? 'danger' : 'outline'}`} onClick={() => setFilter('pending')}>Pending ({data.summary.pendingCount})</button>
                <button className={`btn sm ${filter === 'paid' ? 'success' : 'outline'}`} onClick={() => setFilter('paid')}>Paid ({data.summary.paidCount})</button>
                <button className={`btn sm ${filter === 'active' ? '' : 'outline'}`} onClick={() => setFilter('active')}>Active ({data.summary.activeStudents})</button>
                <button className={`btn sm ${filter === 'left' ? 'warn' : 'outline'}`} onClick={() => setFilter('left')}>Left Library ({data.summary.leftStudents})</button>
              </div>

              <div className="row" style={{ gap: 8 }}>
                {data.settings.feeType === 'monthly' ? (
                  <input
                    type="month"
                    value={period.length === 7 ? period : data.periodLabel}
                    onChange={(e) => { setPeriod(e.target.value); load(e.target.value); }}
                  />
                ) : (
                  <input
                    type="number"
                    min={2020}
                    max={2100}
                    value={period.slice(0, 4)}
                    style={{ width: 95 }}
                    onChange={(e) => {
                      const val = e.target.value.slice(0, 4);
                      setPeriod(val);
                      if (/^\d{4}$/.test(val)) load(val);
                    }}
                  />
                )}
                <input placeholder="Search student.." value={search} onChange={(e) => setSearch(e.target.value)} />
              </div>
            </div>

            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr>
                    <th>Student</th>
                    <th>Roll No</th>
                    <th>Contact</th>
                    <th>Joining Date</th>
                    <th>Membership</th>
                    <th>Fee ({data.periodLabel})</th>
                    <th>Fee Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((s) => (
                    <tr key={s.userId}>
                      <td><strong>{s.displayName}</strong><div style={{ fontSize: 12, color: 'var(--muted)' }}>{s.email}</div></td>
                      <td>{s.rollNo || '—'}</td>
                      <td>{s.phone || '—'}</td>
                      <td>{s.joiningDate || '—'}</td>
                      <td>
                        {s.membershipStatus === 'left' ? (
                          <span className="badge gray">Left{s.leftDate ? ` · ${s.leftDate}` : ''}</span>
                        ) : (
                          <span className="badge blue">Active</span>
                        )}
                      </td>
                      <td>{formatINR(s.amountPaise)} <span style={{ fontSize: 11.5, color: 'var(--muted)', textTransform: 'capitalize' }}>({s.planType})</span></td>
                      <td>
                        {s.feeStatus === 'paid' ? (
                          <div>
                            <span className="badge green">Paid · {s.paidMethod?.toUpperCase()}</span>
                            {s.paidAt && <div style={{ fontSize: 11, color: 'var(--muted)', marginTop: 2 }}>{new Date(s.paidAt).toLocaleDateString('en-IN')}</div>}
                          </div>
                        ) : (
                          <span className="badge red">Pending</span>
                        )}
                      </td>
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          {s.feeStatus === 'pending' && s.membershipStatus === 'active' && (
                            <>
                              <button className="btn sm success" disabled={busyId === s.userId} onClick={() => collect(s, 'cash')}>Cash</button>
                              <button className="btn sm" disabled={busyId === s.userId} onClick={() => collect(s, 'online')}>Online</button>
                            </>
                          )}
                          {s.feeStatus === 'paid' && (
                            <button className="btn sm outline" disabled={busyId === s.userId} onClick={() => undo(s)}>Undo</button>
                          )}
                          <button
                            className={`btn sm ${s.membershipStatus === 'left' ? '' : 'warn'}`}
                            disabled={busyId === s.userId}
                            onClick={() => toggleLeft(s)}
                          >
                            {s.membershipStatus === 'left' ? 'Rejoin' : 'Left Library'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!shown.length && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 18 }}>No students match this filter.</td></tr>}
                </tbody>
              </table>
            </div>

            <h3 style={{ margin: '22px 0 10px', color: 'var(--teal-900)' }}>Recent Fee Collections</h3>
            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr><th>Student</th><th>Roll No</th><th>Period</th><th>Amount</th><th>Method</th><th>Date</th><th>Collected By</th></tr>
                </thead>
                <tbody>
                  {data.recentPayments.map((p) => (
                    <tr key={p.id}>
                      <td><strong>{p.studentName}</strong></td>
                      <td>{p.rollNo || '—'}</td>
                      <td>{p.periodLabel} ({p.planType})</td>
                      <td>{formatINR(p.amountPaise)}</td>
                      <td><span className={`badge ${p.paidMethod === 'online' ? 'blue' : 'green'}`}>{p.paidMethod?.toUpperCase()}</span></td>
                      <td>{p.paidAt ? new Date(p.paidAt).toLocaleString('en-IN') : '—'}</td>
                      <td>{p.recordedByName || '—'}</td>
                    </tr>
                  ))}
                  {!data.recentPayments.length && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18 }}>No fee payments collected yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ReportsView({ onOpenNav }: { onOpenNav: () => void }) {
  const [data, setData] = useState<{
    kpis: Record<string, number>;
    topBooks: { id: string; bookCode: string; title: string; authors: string; totalQty: number; availableQty: number; pricePaise: number; loanCount: number }[];
    damagedBooks?: { id: string; bookCode: string; bookTitle: string; memberName: string; damageAmountPaise: number; damageNote: string | null; returnedAt: string | null; paymentStatus: string | null }[];
  } | null>(null);
  useEffect(() => { api('/admin/reports').then((d) => setData(d as typeof data)).catch(() => {}); }, []);
  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
        <h2 style={{ margin: '10px 0 16px' }}>Owner Reports</h2>
        {!data ? <div>Loading…</div> : (
          <>
            <div className="grid-kpi">
              <div className="kpi"><span>Book Titles</span><strong>{data.kpis.totalTitles}</strong></div>
              <div className="kpi"><span>Total Copies</span><strong>{data.kpis.totalCopies ?? 0}</strong></div>
              <div className="kpi"><span>Available</span><strong>{data.kpis.availableCopies}</strong></div>
              <div className="kpi"><span>Inventory Value</span><strong>{formatINR(data.kpis.totalInventoryValuePaise ?? 0)}</strong></div>
              <div className="kpi"><span>Damaged Books</span><strong>{data.kpis.damagedCount ?? 0}</strong></div>
              <div className="kpi"><span>Damage Charges</span><strong>{formatINR(data.kpis.damageFinePaise ?? 0)}</strong></div>
              <div className="kpi"><span>Late Fines (₹10/d)</span><strong>{formatINR(data.kpis.lateFinePaise ?? 0)}</strong></div>
              <div className="kpi"><span>Active Students</span><strong>{data.kpis.activeStudents ?? 0}</strong></div>
              <div className="kpi"><span>Left Library</span><strong>{data.kpis.leftStudents ?? 0}</strong></div>
              <div className="kpi"><span>Fees Collected</span><strong>{formatINR(data.kpis.collectedFeePaise ?? 0)}</strong></div>
              <div className="kpi"><span>Expenses Approved</span><strong>{formatINR(data.kpis.approvedExpensePaise ?? 0)}</strong></div>
              <div className="kpi"><span>Fines Collected</span><strong>{formatINR(data.kpis.collectedFinePaise)}</strong></div>
              <div className="kpi"><span>Fines Unpaid</span><strong>{formatINR(data.kpis.unpaidFinePaise)}</strong></div>
            </div>

            <h3 style={{ margin: '18px 0 10px', color: 'var(--teal-900)' }}>All Books Stock &amp; Prices</h3>
            <div className="table-wrap" style={{ marginBottom: 22 }}>
              <table className="bs-table">
                <thead><tr><th>Code</th><th>Title</th><th>Authors</th><th>Stock (Avail/Total)</th><th>Price (₹)</th><th>Total Value</th><th>Loans</th></tr></thead>
                <tbody>
                  {data.topBooks.map((b) => (
                    <tr key={b.id}>
                      <td>{b.bookCode}</td>
                      <td><strong>{b.title}</strong></td>
                      <td>{b.authors}</td>
                      <td>{b.availableQty} / {b.totalQty}</td>
                      <td>{formatINR(b.pricePaise ?? 0)}</td>
                      <td><strong>{formatINR((b.totalQty ?? 0) * (b.pricePaise ?? 0))}</strong></td>
                      <td>{b.loanCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <h3 style={{ margin: '18px 0 10px', color: 'var(--err-ink)' }}>Damaged / Lost Books Report</h3>
            <div className="table-wrap">
              <table className="bs-table">
                <thead><tr><th>Code</th><th>Book</th><th>Student</th><th>Reason / Note</th><th>Charge (₹)</th><th>Payment</th><th>Date</th></tr></thead>
                <tbody>
                  {(data.damagedBooks ?? []).map((d) => (
                    <tr key={d.id}>
                      <td>{d.bookCode}</td>
                      <td><strong>{d.bookTitle}</strong></td>
                      <td>{d.memberName}</td>
                      <td>{d.damageNote || 'Damaged book'}</td>
                      <td><strong>{formatINR(d.damageAmountPaise)}</strong></td>
                      <td><span className={`badge ${d.paymentStatus === 'paid' ? 'green' : d.paymentStatus === 'waived' ? 'gray' : 'red'}`}>{d.paymentStatus || 'pending'}</span></td>
                      <td>{d.returnedAt ? new Date(d.returnedAt).toLocaleDateString('en-IN') : '—'}</td>
                    </tr>
                  ))}
                  {!(data.damagedBooks ?? []).length && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18 }}>No damaged books reported.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* Monthly Library Expenses: Librarian submits monthly expenses -> Admin tracks totals & approves/rejects */
const EXPENSE_CATEGORIES = [
  'Electricity',
  'Wi-Fi / Internet',
  'Newspapers / Magazines',
  'RO Water',
  'Cleaning / Maintenance',
  'Furniture / Repair',
  'Stationery',
  'Staff / Salary',
  'Other',
];

function ExpensesView({ user, onOpenNav, notify }: {
  user: User;
  onOpenNav: () => void;
  notify: (k: 'ok' | 'err', m: string) => void;
}) {
  const isOwner = user.role === 'owner';
  const currentMonth = new Date().toISOString().slice(0, 7);
  const todayStr = new Date().toISOString().slice(0, 10);

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [modalData, setModalData] = useState<{
    month: string;
    summary: { totalPaise: number; approvedPaise: number; pendingPaise: number; rejectedPaise: number; count: number };
    expenses: ExpenseRecord[];
  } | null>(null);
  const [data, setData] = useState<{
    month: string;
    summary: { totalPaise: number; approvedPaise: number; pendingPaise: number; rejectedPaise: number; count: number };
    monthlyTotals: MonthlyExpenseTotal[];
    expenses: ExpenseRecord[];
  } | null>(null);

  const [expenseMonth, setExpenseMonth] = useState(currentMonth);
  const [category, setCategory] = useState('Electricity');
  const [title, setTitle] = useState('');
  const [amountRupees, setAmountRupees] = useState('');
  const [expenseDate, setExpenseDate] = useState(todayStr);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async (m?: string) => {
    const target = m ?? selectedMonth;
    const qs = target && target !== 'all' ? `?month=${encodeURIComponent(target)}` : '';
    const r = await api<NonNullable<typeof data>>(`/expenses${qs}`);
    setData(r);
  }, [selectedMonth]);

  useEffect(() => { load().catch((e) => notify('err', (e as Error).message)); }, [load, notify]);

  const submitExpense = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api('/expenses', {
        method: 'POST',
        body: JSON.stringify({
          expenseMonth,
          category,
          title,
          amountRupees: Number(amountRupees),
          expenseDate,
          notes: notes || undefined,
        }),
      });
      notify('ok', 'Expense submitted to Admin.');
      setTitle(''); setAmountRupees(''); setNotes('');
      setSelectedMonth(expenseMonth);
      await load(expenseMonth);
    } catch (err) {
      notify('err', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const openMonthModal = async (month: string) => {
    try {
      setSelectedMonth(month);
      const r = await api<NonNullable<typeof data>>(`/expenses?month=${encodeURIComponent(month)}`);
      setData(r);
      setModalData({ month, summary: r.summary, expenses: r.expenses });
    } catch (err) {
      notify('err', (err as Error).message);
    }
  };

  const review = async (exp: ExpenseRecord, status: 'approved' | 'rejected') => {
    try {
      await api(`/expenses/${exp.id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('ok', `Expense ${status}.`);
      await load();
      if (modalData && modalData.month === exp.expenseMonth) {
        const r = await api<NonNullable<typeof data>>(`/expenses?month=${encodeURIComponent(modalData.month)}`);
        setModalData({ month: modalData.month, summary: r.summary, expenses: r.expenses });
      }
    } catch (err) {
      notify('err', (err as Error).message);
    }
  };

  const remove = async (exp: ExpenseRecord) => {
    if (!window.confirm(`Delete expense "${exp.title}" (${formatINR(exp.amountPaise)})?`)) return;
    try {
      await api(`/expenses/${exp.id}`, { method: 'DELETE' });
      notify('ok', 'Expense deleted.');
      await load();
      if (modalData && modalData.month === exp.expenseMonth) {
        const r = await api<NonNullable<typeof data>>(`/expenses?month=${encodeURIComponent(modalData.month)}`);
        setModalData({ month: modalData.month, summary: r.summary, expenses: r.expenses });
      }
    } catch (err) {
      notify('err', (err as Error).message);
    }
  };

  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>

        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 14 }}>
          <h2 style={{ margin: 0 }}>{isOwner ? 'Monthly Library Expenses' : 'Send Monthly Expenses to Admin'}</h2>
          <div className="row" style={{ gap: 8 }}>
            <input
              type="month"
              value={selectedMonth === 'all' ? '' : selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value || 'all')}
            />
            <button
              type="button"
              className={`btn sm ${selectedMonth === 'all' ? '' : 'outline'}`}
              onClick={() => setSelectedMonth('all')}
            >
              All Months
            </button>
          </div>
        </div>

        {/* Librarian Expense Form */}
        {!isOwner && (
          <form className="panel-card" onSubmit={submitExpense}>
            <h3 style={{ margin: '0 0 12px', color: 'var(--teal-900)', fontSize: 16 }}>Add Monthly Library Expense</h3>
            <div className="form-grid">
              <label className="field">Month
                <input type="month" required value={expenseMonth} onChange={(e) => setExpenseMonth(e.target.value)} />
              </label>
              <label className="field">Category
                <select value={category} onChange={(e) => setCategory(e.target.value)}>
                  {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="field">Expense Title
                <input required value={title} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="field">Amount (₹)
                <input type="number" min={1} step="1" required value={amountRupees} onChange={(e) => setAmountRupees(e.target.value)} />
              </label>
              <label className="field">Date
                <input type="date" required value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
              </label>
              <label className="field">Notes
                <input value={notes} onChange={(e) => setNotes(e.target.value)} />
              </label>
            </div>
            <button className="btn" disabled={saving}>{saving ? 'Sending…' : 'Send Expense to Admin'}</button>
          </form>
        )}

        {!data ? (
          <div style={{ padding: 24, textAlign: 'center', color: 'var(--muted)' }}>Loading…</div>
        ) : (
          <>
            <div className="grid-kpi">
              <div className="kpi"><span>Total ({selectedMonth === 'all' ? 'All' : selectedMonth})</span><strong>{formatINR(data.summary.totalPaise)}</strong></div>
              <div className="kpi"><span>Approved</span><strong>{formatINR(data.summary.approvedPaise)}</strong></div>
              <div className="kpi"><span>Pending</span><strong>{formatINR(data.summary.pendingPaise)}</strong></div>
              <div className="kpi"><span>Entries</span><strong>{data.summary.count}</strong></div>
            </div>

            {data.monthlyTotals.length > 0 && (
              <>
                <h3 style={{ margin: '14px 0 8px', color: 'var(--teal-900)', fontSize: 16 }}>Monthly Summary</h3>
                <div className="table-wrap" style={{ marginBottom: 18 }}>
                  <table className="bs-table">
                    <thead>
                      <tr><th>Month</th><th>Entries</th><th>Approved</th><th>Pending</th><th>Total</th><th>View</th></tr>
                    </thead>
                    <tbody>
                      {data.monthlyTotals.map((m) => (
                        <tr key={m.month}>
                          <td><strong>{m.month}</strong></td>
                          <td>{m.count}</td>
                          <td style={{ color: 'var(--ok-ink)', fontWeight: 600 }}>{formatINR(m.approvedPaise)}</td>
                          <td style={{ color: 'var(--warn-ink)', fontWeight: 600 }}>{formatINR(m.pendingPaise)}</td>
                          <td><strong>{formatINR(m.totalPaise)}</strong></td>
                          <td>
                            <button
                              type="button"
                              className="btn sm"
                              onClick={() => openMonthModal(m.month)}
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}

            <h3 style={{ margin: '14px 0 8px', color: 'var(--teal-900)', fontSize: 16 }}>Expense Entries</h3>
            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr>
                    <th>Month</th>
                    <th>Date</th>
                    <th>Category</th>
                    <th>Title / Notes</th>
                    <th>Amount (₹)</th>
                    <th>Submitted By</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {data.expenses.map((exp) => (
                    <tr key={exp.id}>
                      <td><strong>{exp.expenseMonth}</strong></td>
                      <td>{exp.expenseDate}</td>
                      <td><span className="badge blue">{exp.category}</span></td>
                      <td>
                        <strong>{exp.title}</strong>
                        {exp.notes && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{exp.notes}</div>}
                      </td>
                      <td><strong>{formatINR(exp.amountPaise)}</strong></td>
                      <td>{exp.submittedByName}</td>
                      <td>
                        <span className={`badge ${exp.status === 'approved' ? 'green' : exp.status === 'rejected' ? 'red' : 'yellow'}`}>
                          {exp.status}
                        </span>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          {isOwner && exp.status === 'pending' && (
                            <>
                              <button className="btn sm success" onClick={() => review(exp, 'approved')}>Approve</button>
                              <button className="btn sm warn" onClick={() => review(exp, 'rejected')}>Reject</button>
                            </>
                          )}
                          {(isOwner || (exp.submittedBy === user.id && exp.status === 'pending')) && (
                            <button className="btn sm danger" onClick={() => remove(exp)}>Delete</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!data.expenses.length && <tr><td colSpan={8} style={{ textAlign: 'center', padding: 18 }}>No expenses recorded for this month.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {modalData && (
        <div className="lib-modal-bg" onClick={() => setModalData(null)}>
          <div
            className="lib-modal-box"
            style={{ maxWidth: 820, width: '95%', maxHeight: '88vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Expenses Breakdown — {modalData.month}</h3>
              <button type="button" className="btn sm outline" onClick={() => setModalData(null)}>Close ✕</button>
            </div>

            <div className="grid-kpi" style={{ marginBottom: 14 }}>
              <div className="kpi"><span>Total</span><strong>{formatINR(modalData.summary.totalPaise)}</strong></div>
              <div className="kpi"><span>Approved</span><strong>{formatINR(modalData.summary.approvedPaise)}</strong></div>
              <div className="kpi"><span>Pending</span><strong>{formatINR(modalData.summary.pendingPaise)}</strong></div>
              <div className="kpi"><span>Entries</span><strong>{modalData.summary.count}</strong></div>
            </div>

            <div className="table-wrap">
              <table className="bs-table">
                <thead>
                  <tr><th>Date</th><th>Category</th><th>Title / Notes</th><th>Amount</th><th>Submitted By</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {modalData.expenses.map((exp) => (
                    <tr key={exp.id}>
                      <td>{exp.expenseDate}</td>
                      <td><span className="badge blue">{exp.category}</span></td>
                      <td>
                        <strong>{exp.title}</strong>
                        {exp.notes && <div style={{ fontSize: 12, color: 'var(--muted)' }}>{exp.notes}</div>}
                      </td>
                      <td><strong>{formatINR(exp.amountPaise)}</strong></td>
                      <td>{exp.submittedByName}</td>
                      <td>
                        <span className={`badge ${exp.status === 'approved' ? 'green' : exp.status === 'rejected' ? 'red' : 'yellow'}`}>
                          {exp.status}
                        </span>
                      </td>
                      <td>
                        <div className="row" style={{ gap: 5 }}>
                          {isOwner && exp.status === 'pending' && (
                            <>
                              <button className="btn sm success" onClick={() => review(exp, 'approved')}>Approve</button>
                              <button className="btn sm warn" onClick={() => review(exp, 'rejected')}>Reject</button>
                            </>
                          )}
                          {(isOwner || (exp.submittedBy === user.id && exp.status === 'pending')) && (
                            <button className="btn sm danger" onClick={() => remove(exp)}>Delete</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!modalData.expenses.length && <tr><td colSpan={7} style={{ textAlign: 'center', padding: 18 }}>No expenses in this month.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function AuditView({ onOpenNav }: { onOpenNav: () => void }) {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  useEffect(() => { api<{ events: AuditEvent[] }>('/admin/audit').then((r) => setEvents(r.events)).catch(() => {}); }, []);
  return (
    <div className="inner-white">
      <div className="inner-container">
        <button className="open-nav-btn" onClick={onOpenNav}>&#9776; open</button>
        <h2 style={{ margin: '10px 0 16px' }}>Audit Log</h2>
        <div className="table-wrap">
          <table className="bs-table">
            <thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Entity</th><th>Status</th></tr></thead>
            <tbody>{events.map((ev) => <tr key={ev.id}><td>{new Date(ev.createdAt).toLocaleString('en-IN')}</td><td>{ev.actorName || ev.actorEmail || 'system'}</td><td>{ev.action}</td><td>{ev.entityType}</td><td>{ev.status}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
