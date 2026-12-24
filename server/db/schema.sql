-- BRD-LIB-001 / DFD-LIB-002: Unified Library Management System Schema
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  display_name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('owner', 'librarian', 'student')),
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS member_profiles (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  roll_no text,
  department text,
  phone text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS app_sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lib_sessions_user ON app_sessions(user_id);

CREATE TABLE IF NOT EXISTS reset_tokens (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS books (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_code text NOT NULL UNIQUE,
  title text NOT NULL,
  authors text NOT NULL,
  edition text NOT NULL DEFAULT '1st',
  department text NOT NULL DEFAULT 'General',
  total_qty integer NOT NULL CHECK (total_qty >= 0),
  available_qty integer NOT NULL CHECK (available_qty >= 0),
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_books_qty_range CHECK (available_qty <= total_qty)
);
CREATE INDEX IF NOT EXISTS idx_books_search ON books(is_archived, department, title);

CREATE TABLE IF NOT EXISTS book_loans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  book_id uuid NOT NULL REFERENCES books(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  status text NOT NULL CHECK (status IN ('requested', 'issued', 'returned', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  approved_by uuid REFERENCES users(id) ON DELETE SET NULL,
  issue_date date,
  due_date date,
  returned_at timestamptz,
  returned_by uuid REFERENCES users(id) ON DELETE SET NULL,
  reject_reason text,
  CONSTRAINT chk_loan_dates CHECK (due_date IS NULL OR issue_date IS NULL OR due_date >= issue_date)
);
CREATE INDEX IF NOT EXISTS idx_loans_user_status ON book_loans(user_id, status);
CREATE INDEX IF NOT EXISTS idx_loans_status_due ON book_loans(status, due_date);

CREATE TABLE IF NOT EXISTS library_fines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  loan_id uuid NOT NULL UNIQUE REFERENCES book_loans(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  overdue_days integer NOT NULL CHECK (overdue_days >= 0),
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  status text NOT NULL CHECK (status IN ('unpaid', 'paid', 'waived')) DEFAULT 'unpaid',
  paid_at timestamptz,
  paid_method text,
  settled_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_fines_user_status ON library_fines(user_id, status);

CREATE TABLE IF NOT EXISTS member_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  subject text NOT NULL,
  message text NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'reviewed', 'resolved')) DEFAULT 'open',
  staff_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id bigserial PRIMARY KEY,
  actor_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text,
  status text NOT NULL DEFAULT 'ok',
  severity text NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'error')),
  meta jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lib_audit_created ON audit_events(created_at DESC);

-- Library Membership (Joining Date & Left Status) + Fees Management
ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS joining_date date NOT NULL DEFAULT CURRENT_DATE;
ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS membership_status text NOT NULL DEFAULT 'active';
ALTER TABLE member_profiles ADD COLUMN IF NOT EXISTS left_date date;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_member_membership_status'
  ) THEN
    ALTER TABLE member_profiles
      ADD CONSTRAINT chk_member_membership_status CHECK (membership_status IN ('active', 'left'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS library_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  fee_amount_paise integer NOT NULL DEFAULT 50000 CHECK (fee_amount_paise >= 0),
  fee_type text NOT NULL DEFAULT 'monthly' CHECK (fee_type IN ('monthly', 'yearly')),
  updated_by uuid REFERENCES users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO library_settings (id, fee_amount_paise, fee_type)
VALUES (1, 50000, 'monthly')
ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS library_fees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  period_label text NOT NULL,
  plan_type text NOT NULL CHECK (plan_type IN ('monthly', 'yearly')),
  amount_paise integer NOT NULL CHECK (amount_paise >= 0),
  status text NOT NULL CHECK (status IN ('paid', 'pending')) DEFAULT 'pending',
  paid_method text CHECK (paid_method IN ('cash', 'online')),
  paid_at timestamptz,
  recorded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  notes text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, period_label)
);
CREATE INDEX IF NOT EXISTS idx_lib_fees_period ON library_fees(period_label, status);
CREATE INDEX IF NOT EXISTS idx_lib_fees_user ON library_fees(user_id, created_at DESC);

-- Book Price, Damaged Book Tracking & Separate Late/Damage Fines
ALTER TABLE books ADD COLUMN IF NOT EXISTS price_paise integer NOT NULL DEFAULT 0;
ALTER TABLE book_loans ADD COLUMN IF NOT EXISTS damage_note text;
ALTER TABLE book_loans ADD COLUMN IF NOT EXISTS damage_amount_paise integer;
ALTER TABLE library_fines ADD COLUMN IF NOT EXISTS fine_type text NOT NULL DEFAULT 'late';
ALTER TABLE library_fines ADD COLUMN IF NOT EXISTS note text;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'book_loans_status_check') THEN
    ALTER TABLE book_loans DROP CONSTRAINT book_loans_status_check;
  END IF;
  ALTER TABLE book_loans
    ADD CONSTRAINT book_loans_status_check CHECK (status IN ('requested', 'issued', 'returned', 'rejected', 'damaged'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_books_price_nonneg') THEN
    ALTER TABLE books ADD CONSTRAINT chk_books_price_nonneg CHECK (price_paise >= 0);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_library_fines_type') THEN
    ALTER TABLE library_fines ADD CONSTRAINT chk_library_fines_type CHECK (fine_type IN ('late', 'damage'));
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'library_fines_loan_id_key') THEN
    ALTER TABLE library_fines DROP CONSTRAINT library_fines_loan_id_key;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_library_fines_loan_type') THEN
    ALTER TABLE library_fines ADD CONSTRAINT uq_library_fines_loan_type UNIQUE (loan_id, fine_type);
  END IF;
END $$;

-- Librarian -> Admin Book Stock Order Requests
CREATE TABLE IF NOT EXISTS book_stock_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  requested_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  book_id uuid REFERENCES books(id) ON DELETE SET NULL,
  book_code text,
  book_title text NOT NULL,
  authors text NOT NULL DEFAULT 'Unknown',
  edition text NOT NULL DEFAULT '1st',
  department text NOT NULL DEFAULT 'General',
  requested_qty integer NOT NULL CHECK (requested_qty > 0),
  request_note text,
  status text NOT NULL CHECK (status IN ('pending', 'sent', 'rejected')) DEFAULT 'pending',
  sent_qty integer CHECK (sent_qty IS NULL OR sent_qty >= 0),
  unit_price_paise integer CHECK (unit_price_paise IS NULL OR unit_price_paise >= 0),
  admin_note text,
  responded_by uuid REFERENCES users(id) ON DELETE SET NULL,
  responded_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_req_status ON book_stock_requests(status, created_at DESC);

-- Shared Feedback Replies (visible to all Students, Librarians, and Admin)
CREATE TABLE IF NOT EXISTS feedback_replies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  feedback_id uuid NOT NULL REFERENCES member_feedback(id) ON DELETE CASCADE,
  replied_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reply_text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_feedback_replies_fb ON feedback_replies(feedback_id, created_at ASC);

-- Monthly Library Expenses (submitted by Librarian, reviewed by Admin/Owner)
CREATE TABLE IF NOT EXISTS library_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_month text NOT NULL CHECK (expense_month ~ '^\d{4}-\d{2}$'),
  category text NOT NULL,
  title text NOT NULL,
  amount_paise integer NOT NULL CHECK (amount_paise > 0),
  expense_date date NOT NULL DEFAULT CURRENT_DATE,
  notes text,
  status text NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
  submitted_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reviewed_by uuid REFERENCES users(id) ON DELETE SET NULL,
  admin_note text,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_lib_expenses_month ON library_expenses(expense_month DESC, status);
