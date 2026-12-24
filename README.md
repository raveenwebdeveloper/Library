# Library Management System (Unified React PWA)

Built per **`BRD-Follow-v1.0.docx` (`BRD-LIB-001`)** and **`DFD-Follow-v1.0.docx` (`DFD-LIB-002`)**.
Legacy PHP/MySQL portals are preserved under `legacy/`.

## Quick Start
```bash
cp .env.example .env
npm install
npm run db:migrate
npm run db:seed
```
Run API (`:3001`) and PWA (`:5174`):
```bash
npm run dev:api
npm run dev
```
Production build:
```bash
npm run build
npm run build:api
```

## Key Security & BRD Controls
- Argon2id passwords, SHA-256 hashed HTTP-only cookie sessions, rate-limited auth (10/15m).
- Student self-signup locked to `role = 'student'`; verified one-time-token password resets.
- Atomic `SELECT ... FOR UPDATE` approval transactions + `CHECK (available_qty <= total_qty)`.
- Guarded return transactions (`status = 'issued'` only) preventing double stock increments.
- Dynamic IST overdue checks + integer-paise INR fines (`paid`/`waived`) + soft-archive books.
- Append-only `audit_events` + Owner-only reports, staff provisioning & audit view.
