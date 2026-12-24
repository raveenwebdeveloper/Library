import { Router } from 'express';
import argon2 from 'argon2';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from './config.js';
import { pool, writeAudit } from './db.js';
import {
  SESSION_COOKIE,
  hashToken,
  newOpaqueToken,
  requireAuth,
  requireRole,
  type LibraryRole,
} from './auth.js';

export const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'too_many_requests', message: 'Too many login attempts. Try again in 15 minutes.' },
});

const cookieOptions = () => ({
  httpOnly: true,
  sameSite: config.COOKIE_SAME_SITE,
  secure: config.NODE_ENV === 'production',
  path: '/',
  maxAge: config.SESSION_TTL_HOURS * 60 * 60 * 1000,
});

const uuidSchema = z.string().uuid();

router.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', service: 'library-api', db: 'connected' });
  } catch {
    return res.status(503).json({ status: 'degraded', service: 'library-api', db: 'disconnected' });
  }
});

/* ==================== AUTH & PROFILES (P1) ==================== */
router.post('/auth/login', authLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email().max(180),
      password: z.string().min(1).max(200),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const email = body.data.email.toLowerCase().trim();
    const { rows } = await pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      role: LibraryRole;
      is_enabled: boolean;
    }>('SELECT id, email, display_name, password_hash, role, is_enabled FROM users WHERE email = $1', [email]);

    const user = rows[0];
    if (!user || !user.is_enabled) {
      return res.status(401).json({ error: 'invalid_credentials' });
    }
    const ok = await argon2.verify(user.password_hash, body.data.password);
    if (!ok) {
      await writeAudit(pool, { actorUserId: user.id, action: 'auth.login_failed', entityType: 'user', entityId: user.id, status: 'failed', severity: 'warning' });
      return res.status(401).json({ error: 'invalid_credentials' });
    }

    const token = newOpaqueToken();
    const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 60 * 60 * 1000);
    await pool.query(
      'INSERT INTO app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
      [hashToken(token), user.id, expiresAt],
    );
    await writeAudit(pool, { actorUserId: user.id, action: 'auth.login', entityType: 'user', entityId: user.id });

    res.cookie(SESSION_COOKIE, token, cookieOptions());
    return res.json({ user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } });
  } catch (err) {
    return next(err);
  }
});

// Self-signup strictly scoped to role = 'student' (BRD-LIB-001 6.1)
router.post('/auth/register', authLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email().max(180),
      displayName: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(200),
      rollNo: z.string().trim().max(40).optional(),
      department: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(20).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', details: body.error.flatten() });

    const email = body.data.email.toLowerCase().trim();
    const passwordHash = await argon2.hash(body.data.password, { type: argon2.argon2id });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query('SELECT 1 FROM users WHERE email = $1', [email]);
      if (existing.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'email_exists' });
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, 'student', true)
         RETURNING id`,
        [email, body.data.displayName, passwordHash],
      );
      const userId = rows[0].id;
      await client.query(
        `INSERT INTO member_profiles (user_id, roll_no, department, phone)
         VALUES ($1, $2, $3, $4)`,
        [userId, body.data.rollNo ?? null, body.data.department ?? null, body.data.phone ?? null],
      );
      const token = newOpaqueToken();
      const expiresAt = new Date(Date.now() + config.SESSION_TTL_HOURS * 60 * 60 * 1000);
      await client.query(
        'INSERT INTO app_sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)',
        [hashToken(token), userId, expiresAt],
      );
      await writeAudit(client, { actorUserId: userId, action: 'auth.register', entityType: 'user', entityId: userId, meta: { role: 'student' } });
      await client.query('COMMIT');
      res.cookie(SESSION_COOKIE, token, cookieOptions());
      return res.status(201).json({ user: { id: userId, email, displayName: body.data.displayName, role: 'student' } });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

router.post('/auth/logout', async (req, res, next) => {
  try {
    const token = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (token) {
      await pool.query('DELETE FROM app_sessions WHERE token_hash = $1', [hashToken(token)]);
    }
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.get('/auth/me', requireAuth, async (req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.display_name AS "displayName", u.role,
              mp.roll_no AS "rollNo", mp.department, mp.phone,
              COALESCE(mp.joining_date::text, u.created_at::date::text) AS "joiningDate",
              COALESCE(mp.membership_status, 'active') AS "membershipStatus",
              mp.left_date::text AS "leftDate"
       FROM users u
       LEFT JOIN member_profiles mp ON mp.user_id = u.id
       WHERE u.id = $1`,
      [req.user!.id],
    );
    return res.json({ user: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/auth/me', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    const body = z.object({
      displayName: z.string().trim().min(2).max(120),
      email: z.string().email().max(180).optional(),
      rollNo: z.string().trim().max(40).optional(),
      department: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(25).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Please enter valid profile details.' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      let nextEmail: string | null = null;
      if (req.user!.role === 'owner' && body.data.email) {
        const normalized = body.data.email.toLowerCase().trim();
        const dup = await client.query('SELECT 1 FROM users WHERE email = $1 AND id <> $2', [normalized, req.user!.id]);
        if (dup.rowCount) {
          await client.query('ROLLBACK');
          return res.status(409).json({ error: 'email_exists', message: 'This email is already in use by another account.' });
        }
        nextEmail = normalized;
      }

      if (nextEmail) {
        await client.query('UPDATE users SET display_name = $1, email = $2 WHERE id = $3', [body.data.displayName, nextEmail, req.user!.id]);
      } else {
        await client.query('UPDATE users SET display_name = $1 WHERE id = $2', [body.data.displayName, req.user!.id]);
      }

      if (req.user!.role !== 'owner') {
        await client.query(
          `INSERT INTO member_profiles (user_id, roll_no, department, phone, updated_at)
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (user_id) DO UPDATE
           SET roll_no = EXCLUDED.roll_no,
               department = EXCLUDED.department,
               phone = EXCLUDED.phone,
               updated_at = now()`,
          [req.user!.id, body.data.rollNo || null, body.data.department || null, body.data.phone || null],
        );
      }
      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'profile.updated',
        entityType: 'user',
        entityId: req.user!.id,
        meta: nextEmail ? { emailChanged: true } : {},
      });
      await client.query('COMMIT');
      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.display_name AS "displayName", u.role,
                mp.roll_no AS "rollNo", mp.department, mp.phone
         FROM users u
         LEFT JOIN member_profiles mp ON mp.user_id = u.id
         WHERE u.id = $1`,
        [req.user!.id],
      );
      return res.json({ user: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

// Verified password change (Admin/Owner only on profile)
router.post('/auth/change-password', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    const body = z.object({
      currentPassword: z.string().min(1).max(200),
      newPassword: z.string().min(8).max(200),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const { rows } = await pool.query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
    const valid = rows[0] && (await argon2.verify(rows[0].password_hash, body.data.currentPassword));
    if (!valid) return res.status(403).json({ error: 'wrong_current_password' });

    const hash = await argon2.hash(body.data.newPassword, { type: argon2.argon2id });
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, req.user!.id]);
    await pool.query('DELETE FROM app_sessions WHERE user_id = $1', [req.user!.id]);
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'auth.password_changed', entityType: 'user', entityId: req.user!.id });
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/auth/reset-password', authLimiter, async (req, res, next) => {
  try {
    const body = z.object({
      token: z.string().min(16).max(128).optional(),
      newPassword: z.string().min(8).max(200),
    }).safeParse(req.body);
    if (!body.success || !body.data.token) {
      return res.status(401).json({ error: 'reset_token_required' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ user_id: string; expires_at: Date; used_at: Date | null }>(
        'SELECT user_id, expires_at, used_at FROM reset_tokens WHERE token_hash = $1 FOR UPDATE',
        [hashToken(body.data.token)],
      );
      const tok = rows[0];
      if (!tok || tok.used_at || tok.expires_at.getTime() < Date.now()) {
        await client.query('ROLLBACK');
        return res.status(403).json({ error: 'invalid_or_expired_token' });
      }
      const hash = await argon2.hash(body.data.newPassword, { type: argon2.argon2id });
      await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, tok.user_id]);
      await client.query('UPDATE reset_tokens SET used_at = now() WHERE token_hash = $1', [hashToken(body.data.token)]);
      await client.query('DELETE FROM app_sessions WHERE user_id = $1', [tok.user_id]);
      await writeAudit(client, { actorUserId: tok.user_id, action: 'auth.password_reset_token', entityType: 'user', entityId: tok.user_id });
      await client.query('COMMIT');
      return res.json({ ok: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

/* ==================== BOOK CATALOG (P2) ==================== */
router.get('/books', requireAuth, async (req, res, next) => {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const dept = typeof req.query.department === 'string' ? req.query.department.trim() : '';
    const availableOnly = req.query.availableOnly === 'true';
    const includeArchived =
      req.query.includeArchived === 'true' && (req.user!.role === 'owner' || req.user!.role === 'librarian');

    const params: unknown[] = [];
    const clauses: string[] = [];
    if (!includeArchived) clauses.push('is_archived = false');
    if (availableOnly) clauses.push('available_qty > 0');
    if (dept) {
      params.push(dept);
      clauses.push(`LOWER(department) = LOWER($${params.length})`);
    }
    if (q) {
      params.push(`%${q}%`);
      const p = `$${params.length}`;
      clauses.push(`(title ILIKE ${p} OR authors ILIKE ${p} OR book_code ILIKE ${p} OR edition ILIKE ${p} OR department ILIKE ${p})`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT id, book_code AS "bookCode", title, authors, edition, department,
              total_qty AS "totalQty", available_qty AS "availableQty",
              price_paise AS "pricePaise",
              is_archived AS "isArchived", created_at AS "createdAt"
       FROM books ${where}
       ORDER BY title ASC`,
      params,
    );
    return res.json({ books: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/books', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    const body = z.object({
      bookCode: z.string().trim().min(2).max(40),
      title: z.string().trim().min(1).max(200),
      authors: z.string().trim().min(1).max(200),
      edition: z.string().trim().min(1).max(40).default('1st'),
      department: z.string().trim().min(1).max(80).default('General'),
      totalQty: z.coerce.number().int().min(0).max(10_000),
      priceRupees: z.coerce.number().min(0).max(100_000).default(0),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', details: body.error.flatten() });

    const pricePaise = Math.round(body.data.priceRupees * 100);
    const { rows } = await pool.query(
      `INSERT INTO books (book_code, title, authors, edition, department, total_qty, available_qty, price_paise)
       VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
       RETURNING id, book_code AS "bookCode", title, authors, edition, department,
                 total_qty AS "totalQty", available_qty AS "availableQty",
                 price_paise AS "pricePaise", is_archived AS "isArchived"`,
      [body.data.bookCode, body.data.title, body.data.authors, body.data.edition, body.data.department, body.data.totalQty, pricePaise],
    );
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'book.created', entityType: 'book', entityId: rows[0].id, meta: { bookCode: rows[0].bookCode, pricePaise } });
    return res.status(201).json({ book: rows[0] });
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') return res.status(409).json({ error: 'book_code_exists' });
    return next(err);
  }
});

router.patch('/books/:id', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      title: z.string().trim().min(1).max(200).optional(),
      authors: z.string().trim().min(1).max(200).optional(),
      edition: z.string().trim().min(1).max(40).optional(),
      department: z.string().trim().min(1).max(80).optional(),
      totalQty: z.coerce.number().int().min(0).max(10_000).optional(),
      priceRupees: z.coerce.number().min(0).max(100_000).optional(),
      isArchived: z.boolean().optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const cur = await client.query<{ total_qty: number; available_qty: number; price_paise: number }>(
        'SELECT total_qty, available_qty, price_paise FROM books WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      if (!cur.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      const issuedCount = cur.rows[0].total_qty - cur.rows[0].available_qty;
      const newTotal = body.data.totalQty ?? cur.rows[0].total_qty;
      if (newTotal < issuedCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'total_below_issued_count', issuedCount });
      }
      const newAvailable = newTotal - issuedCount;
      const newPricePaise = body.data.priceRupees !== undefined ? Math.round(body.data.priceRupees * 100) : cur.rows[0].price_paise;

      const { rows } = await client.query(
        `UPDATE books
         SET title = COALESCE($2, title),
             authors = COALESCE($3, authors),
             edition = COALESCE($4, edition),
             department = COALESCE($5, department),
             total_qty = $6,
             available_qty = $7,
             price_paise = $8,
             is_archived = COALESCE($9, is_archived),
             updated_at = now()
         WHERE id = $1
         RETURNING id, book_code AS "bookCode", title, authors, edition, department,
                   total_qty AS "totalQty", available_qty AS "availableQty",
                   price_paise AS "pricePaise", is_archived AS "isArchived"`,
        [
          req.params.id,
          body.data.title ?? null,
          body.data.authors ?? null,
          body.data.edition ?? null,
          body.data.department ?? null,
          newTotal,
          newAvailable,
          newPricePaise,
          body.data.isArchived ?? null,
        ],
      );
      await writeAudit(client, { actorUserId: req.user!.id, action: 'book.updated', entityType: 'book', entityId: req.params.id, meta: body.data });
      await client.query('COMMIT');
      return res.json({ book: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

// Soft-archive & restore APIs (Librarian only)
router.delete('/books/:id', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const { rowCount } = await pool.query(
      'UPDATE books SET is_archived = true, updated_at = now() WHERE id = $1',
      [req.params.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'book.archived', entityType: 'book', entityId: req.params.id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/books/:id/restore', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const { rowCount } = await pool.query(
      'UPDATE books SET is_archived = false, updated_at = now() WHERE id = $1',
      [req.params.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'book.restored', entityType: 'book', entityId: req.params.id });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/* ==================== LOANS, APPROVAL TX, RETURNS & FINES (P3–P5, S1–S3) ==================== */
router.get('/loans', requireAuth, async (req, res, next) => {
  try {
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const overdueOnly = req.query.overdue === 'true';
    const params: unknown[] = [];
    const clauses: string[] = [];

    if (req.user!.role === 'student') {
      params.push(req.user!.id);
      clauses.push(`l.user_id = $${params.length}`);
    } else if (req.user!.role === 'owner') {
      // Student borrow requests are handled strictly by Librarian, not Owner
      clauses.push(`l.status <> 'requested'`);
    }
    if (['requested', 'issued', 'returned', 'rejected', 'damaged'].includes(status)) {
      params.push(status);
      clauses.push(`l.status = $${params.length}`);
    }
    if (overdueOnly) {
      clauses.push(`l.status = 'issued' AND l.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date`);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT l.id, l.book_id AS "bookId", b.book_code AS "bookCode", b.title AS "bookTitle",
              b.price_paise AS "bookPricePaise",
              b.available_qty AS "availableQty",
              l.user_id AS "userId", u.display_name AS "memberName", u.email AS "memberEmail",
              l.status, l.requested_at AS "requestedAt",
              l.issue_date::text AS "issueDate",
              l.due_date::text AS "dueDate",
              l.returned_at AS "returnedAt", l.reject_reason AS "rejectReason",
              l.damage_note AS "damageNote", l.damage_amount_paise AS "damageAmountPaise",
              (l.status = 'issued' AND l.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS "isOverdue",
              CASE
                WHEN l.status = 'issued' AND l.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
                THEN ((now() AT TIME ZONE 'Asia/Kolkata')::date - l.due_date)::int
                ELSE 0
              END AS "overdueDays",
              CASE
                WHEN l.status = 'issued' AND l.due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date
                THEN ((now() AT TIME ZONE 'Asia/Kolkata')::date - l.due_date)::int * ${config.DAILY_FINE_PAISE}
                ELSE 0
              END AS "accruedFinePaise",
              (SELECT COALESCE(SUM(f.amount_paise), 0)::int FROM library_fines f WHERE f.loan_id = l.id) AS "finePaise",
              (SELECT CASE WHEN bool_or(f.status = 'unpaid') THEN 'unpaid' WHEN count(*) > 0 THEN 'paid' ELSE NULL END FROM library_fines f WHERE f.loan_id = l.id) AS "fineStatus"
       FROM book_loans l
       JOIN books b ON b.id = l.book_id
       JOIN users u ON u.id = l.user_id
       ${where}
       ORDER BY l.requested_at DESC`,
      params,
    );
    return res.json({ loans: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/loans/request', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const body = z.object({ bookId: z.string().uuid() }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const book = await client.query<{ available_qty: number; is_archived: boolean }>(
        'SELECT available_qty, is_archived FROM books WHERE id = $1',
        [body.data.bookId],
      );
      if (!book.rowCount || book.rows[0].is_archived) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'book_not_found' });
      }
      if (book.rows[0].available_qty <= 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'out_of_stock' });
      }
      const active = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM book_loans
         WHERE user_id = $1 AND status IN ('requested', 'issued')`,
        [req.user!.id],
      );
      if (Number(active.rows[0].cnt) >= config.MAX_LOANS_PER_STUDENT) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'loan_limit_reached', maxLoans: config.MAX_LOANS_PER_STUDENT });
      }
      const dup = await client.query(
        `SELECT 1 FROM book_loans WHERE user_id = $1 AND book_id = $2 AND status IN ('requested', 'issued')`,
        [req.user!.id, body.data.bookId],
      );
      if (dup.rowCount) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'duplicate_active_loan' });
      }
      const { rows } = await client.query(
        `INSERT INTO book_loans (book_id, user_id, status)
         VALUES ($1, $2, 'requested')
         RETURNING id, book_id AS "bookId", status, requested_at AS "requestedAt"`,
        [body.data.bookId, req.user!.id],
      );
      await writeAudit(client, { actorUserId: req.user!.id, action: 'loan.requested', entityType: 'book_loan', entityId: rows[0].id, meta: { bookId: body.data.bookId } });
      await client.query('COMMIT');
      return res.status(201).json({ loan: rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

// Atomic FOR UPDATE approval TX (Librarian only — student requests go strictly to Librarian)
router.post('/loans/:id/approve', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      issueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      durationDays: z.coerce.number().int().min(1).max(90).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Invalid issue/return date.' });
    const days = body.data.durationDays ?? config.LOAN_DURATION_DAYS;
    if (body.data.issueDate && body.data.dueDate && body.data.dueDate < body.data.issueDate) {
      return res.status(400).json({ error: 'invalid_date_range', message: 'Return date must be on or after the issue date.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const loanRes = await client.query<{ id: string; book_id: string; status: string }>(
        'SELECT id, book_id, status FROM book_loans WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      const loan = loanRes.rows[0];
      if (!loan) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      if (loan.status !== 'requested') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'loan_not_pending', status: loan.status });
      }

      const bookRes = await client.query<{ available_qty: number }>(
        'SELECT available_qty FROM books WHERE id = $1 FOR UPDATE',
        [loan.book_id],
      );
      if (!bookRes.rowCount || bookRes.rows[0].available_qty <= 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'out_of_stock' });
      }

      await client.query(
        'UPDATE books SET available_qty = available_qty - 1, updated_at = now() WHERE id = $1',
        [loan.book_id],
      );
      const updated = await client.query(
        `UPDATE book_loans
         SET status = 'issued',
             approved_by = $2,
             issue_date = COALESCE($4::date, (now() AT TIME ZONE 'Asia/Kolkata')::date),
             due_date = COALESCE($5::date, COALESCE($4::date, (now() AT TIME ZONE 'Asia/Kolkata')::date) + $3::int)
         WHERE id = $1
         RETURNING id, status, issue_date::text AS "issueDate", due_date::text AS "dueDate"`,
        [loan.id, req.user!.id, days, body.data.issueDate ?? null, body.data.dueDate ?? null],
      );
      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'loan.approved',
        entityType: 'book_loan',
        entityId: loan.id,
        meta: { bookId: loan.book_id, issueDate: updated.rows[0].issueDate, dueDate: updated.rows[0].dueDate },
      });
      await client.query('COMMIT');
      return res.json({ loan: updated.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

router.post('/loans/:id/reject', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({ reason: z.string().trim().max(250).optional() }).safeParse(req.body ?? {});
    const reason = body.success ? body.data.reason ?? null : null;

    const { rowCount, rows } = await pool.query(
      `UPDATE book_loans SET status = 'rejected', reject_reason = $2, approved_by = $3
       WHERE id = $1 AND status = 'requested'
       RETURNING id, status, reject_reason AS "rejectReason"`,
      [req.params.id, reason, req.user!.id],
    );
    if (!rowCount) return res.status(409).json({ error: 'loan_not_pending' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'loan.rejected', entityType: 'book_loan', entityId: req.params.id });
    return res.json({ loan: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Guarded return TX preventing double increment + exact INR fine calc (AC-04, AC-05)
router.post('/loans/:id/return', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const loanRes = await client.query<{
        id: string;
        book_id: string;
        user_id: string;
        status: string;
        overdue_days: number;
      }>(
        `SELECT id, book_id, user_id, status,
                GREATEST(0, ((now() AT TIME ZONE 'Asia/Kolkata')::date - due_date))::int AS overdue_days
         FROM book_loans
         WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      const loan = loanRes.rows[0];
      if (!loan) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      if (loan.status !== 'issued') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'loan_not_issued', status: loan.status });
      }

      await client.query(
        'UPDATE books SET available_qty = LEAST(total_qty, available_qty + 1), updated_at = now() WHERE id = $1',
        [loan.book_id],
      );
      await client.query(
        `UPDATE book_loans SET status = 'returned', returned_at = now(), returned_by = $2 WHERE id = $1`,
        [loan.id, req.user!.id],
      );

      const overdueDays = Math.max(0, loan.overdue_days ?? 0);
      const finePaise = overdueDays * config.DAILY_FINE_PAISE;
      let fine = null;
      if (finePaise > 0) {
        const fineRes = await client.query(
          `INSERT INTO library_fines (loan_id, user_id, overdue_days, amount_paise, status, fine_type, note)
           VALUES ($1, $2, $3, $4, 'unpaid', 'late', $5)
           ON CONFLICT (loan_id, fine_type) DO NOTHING
           RETURNING id, overdue_days AS "overdueDays", amount_paise AS "amountPaise", status, fine_type AS "fineType"`,
          [loan.id, loan.user_id, overdueDays, finePaise, `Late return: ${overdueDays} day(s) × ₹${config.DAILY_FINE_PAISE / 100}/day`],
        );
        fine = fineRes.rows[0] ?? null;
      }

      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'loan.returned',
        entityType: 'book_loan',
        entityId: loan.id,
        meta: { overdueDays, finePaise },
      });
      await client.query('COMMIT');
      return res.json({ ok: true, overdueDays, finePaise, fine });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

// Mark an issued book as Damaged/Lost: records damage charge (default book price), optional late fine, and removes 1 copy from total stock
router.post('/loans/:id/damage', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      damageAmountRupees: z.coerce.number().min(0).max(100_000),
      note: z.string().trim().max(300).optional(),
    }).safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Enter a valid damage charge amount.' });

    const damageAmountPaise = Math.round(body.data.damageAmountRupees * 100);
    const note = body.data.note?.trim() || 'Damaged book returned';

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const loanRes = await client.query<{
        id: string; book_id: string; user_id: string; status: string; overdue_days: number;
      }>(
        `SELECT id, book_id, user_id, status,
                GREATEST(0, ((now() AT TIME ZONE 'Asia/Kolkata')::date - due_date))::int AS overdue_days
         FROM book_loans WHERE id = $1 FOR UPDATE`,
        [req.params.id],
      );
      const loan = loanRes.rows[0];
      if (!loan) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      if (loan.status !== 'issued') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'loan_not_issued', message: 'Only currently issued books can be marked damaged.' });
      }

      // Permanently remove 1 copy from library total_qty (available_qty was already decremented at approval)
      await client.query(
        `UPDATE books
         SET total_qty = GREATEST(0, total_qty - 1),
             available_qty = LEAST(available_qty, GREATEST(0, total_qty - 1)),
             updated_at = now()
         WHERE id = $1`,
        [loan.book_id],
      );

      await client.query(
        `UPDATE book_loans
         SET status = 'damaged',
             returned_at = now(),
             returned_by = $2,
             damage_note = $3,
             damage_amount_paise = $4
         WHERE id = $1`,
        [loan.id, req.user!.id, note, damageAmountPaise],
      );

      if (damageAmountPaise > 0) {
        await client.query(
          `INSERT INTO library_fines (loan_id, user_id, overdue_days, amount_paise, status, fine_type, note)
           VALUES ($1, $2, 0, $3, 'unpaid', 'damage', $4)
           ON CONFLICT (loan_id, fine_type) DO UPDATE
           SET amount_paise = EXCLUDED.amount_paise, note = EXCLUDED.note`,
          [loan.id, loan.user_id, damageAmountPaise, note],
        );
      }

      const overdueDays = Math.max(0, loan.overdue_days ?? 0);
      const lateFinePaise = overdueDays * config.DAILY_FINE_PAISE;
      if (lateFinePaise > 0) {
        await client.query(
          `INSERT INTO library_fines (loan_id, user_id, overdue_days, amount_paise, status, fine_type, note)
           VALUES ($1, $2, $3, $4, 'unpaid', 'late', $5)
           ON CONFLICT (loan_id, fine_type) DO NOTHING`,
          [loan.id, loan.user_id, overdueDays, lateFinePaise, `Late return: ${overdueDays} day(s) × ₹${config.DAILY_FINE_PAISE / 100}/day`],
        );
      }

      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'loan.damaged',
        entityType: 'book_loan',
        entityId: loan.id,
        severity: 'warning',
        meta: { bookId: loan.book_id, damageAmountPaise, lateFinePaise, overdueDays, note, removedFromStock: true },
      });
      await client.query('COMMIT');
      return res.json({ ok: true, damageAmountPaise, lateFinePaise, overdueDays, removedFromStock: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

router.get('/fines', requireAuth, async (req, res, next) => {
  try {
    const params: unknown[] = [];
    let where = '';
    if (req.user!.role === 'student') {
      params.push(req.user!.id);
      where = `WHERE f.user_id = $1`;
    }
    const { rows } = await pool.query(
      `SELECT f.id, f.loan_id AS "loanId", b.title AS "bookTitle", b.book_code AS "bookCode",
              u.display_name AS "memberName", u.email AS "memberEmail",
              f.fine_type AS "fineType", f.note,
              f.overdue_days AS "overdueDays", f.amount_paise AS "amountPaise",
              f.status, f.paid_at AS "paidAt", f.paid_method AS "paidMethod",
              f.created_at AS "createdAt"
       FROM library_fines f
       JOIN book_loans l ON l.id = f.loan_id
       JOIN books b ON b.id = l.book_id
       JOIN users u ON u.id = f.user_id
       ${where}
       ORDER BY f.created_at DESC`,
      params,
    );
    return res.json({ fines: rows });
  } catch (err) {
    return next(err);
  }
});

router.patch('/fines/:id/pay', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      action: z.enum(['paid', 'waived']).default('paid'),
      method: z.enum(['cash', 'upi', 'card', 'waiver']).default('cash'),
    }).safeParse(req.body ?? {});
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const { rowCount, rows } = await pool.query(
      `UPDATE library_fines
       SET status = $2, paid_at = now(), paid_method = $3, settled_by = $4
       WHERE id = $1 AND status = 'unpaid'
       RETURNING id, status, paid_at AS "paidAt", paid_method AS "paidMethod", amount_paise AS "amountPaise"`,
      [req.params.id, body.data.action, body.data.method, req.user!.id],
    );
    if (!rowCount) return res.status(409).json({ error: 'fine_already_settled' });
    await writeAudit(pool, { actorUserId: req.user!.id, action: `fine.${body.data.action}`, entityType: 'library_fine', entityId: req.params.id, meta: body.data });
    return res.json({ fine: rows[0] });
  } catch (err) {
    return next(err);
  }
});

/* ==================== FEEDBACK (Shared Board + Replies by Admin/Librarian + Admin-Only Delete) ==================== */
router.get('/feedback', requireAuth, async (_req, res, next) => {
  try {
    const [fbRes, repRes] = await Promise.all([
      pool.query<{
        id: string; subject: string; message: string; status: string;
        staffNote: string | null; createdAt: string; memberName: string; memberRole: string;
      }>(
        `SELECT fb.id, fb.subject, fb.message, fb.status, fb.staff_note AS "staffNote",
                fb.created_at AS "createdAt", u.display_name AS "memberName", u.role AS "memberRole"
         FROM member_feedback fb
         JOIN users u ON u.id = fb.user_id
         ORDER BY fb.created_at DESC`,
      ),
      pool.query<{
        id: string; feedbackId: string; replyText: string;
        repliedByName: string; repliedByRole: string; createdAt: string;
      }>(
        `SELECT r.id, r.feedback_id AS "feedbackId", r.reply_text AS "replyText",
                u.display_name AS "repliedByName", u.role AS "repliedByRole",
                r.created_at AS "createdAt"
         FROM feedback_replies r
         JOIN users u ON u.id = r.replied_by
         ORDER BY r.created_at ASC`,
      ),
    ]);

    const repliesByFb = new Map<string, typeof repRes.rows>();
    for (const r of repRes.rows) {
      const list = repliesByFb.get(r.feedbackId) ?? [];
      list.push(r);
      repliesByFb.set(r.feedbackId, list);
    }

    const feedback = fbRes.rows.map((fb) => ({
      ...fb,
      replies: repliesByFb.get(fb.id) ?? [],
    }));
    return res.json({ feedback });
  } catch (err) {
    return next(err);
  }
});

router.post('/feedback/:id/reply', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      replyText: z.string().trim().min(1).max(2000),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Please type a reply message.' });

    const exists = await pool.query('SELECT 1 FROM member_feedback WHERE id = $1', [req.params.id]);
    if (!exists.rowCount) return res.status(404).json({ error: 'not_found', message: 'Feedback message not found.' });

    const { rows } = await pool.query(
      `INSERT INTO feedback_replies (feedback_id, replied_by, reply_text)
       VALUES ($1, $2, $3)
       RETURNING id, feedback_id AS "feedbackId", reply_text AS "replyText", created_at AS "createdAt"`,
      [req.params.id, req.user!.id, body.data.replyText],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'feedback.replied',
      entityType: 'member_feedback',
      entityId: req.params.id,
    });
    return res.status(201).json({ reply: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.delete('/feedback/:id', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const { rowCount } = await pool.query('DELETE FROM member_feedback WHERE id = $1', [req.params.id]);
    if (!rowCount) return res.status(404).json({ error: 'not_found', message: 'Feedback message not found.' });
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'feedback.deleted',
      entityType: 'member_feedback',
      entityId: req.params.id,
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

router.post('/feedback', requireAuth, async (req, res, next) => {
  try {
    const body = z.object({
      subject: z.string().trim().min(2).max(120),
      message: z.string().trim().min(5).max(2000),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });
    const { rows } = await pool.query(
      `INSERT INTO member_feedback (user_id, subject, message)
       VALUES ($1, $2, $3)
       RETURNING id, subject, message, status, created_at AS "createdAt"`,
      [req.user!.id, body.data.subject, body.data.message],
    );
    return res.status(201).json({ feedback: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/feedback/:id', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      status: z.enum(['open', 'reviewed', 'resolved']),
      staffNote: z.string().trim().max(500).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });
    const { rowCount, rows } = await pool.query(
      `UPDATE member_feedback SET status = $2, staff_note = COALESCE($3, staff_note)
       WHERE id = $1
       RETURNING id, status, staff_note AS "staffNote"`,
      [req.params.id, body.data.status, body.data.staffNote ?? null],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    return res.json({ feedback: rows[0] });
  } catch (err) {
    return next(err);
  }
});

/* ==================== OWNER: USERS, REPORTS & AUDIT (S4, S5) ==================== */
router.get('/admin/users', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT u.id, u.email, u.display_name AS "displayName", u.role,
              u.is_enabled AS "isEnabled", u.created_at AS "createdAt",
              mp.roll_no AS "rollNo", mp.department, mp.phone,
              COALESCE(mp.joining_date::text, u.created_at::date::text) AS "joiningDate",
              COALESCE(mp.membership_status, 'active') AS "membershipStatus",
              mp.left_date::text AS "leftDate"
       FROM users u
       LEFT JOIN member_profiles mp ON mp.user_id = u.id
       ORDER BY u.created_at DESC`,
    );
    return res.json({ users: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/users', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    const body = z.object({
      email: z.string().email().max(180),
      displayName: z.string().trim().min(2).max(120),
      password: z.string().min(8).max(200),
      role: z.enum(['owner', 'librarian', 'student']),
      rollNo: z.string().trim().max(40).optional(),
      department: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(25).optional(),
      joiningDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', details: body.error.flatten() });
    const email = body.data.email.toLowerCase().trim();
    const hash = await argon2.hash(body.data.password, { type: argon2.argon2id });

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{
        id: string; email: string; displayName: string; role: LibraryRole; isEnabled: boolean;
      }>(
        `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
         VALUES ($1, $2, $3, $4, true)
         RETURNING id, email, display_name AS "displayName", role, is_enabled AS "isEnabled"`,
        [email, body.data.displayName, hash, body.data.role],
      );
      const userId = rows[0].id;
      const mpRes = await client.query<{ joiningDate: string }>(
        `INSERT INTO member_profiles (user_id, roll_no, department, phone, joining_date, membership_status)
         VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), 'active')
         RETURNING joining_date::text AS "joiningDate"`,
        [userId, body.data.rollNo || null, body.data.department || null, body.data.phone || null, body.data.joiningDate || null],
      );
      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'user.provisioned',
        entityType: 'user',
        entityId: userId,
        meta: { role: body.data.role, rollNo: body.data.rollNo || null, department: body.data.department || null },
      });
      await client.query('COMMIT');
      return res.status(201).json({
        user: {
          ...rows[0],
          rollNo: body.data.rollNo || null,
          department: body.data.department || null,
          phone: body.data.phone || null,
          joiningDate: mpRes.rows[0].joiningDate,
          membershipStatus: 'active',
          leftDate: null,
        },
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err: unknown) {
    if ((err as { code?: string }).code === '23505') return res.status(409).json({ error: 'email_exists', message: 'Email already exists.' });
    return next(err);
  }
});

router.patch('/admin/users/:id/toggle', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    if (req.params.id === req.user!.id) {
      return res.status(409).json({ error: 'cannot_disable_self', message: 'You cannot disable your own account.' });
    }
    const { rows } = await pool.query<{ id: string; isEnabled: boolean }>(
      `UPDATE users SET is_enabled = NOT is_enabled WHERE id = $1
       RETURNING id, is_enabled AS "isEnabled"`,
      [req.params.id],
    );
    if (!rows.length) return res.status(404).json({ error: 'not_found', message: 'User not found.' });
    if (!rows[0].isEnabled) {
      await pool.query('DELETE FROM app_sessions WHERE user_id = $1', [req.params.id]);
    }
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: rows[0].isEnabled ? 'user.enabled' : 'user.disabled',
      entityType: 'user',
      entityId: req.params.id,
    });
    return res.json({ id: rows[0].id, isEnabled: rows[0].isEnabled });
  } catch (err) {
    return next(err);
  }
});

router.delete('/admin/users/:id', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    if (req.params.id === req.user!.id) {
      return res.status(409).json({ error: 'cannot_delete_self', message: 'You cannot delete your own account.' });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existing = await client.query<{ id: string; email: string; role: string }>(
        'SELECT id, email, role FROM users WHERE id = $1 FOR UPDATE',
        [req.params.id],
      );
      if (!existing.rowCount) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found', message: 'User not found.' });
      }

      const activeLoans = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM book_loans WHERE user_id = $1 AND status = 'issued'`,
        [req.params.id],
      );
      if (Number(activeLoans.rows[0].cnt) > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'user_has_active_loans',
          message: 'Cannot delete user with active issued books. Return books or disable account instead.',
        });
      }

      const unpaidFines = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM library_fines WHERE user_id = $1 AND status = 'unpaid'`,
        [req.params.id],
      );
      if (Number(unpaidFines.rows[0].cnt) > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({
          error: 'user_has_unpaid_fines',
          message: 'Cannot delete user with unpaid fines. Settle fines or disable account instead.',
        });
      }

      await client.query('DELETE FROM library_fines WHERE user_id = $1', [req.params.id]);
      await client.query('DELETE FROM book_loans WHERE user_id = $1', [req.params.id]);
      await client.query('DELETE FROM users WHERE id = $1', [req.params.id]);
      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'user.deleted',
        entityType: 'user',
        entityId: req.params.id,
        meta: { email: existing.rows[0].email, role: existing.rows[0].role },
      });
      await client.query('COMMIT');
      return res.json({ ok: true });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

router.post('/admin/users/:id/reset-token', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const rawToken = newOpaqueToken();
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000);
    await pool.query(
      'INSERT INTO reset_tokens (token_hash, user_id, created_by, expires_at) VALUES ($1, $2, $3, $4)',
      [hashToken(rawToken), req.params.id, req.user!.id, expiresAt],
    );
    await writeAudit(pool, { actorUserId: req.user!.id, action: 'auth.reset_token_issued', entityType: 'user', entityId: req.params.id });
    return res.status(201).json({ resetToken: rawToken, expiresAt });
  } catch (err) {
    return next(err);
  }
});

/* ==================== LIBRARIAN -> ADMIN BOOK STOCK ORDERS ==================== */
router.get('/stock-requests', requireAuth, requireRole('owner', 'librarian'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT sr.id,
              sr.requested_by AS "requestedBy",
              req_u.display_name AS "requestedByName",
              sr.book_id AS "bookId",
              sr.book_code AS "bookCode",
              sr.book_title AS "bookTitle",
              sr.authors,
              sr.edition,
              sr.department,
              sr.requested_qty AS "requestedQty",
              sr.request_note AS "requestNote",
              sr.status,
              sr.sent_qty AS "sentQty",
              sr.unit_price_paise AS "unitPricePaise",
              sr.admin_note AS "adminNote",
              resp_u.display_name AS "respondedByName",
              sr.responded_at AS "respondedAt",
              sr.created_at AS "createdAt"
       FROM book_stock_requests sr
       JOIN users req_u ON req_u.id = sr.requested_by
       LEFT JOIN users resp_u ON resp_u.id = sr.responded_by
       ORDER BY CASE WHEN sr.status = 'pending' THEN 0 ELSE 1 END, sr.created_at DESC`,
    );
    return res.json({ requests: rows });
  } catch (err) {
    return next(err);
  }
});

router.post('/stock-requests', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    const body = z.object({
      bookId: z.string().uuid().nullable().optional(),
      bookCode: z.string().trim().max(40).optional(),
      bookTitle: z.string().trim().min(1).max(200).optional(),
      authors: z.string().trim().max(200).optional(),
      edition: z.string().trim().max(40).optional(),
      department: z.string().trim().max(80).optional(),
      requestedQty: z.coerce.number().int().min(1).max(1000),
      requestNote: z.string().trim().max(400).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Please enter valid book order details.' });

    let bookId: string | null = null;
    let bookCode = body.data.bookCode?.trim() || null;
    let bookTitle = body.data.bookTitle?.trim() || '';
    let authors = body.data.authors?.trim() || 'Unknown';
    let edition = body.data.edition?.trim() || '1st';
    let department = body.data.department?.trim() || 'General';

    if (body.data.bookId) {
      const bRes = await pool.query<{ id: string; book_code: string; title: string; authors: string; edition: string; department: string }>(
        'SELECT id, book_code, title, authors, edition, department FROM books WHERE id = $1',
        [body.data.bookId],
      );
      if (!bRes.rowCount) return res.status(404).json({ error: 'book_not_found', message: 'Selected book not found.' });
      const b = bRes.rows[0];
      bookId = b.id;
      bookCode = b.book_code;
      bookTitle = b.title;
      authors = b.authors;
      edition = b.edition;
      department = b.department;
    } else if (!bookTitle) {
      return res.status(400).json({ error: 'missing_title', message: 'Select an existing book or enter a book name.' });
    }

    const { rows } = await pool.query(
      `INSERT INTO book_stock_requests
        (requested_by, book_id, book_code, book_title, authors, edition, department, requested_qty, request_note, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')
       RETURNING id, book_title AS "bookTitle", requested_qty AS "requestedQty", status, created_at AS "createdAt"`,
      [req.user!.id, bookId, bookCode, bookTitle, authors, edition, department, body.data.requestedQty, body.data.requestNote || null],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'stock_request.created',
      entityType: 'book_stock_request',
      entityId: rows[0].id,
      meta: { bookTitle, requestedQty: body.data.requestedQty },
    });
    return res.status(201).json({ request: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Admin fulfills Librarian's order: sends exact qty (can be less/equal/more than requested!) + unit price per book
router.post('/stock-requests/:id/fulfill', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      sentQty: z.coerce.number().int().min(1).max(10_000),
      unitPriceRupees: z.coerce.number().min(0).max(100_000),
      bookCode: z.string().trim().max(40).optional(),
      adminNote: z.string().trim().max(400).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Enter valid sent quantity and price per book.' });

    const unitPricePaise = Math.round(body.data.unitPriceRupees * 100);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const srRes = await client.query<{
        id: string; book_id: string | null; book_code: string | null; book_title: string;
        authors: string; edition: string; department: string; requested_qty: number; status: string;
      }>('SELECT * FROM book_stock_requests WHERE id = $1 FOR UPDATE', [req.params.id]);
      const sr = srRes.rows[0];
      if (!sr) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'not_found' });
      }
      if (sr.status !== 'pending') {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'already_processed', message: 'This stock order has already been processed.' });
      }

      let targetBookId = sr.book_id;
      const desiredCode = body.data.bookCode?.trim() || sr.book_code || `BK-${Math.floor(1000 + Math.random() * 9000)}`;

      if (targetBookId) {
        const up = await client.query(
          `UPDATE books
           SET total_qty = total_qty + $2,
               available_qty = available_qty + $2,
               price_paise = CASE WHEN $3 > 0 THEN $3 ELSE price_paise END,
               is_archived = false,
               updated_at = now()
           WHERE id = $1`,
          [targetBookId, body.data.sentQty, unitPricePaise],
        );
        if (!up.rowCount) targetBookId = null;
      }

      if (!targetBookId) {
        const byCode = await client.query<{ id: string }>('SELECT id FROM books WHERE LOWER(book_code) = LOWER($1)', [desiredCode]);
        if (byCode.rowCount) {
          targetBookId = byCode.rows[0].id;
          await client.query(
            `UPDATE books
             SET total_qty = total_qty + $2,
                 available_qty = available_qty + $2,
                 price_paise = CASE WHEN $3 > 0 THEN $3 ELSE price_paise END,
                 is_archived = false,
                 updated_at = now()
             WHERE id = $1`,
            [targetBookId, body.data.sentQty, unitPricePaise],
          );
        } else {
          const ins = await client.query<{ id: string }>(
            `INSERT INTO books (book_code, title, authors, edition, department, total_qty, available_qty, price_paise)
             VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
             RETURNING id`,
            [desiredCode, sr.book_title, sr.authors || 'Unknown', sr.edition || '1st', sr.department || 'General', body.data.sentQty, unitPricePaise],
          );
          targetBookId = ins.rows[0].id;
        }
      }

      await client.query(
        `UPDATE book_stock_requests
         SET status = 'sent',
             book_id = $2,
             book_code = COALESCE(book_code, $3),
             sent_qty = $4,
             unit_price_paise = $5,
             admin_note = $6,
             responded_by = $7,
             responded_at = now()
         WHERE id = $1`,
        [sr.id, targetBookId, desiredCode, body.data.sentQty, unitPricePaise, body.data.adminNote || null, req.user!.id],
      );

      await writeAudit(client, {
        actorUserId: req.user!.id,
        action: 'stock_request.fulfilled',
        entityType: 'book_stock_request',
        entityId: sr.id,
        meta: { bookId: targetBookId, requestedQty: sr.requested_qty, sentQty: body.data.sentQty, unitPricePaise },
      });
      await client.query('COMMIT');
      return res.json({ ok: true, bookId: targetBookId, sentQty: body.data.sentQty, unitPricePaise });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    return next(err);
  }
});

router.post('/stock-requests/:id/reject', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({ adminNote: z.string().trim().max(400).optional() }).safeParse(req.body ?? {});
    const { rowCount } = await pool.query(
      `UPDATE book_stock_requests
       SET status = 'rejected', admin_note = $2, responded_by = $3, responded_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [req.params.id, body.success ? body.data.adminNote || null : null, req.user!.id],
    );
    if (!rowCount) return res.status(409).json({ error: 'already_processed' });
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'stock_request.rejected',
      entityType: 'book_stock_request',
      entityId: req.params.id,
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/* ==================== MONTHLY LIBRARY EXPENSES (Librarian submits -> Admin approves/tracks) ==================== */
router.get('/expenses', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    const rawMonth = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const filterMonth = /^\d{4}-\d{2}$/.test(rawMonth) ? rawMonth : null;

    const params: unknown[] = [];
    let where = '';
    if (filterMonth) {
      params.push(filterMonth);
      where = `WHERE e.expense_month = $1`;
    }

    const [expensesRes, monthlyRes] = await Promise.all([
      pool.query<{
        id: string; expenseMonth: string; category: string; title: string;
        amountPaise: number; expenseDate: string; notes: string | null;
        status: 'pending' | 'approved' | 'rejected';
        submittedBy: string; submittedByName: string;
        reviewedByName: string | null; adminNote: string | null;
        reviewedAt: string | null; createdAt: string;
      }>(
        `SELECT e.id, e.expense_month AS "expenseMonth", e.category, e.title,
                e.amount_paise AS "amountPaise", e.expense_date::text AS "expenseDate",
                e.notes, e.status, e.submitted_by AS "submittedBy",
                sub_u.display_name AS "submittedByName",
                rev_u.display_name AS "reviewedByName",
                e.admin_note AS "adminNote",
                e.reviewed_at AS "reviewedAt",
                e.created_at AS "createdAt"
         FROM library_expenses e
         JOIN users sub_u ON sub_u.id = e.submitted_by
         LEFT JOIN users rev_u ON rev_u.id = e.reviewed_by
         ${where}
         ORDER BY e.expense_month DESC, e.expense_date DESC, e.created_at DESC`,
        params,
      ),
      pool.query<{
        month: string; totalPaise: string; approvedPaise: string; pendingPaise: string; count: number;
      }>(
        `SELECT expense_month AS month,
                COALESCE(SUM(CASE WHEN status <> 'rejected' THEN amount_paise ELSE 0 END), 0)::bigint::text AS "totalPaise",
                COALESCE(SUM(CASE WHEN status = 'approved' THEN amount_paise ELSE 0 END), 0)::bigint::text AS "approvedPaise",
                COALESCE(SUM(CASE WHEN status = 'pending' THEN amount_paise ELSE 0 END), 0)::bigint::text AS "pendingPaise",
                count(*)::int AS count
         FROM library_expenses
         GROUP BY expense_month
         ORDER BY expense_month DESC
         LIMIT 24`,
      ),
    ]);

    const expenses = expensesRes.rows;
    const summary = expenses.reduce((acc, e) => {
      acc.count += 1;
      if (e.status === 'approved') { acc.approvedPaise += e.amountPaise; acc.totalPaise += e.amountPaise; }
      else if (e.status === 'pending') { acc.pendingPaise += e.amountPaise; acc.totalPaise += e.amountPaise; }
      else if (e.status === 'rejected') { acc.rejectedPaise += e.amountPaise; }
      return acc;
    }, { totalPaise: 0, approvedPaise: 0, pendingPaise: 0, rejectedPaise: 0, count: 0 });

    const monthlyTotals = monthlyRes.rows.map((m) => ({
      month: m.month,
      totalPaise: Number(m.totalPaise),
      approvedPaise: Number(m.approvedPaise),
      pendingPaise: Number(m.pendingPaise),
      count: m.count,
    }));

    return res.json({ month: filterMonth || 'all', summary, monthlyTotals, expenses });
  } catch (err) {
    return next(err);
  }
});

router.post('/expenses', requireAuth, requireRole('librarian'), async (req, res, next) => {
  try {
    const body = z.object({
      expenseMonth: z.string().regex(/^\d{4}-\d{2}$/),
      category: z.string().trim().min(2).max(60),
      title: z.string().trim().min(2).max(160),
      amountRupees: z.coerce.number().positive().max(10_000_000),
      expenseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      notes: z.string().trim().max(400).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Please enter valid expense details.' });

    const amountPaise = Math.round(body.data.amountRupees * 100);
    const { rows } = await pool.query(
      `INSERT INTO library_expenses (expense_month, category, title, amount_paise, expense_date, notes, status, submitted_by)
       VALUES ($1, $2, $3, $4, COALESCE($5::date, CURRENT_DATE), $6, 'pending', $7)
       RETURNING id, expense_month AS "expenseMonth", category, title, amount_paise AS "amountPaise", status`,
      [body.data.expenseMonth, body.data.category, body.data.title, amountPaise, body.data.expenseDate || null, body.data.notes || null, req.user!.id],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'expense.submitted',
      entityType: 'library_expense',
      entityId: rows[0].id,
      meta: { month: body.data.expenseMonth, category: body.data.category, amountPaise },
    });
    return res.status(201).json({ expense: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.patch('/expenses/:id/review', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      status: z.enum(['approved', 'rejected']),
      adminNote: z.string().trim().max(400).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const { rowCount, rows } = await pool.query(
      `UPDATE library_expenses
       SET status = $2, admin_note = COALESCE($3, admin_note), reviewed_by = $4, reviewed_at = now()
       WHERE id = $1
       RETURNING id, status`,
      [req.params.id, body.data.status, body.data.adminNote || null, req.user!.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: `expense.${body.data.status}`,
      entityType: 'library_expense',
      entityId: req.params.id,
    });
    return res.json({ expense: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.delete('/expenses/:id', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const isOwner = req.user!.role === 'owner';
    const { rowCount } = await pool.query(
      isOwner
        ? 'DELETE FROM library_expenses WHERE id = $1'
        : `DELETE FROM library_expenses WHERE id = $1 AND submitted_by = $2 AND status = 'pending'`,
      isOwner ? [req.params.id] : [req.params.id, req.user!.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found', message: 'Expense not found or cannot be deleted.' });
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'expense.deleted',
      entityType: 'library_expense',
      entityId: req.params.id,
    });
    return res.json({ ok: true });
  } catch (err) {
    return next(err);
  }
});

/* ==================== ADMIN REPORTS ==================== */
router.get('/admin/reports', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const [kpis, topBooks, damagedBooks] = await Promise.all([
      pool.query(`
        SELECT
          (SELECT count(*)::int FROM books WHERE is_archived = false) AS "totalTitles",
          (SELECT COALESCE(SUM(total_qty), 0)::int FROM books WHERE is_archived = false) AS "totalCopies",
          (SELECT COALESCE(SUM(available_qty), 0)::int FROM books WHERE is_archived = false) AS "availableCopies",
          (SELECT COALESCE(SUM(total_qty * price_paise), 0)::bigint::text FROM books WHERE is_archived = false) AS "totalInventoryValuePaise",
          (SELECT count(*)::int FROM book_loans WHERE status = 'requested') AS "pendingRequests",
          (SELECT count(*)::int FROM book_loans WHERE status = 'issued') AS "activeIssued",
          (SELECT count(*)::int FROM book_loans WHERE status = 'issued' AND due_date < (now() AT TIME ZONE 'Asia/Kolkata')::date) AS "overdueCount",
          (SELECT count(*)::int FROM book_loans WHERE status = 'damaged') AS "damagedCount",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_fines WHERE status = 'paid') AS "collectedFinePaise",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_fines WHERE status = 'unpaid') AS "unpaidFinePaise",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_fines WHERE fine_type = 'damage') AS "damageFinePaise",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_fines WHERE fine_type = 'late') AS "lateFinePaise",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_fees WHERE status = 'paid') AS "collectedFeePaise",
          (SELECT COALESCE(SUM(amount_paise), 0)::int FROM library_expenses WHERE status = 'approved') AS "approvedExpensePaise",
          (SELECT count(*)::int FROM users u LEFT JOIN member_profiles mp ON mp.user_id = u.id WHERE u.role = 'student' AND COALESCE(mp.membership_status, 'active') = 'active') AS "activeStudents",
          (SELECT count(*)::int FROM users u LEFT JOIN member_profiles mp ON mp.user_id = u.id WHERE u.role = 'student' AND mp.membership_status = 'left') AS "leftStudents"
      `),
      pool.query(`
        SELECT b.id, b.book_code AS "bookCode", b.title, b.authors,
               b.total_qty AS "totalQty", b.available_qty AS "availableQty", b.price_paise AS "pricePaise",
               count(l.id)::int AS "loanCount"
        FROM books b
        LEFT JOIN book_loans l ON l.book_id = b.id AND l.status IN ('issued', 'returned', 'damaged')
        WHERE b.is_archived = false
        GROUP BY b.id
        ORDER BY "loanCount" DESC, b.title ASC
        LIMIT 20
      `),
      pool.query(`
        SELECT l.id, b.book_code AS "bookCode", b.title AS "bookTitle", u.display_name AS "memberName",
               COALESCE(l.damage_amount_paise, 0)::int AS "damageAmountPaise",
               l.damage_note AS "damageNote", l.returned_at AS "returnedAt",
               (SELECT status FROM library_fines f WHERE f.loan_id = l.id AND f.fine_type = 'damage' LIMIT 1) AS "paymentStatus"
        FROM book_loans l
        JOIN books b ON b.id = l.book_id
        JOIN users u ON u.id = l.user_id
        WHERE l.status = 'damaged'
        ORDER BY l.returned_at DESC NULLS LAST
        LIMIT 30
      `),
    ]);
    const kpiRow = kpis.rows[0] as Record<string, unknown>;
    return res.json({
      kpis: { ...kpiRow, totalInventoryValuePaise: Number(kpiRow.totalInventoryValuePaise ?? 0) },
      topBooks: topBooks.rows,
      damagedBooks: damagedBooks.rows,
    });
  } catch (err) {
    return next(err);
  }
});

/* ==================== LIBRARY FEES & MEMBERSHIP (Joining Date / Left Library) ==================== */
async function getFeeSettings() {
  const { rows } = await pool.query<{ feeAmountPaise: number; feeType: 'monthly' | 'yearly'; updatedAt: string }>(
    `SELECT fee_amount_paise AS "feeAmountPaise", fee_type AS "feeType", updated_at AS "updatedAt"
     FROM library_settings WHERE id = 1`,
  );
  return rows[0] ?? { feeAmountPaise: 50000, feeType: 'monthly' as const, updatedAt: new Date().toISOString() };
}

function defaultPeriodFor(feeType: 'monthly' | 'yearly'): string {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  const y = ist.getUTCFullYear();
  if (feeType === 'yearly') return String(y);
  const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

router.get('/fees/settings', requireAuth, async (_req, res, next) => {
  try {
    const settings = await getFeeSettings();
    return res.json({ settings });
  } catch (err) {
    return next(err);
  }
});

router.patch('/fees/settings', requireAuth, requireRole('owner'), async (req, res, next) => {
  try {
    const body = z.object({
      feeAmountRupees: z.coerce.number().min(0).max(1_000_000),
      feeType: z.enum(['monthly', 'yearly']),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Enter a valid fee amount and type.' });

    const paise = Math.round(body.data.feeAmountRupees * 100);
    const { rows } = await pool.query(
      `INSERT INTO library_settings (id, fee_amount_paise, fee_type, updated_by, updated_at)
       VALUES (1, $1, $2, $3, now())
       ON CONFLICT (id) DO UPDATE
       SET fee_amount_paise = EXCLUDED.fee_amount_paise,
           fee_type = EXCLUDED.fee_type,
           updated_by = EXCLUDED.updated_by,
           updated_at = now()
       RETURNING fee_amount_paise AS "feeAmountPaise", fee_type AS "feeType", updated_at AS "updatedAt"`,
      [paise, body.data.feeType, req.user!.id],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'fees.settings_updated',
      entityType: 'library_settings',
      entityId: '1',
      meta: { feeAmountPaise: paise, feeType: body.data.feeType },
    });
    return res.json({ settings: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Student-scoped view: only their own joining date, membership status, and fee status
router.get('/fees/my', requireAuth, async (req, res, next) => {
  try {
    const settings = await getFeeSettings();
    const periodLabel = defaultPeriodFor(settings.feeType);
    const [profileRes, currentRes, historyRes] = await Promise.all([
      pool.query<{ joiningDate: string; membershipStatus: 'active' | 'left'; leftDate: string | null }>(
        `SELECT COALESCE(mp.joining_date::text, u.created_at::date::text) AS "joiningDate",
                COALESCE(mp.membership_status, 'active') AS "membershipStatus",
                mp.left_date::text AS "leftDate"
         FROM users u
         LEFT JOIN member_profiles mp ON mp.user_id = u.id
         WHERE u.id = $1`,
        [req.user!.id],
      ),
      pool.query(
        `SELECT id, period_label AS "periodLabel", plan_type AS "planType",
                amount_paise AS "amountPaise", status, paid_method AS "paidMethod",
                paid_at AS "paidAt"
         FROM library_fees
         WHERE user_id = $1 AND period_label = $2`,
        [req.user!.id, periodLabel],
      ),
      pool.query(
        `SELECT id, user_id AS "userId", period_label AS "periodLabel", plan_type AS "planType",
                amount_paise AS "amountPaise", status, paid_method AS "paidMethod",
                paid_at AS "paidAt", created_at AS "createdAt"
         FROM library_fees
         WHERE user_id = $1
         ORDER BY period_label DESC, created_at DESC`,
        [req.user!.id],
      ),
    ]);

    const current = currentRes.rows[0] ?? null;
    return res.json({
      profile: profileRes.rows[0] ?? { joiningDate: null, membershipStatus: 'active', leftDate: null },
      settings,
      periodLabel,
      currentStatus: current?.status === 'paid' ? 'paid' : 'pending',
      currentPayment: current,
      history: historyRes.rows,
    });
  } catch (err) {
    return next(err);
  }
});

// Owner & Librarian view: all students with joining date, left status, and fee paid/pending
router.get('/fees/students', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    const settings = await getFeeSettings();
    const rawPeriod = typeof req.query.period === 'string' ? req.query.period.trim() : '';
    const periodOk = /^\d{4}(-\d{2})?$/.test(rawPeriod);
    const periodLabel = periodOk ? rawPeriod : defaultPeriodFor(settings.feeType);

    const [studentsRes, recentRes] = await Promise.all([
      pool.query<{
        userId: string;
        displayName: string;
        email: string;
        rollNo: string | null;
        department: string | null;
        phone: string | null;
        joiningDate: string;
        membershipStatus: 'active' | 'left';
        leftDate: string | null;
        feeId: string | null;
        feeStatus: 'paid' | 'pending';
        planType: 'monthly' | 'yearly';
        amountPaise: number;
        paidMethod: 'cash' | 'online' | null;
        paidAt: string | null;
      }>(
        `SELECT u.id AS "userId", u.display_name AS "displayName", u.email,
                mp.roll_no AS "rollNo", mp.department, mp.phone,
                COALESCE(mp.joining_date::text, u.created_at::date::text) AS "joiningDate",
                COALESCE(mp.membership_status, 'active') AS "membershipStatus",
                mp.left_date::text AS "leftDate",
                f.id AS "feeId",
                CASE WHEN f.status = 'paid' THEN 'paid' ELSE 'pending' END AS "feeStatus",
                COALESCE(f.plan_type, $2) AS "planType",
                COALESCE(f.amount_paise, $3::int) AS "amountPaise",
                f.paid_method AS "paidMethod",
                f.paid_at AS "paidAt"
         FROM users u
         LEFT JOIN member_profiles mp ON mp.user_id = u.id
         LEFT JOIN library_fees f ON f.user_id = u.id AND f.period_label = $1
         WHERE u.role = 'student'
         ORDER BY COALESCE(mp.membership_status, 'active') ASC, u.display_name ASC`,
        [periodLabel, settings.feeType, settings.feeAmountPaise],
      ),
      pool.query(
        `SELECT f.id, f.user_id AS "userId", u.display_name AS "studentName", mp.roll_no AS "rollNo",
                f.period_label AS "periodLabel", f.plan_type AS "planType",
                f.amount_paise AS "amountPaise", f.status, f.paid_method AS "paidMethod",
                f.paid_at AS "paidAt", r.display_name AS "recordedByName",
                f.created_at AS "createdAt"
         FROM library_fees f
         JOIN users u ON u.id = f.user_id
         LEFT JOIN member_profiles mp ON mp.user_id = u.id
         LEFT JOIN users r ON r.id = f.recorded_by
         WHERE f.status = 'paid'
         ORDER BY f.paid_at DESC NULLS LAST, f.created_at DESC
         LIMIT 50`,
      ),
    ]);

    const students = studentsRes.rows;
    const summary = students.reduce((acc, s) => {
      if (s.membershipStatus === 'left') acc.leftStudents += 1;
      else {
        acc.activeStudents += 1;
        if (s.feeStatus === 'paid') acc.paidCount += 1;
        else acc.pendingCount += 1;
      }
      if (s.feeStatus === 'paid') {
        acc.collectedPaise += s.amountPaise;
        if (s.paidMethod === 'cash') acc.cashCollectedPaise += s.amountPaise;
        if (s.paidMethod === 'online') acc.onlineCollectedPaise += s.amountPaise;
      }
      return acc;
    }, {
      activeStudents: 0,
      leftStudents: 0,
      paidCount: 0,
      pendingCount: 0,
      collectedPaise: 0,
      cashCollectedPaise: 0,
      onlineCollectedPaise: 0,
    });

    return res.json({ settings, periodLabel, summary, students, recentPayments: recentRes.rows });
  } catch (err) {
    return next(err);
  }
});

// Librarian or Owner marks student's fee as Paid via Cash or Online
router.post('/fees/collect', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    const body = z.object({
      userId: z.string().uuid(),
      periodLabel: z.string().regex(/^\d{4}(-\d{2})?$/),
      paidMethod: z.enum(['cash', 'online']),
      notes: z.string().trim().max(250).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input', message: 'Invalid fee payment input.' });

    const student = await pool.query<{ id: string; role: string }>('SELECT id, role FROM users WHERE id = $1', [body.data.userId]);
    if (!student.rowCount || student.rows[0].role !== 'student') {
      return res.status(404).json({ error: 'student_not_found', message: 'Student not found.' });
    }

    const settings = await getFeeSettings();
    const { rows } = await pool.query(
      `INSERT INTO library_fees (user_id, period_label, plan_type, amount_paise, status, paid_method, paid_at, recorded_by, notes)
       VALUES ($1, $2, $3, $4, 'paid', $5, now(), $6, $7)
       ON CONFLICT (user_id, period_label) DO UPDATE
       SET status = 'paid',
           plan_type = EXCLUDED.plan_type,
           amount_paise = EXCLUDED.amount_paise,
           paid_method = EXCLUDED.paid_method,
           paid_at = now(),
           recorded_by = EXCLUDED.recorded_by,
           notes = COALESCE(EXCLUDED.notes, library_fees.notes)
       RETURNING id, user_id AS "userId", period_label AS "periodLabel", plan_type AS "planType",
                 amount_paise AS "amountPaise", status, paid_method AS "paidMethod", paid_at AS "paidAt"`,
      [body.data.userId, body.data.periodLabel, settings.feeType, settings.feeAmountPaise, body.data.paidMethod, req.user!.id, body.data.notes ?? null],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'fees.collected',
      entityType: 'library_fee',
      entityId: rows[0].id,
      meta: { studentId: body.data.userId, periodLabel: body.data.periodLabel, method: body.data.paidMethod, amountPaise: settings.feeAmountPaise },
    });
    return res.json({ payment: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Revert fee payment to Pending if marked paid by mistake
router.patch('/fees/:id/undo', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const { rowCount, rows } = await pool.query(
      `UPDATE library_fees
       SET status = 'pending', paid_method = NULL, paid_at = NULL, recorded_by = $2
       WHERE id = $1
       RETURNING id, status`,
      [req.params.id, req.user!.id],
    );
    if (!rowCount) return res.status(404).json({ error: 'not_found' });
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: 'fees.reverted_pending',
      entityType: 'library_fee',
      entityId: req.params.id,
    });
    return res.json({ payment: rows[0] });
  } catch (err) {
    return next(err);
  }
});

// Mark student as Left Library or Rejoin
router.patch('/students/:id/membership', requireAuth, requireRole('owner', 'librarian'), async (req, res, next) => {
  try {
    if (!uuidSchema.safeParse(req.params.id).success) return res.status(400).json({ error: 'invalid_id' });
    const body = z.object({
      status: z.enum(['active', 'left']),
      leftDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    }).safeParse(req.body);
    if (!body.success) return res.status(400).json({ error: 'invalid_input' });

    const student = await pool.query<{ id: string; role: string }>('SELECT id, role FROM users WHERE id = $1', [req.params.id]);
    if (!student.rowCount || student.rows[0].role !== 'student') {
      return res.status(404).json({ error: 'student_not_found' });
    }

    const { rows } = await pool.query(
      `INSERT INTO member_profiles (user_id, membership_status, left_date, updated_at)
       VALUES ($1, $2, CASE WHEN $2 = 'left' THEN COALESCE($3::date, CURRENT_DATE) ELSE NULL END, now())
       ON CONFLICT (user_id) DO UPDATE
       SET membership_status = EXCLUDED.membership_status,
           left_date = CASE WHEN EXCLUDED.membership_status = 'left' THEN COALESCE($3::date, CURRENT_DATE) ELSE NULL END,
           updated_at = now()
       RETURNING user_id AS "userId", membership_status AS "membershipStatus",
                 joining_date::text AS "joiningDate", left_date::text AS "leftDate"`,
      [req.params.id, body.data.status, body.data.leftDate || null],
    );
    await writeAudit(pool, {
      actorUserId: req.user!.id,
      action: body.data.status === 'left' ? 'student.left_library' : 'student.rejoined_library',
      entityType: 'user',
      entityId: req.params.id,
    });
    return res.json({ member: rows[0] });
  } catch (err) {
    return next(err);
  }
});

router.get('/admin/audit', requireAuth, requireRole('owner'), async (_req, res, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT a.id, a.action, a.entity_type AS "entityType", a.entity_id AS "entityId",
              a.status, a.severity, a.meta, a.created_at AS "createdAt",
              u.display_name AS "actorName", u.email AS "actorEmail"
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_user_id
       ORDER BY a.created_at DESC
       LIMIT 100`,
    );
    return res.json({ events: rows });
  } catch (err) {
    return next(err);
  }
});
