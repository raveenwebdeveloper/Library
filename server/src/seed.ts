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
