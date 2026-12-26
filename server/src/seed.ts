import 'dotenv/config';
import argon2 from 'argon2';
import { pool } from './db.js';

const ownerEmail = (process.env.OWNER_EMAIL || 'owner@library.local').toLowerCase().trim();
const ownerName = process.env.OWNER_NAME || 'Library Owner';
const ownerPassword = process.env.OWNER_PASSWORD || 'ChangeMe-Library-Owner-2026!';

const sampleBooks = [
  ['CS-101', 'Clean Code', 'Robert C. Martin', '1st', 'Computer Science', 5],
  ['CS-102', 'Designing Data-Intensive Applications', 'Martin Kleppmann', '1st', 'Computer Science', 4],
  ['CS-103', 'Introduction to Algorithms', 'Cormen, Leiserson, Rivest, Stein', '4th', 'Computer Science', 3],
  ['MG-201', 'Atomic Habits', 'James Clear', '1st', 'Management', 6],
  ['EC-301', 'The Intelligent Investor', 'Benjamin Graham', 'Rev', 'Economics', 4],
  ['LT-401', 'Wings of Fire', 'A.P.J. Abdul Kalam', '1st', 'Literature', 5],
] as const;

try {
  const hash = await argon2.hash(ownerPassword, { type: argon2.argon2id });
  await pool.query(
    `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
     VALUES ($1, $2, $3, 'owner', true)
     ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name`,
    [ownerEmail, ownerName, hash],
  );
  console.log(`Seeded library owner: ${ownerEmail}`);

  const demoEmail = (process.env.DEMO_EMAIL || 'demo@library.local').toLowerCase().trim();
  const demoPassword = process.env.DEMO_PASSWORD || 'DemoLib#2026!';
  const demoHash = await argon2.hash(demoPassword, { type: argon2.argon2id });
  const demoRes = await pool.query<{ id: string }>(
    `INSERT INTO users (email, display_name, password_hash, role, is_enabled)
     VALUES ($1, 'Demo Librarian', $2, 'librarian', true)
     ON CONFLICT (email) DO NOTHING
     RETURNING id`,
    [demoEmail, demoHash],
  );
  if (demoRes.rows[0]?.id) {
    await pool.query(
      `INSERT INTO member_profiles (user_id, roll_no, department, phone, membership_status)
       VALUES ($1, 'LIB-DEMO', 'Library Science', '+91 9000000001', 'active')
       ON CONFLICT (user_id) DO NOTHING`,
      [demoRes.rows[0].id],
    );
  }
  console.log(`Seeded library demo librarian: ${demoEmail}`);

  for (const [code, title, authors, edition, dept, qty] of sampleBooks) {
    await pool.query(
      `INSERT INTO books (book_code, title, authors, edition, department, total_qty, available_qty)
       VALUES ($1, $2, $3, $4, $5, $6, $6)
       ON CONFLICT (book_code) DO NOTHING`,
      [code, title, authors, edition, dept, qty],
    );
  }
  console.log('Seeded sample catalog books.');
} catch (err) {
  console.error('Library seed failed:', err);
  process.exitCode = 1;
} finally {
  await pool.end();
}
