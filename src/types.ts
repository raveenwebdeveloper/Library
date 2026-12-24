export type Role = 'owner' | 'librarian' | 'student';

export interface User {
  id: string;
  email: string;
  displayName: string;
  role: Role;
  rollNo?: string | null;
  department?: string | null;
  phone?: string | null;
  joiningDate?: string | null;
  membershipStatus?: 'active' | 'left';
  leftDate?: string | null;
  isEnabled?: boolean;
}

export interface FeeSettings {
  feeAmountPaise: number;
  feeType: 'monthly' | 'yearly';
  updatedAt?: string;
}

export interface StudentFeeRow {
  userId: string;
  displayName: string;
  email: string;
  rollNo: string | null;
  department: string | null;
  phone: string | null;
  joiningDate: string | null;
  membershipStatus: 'active' | 'left';
  leftDate: string | null;
  feeId: string | null;
  feeStatus: 'paid' | 'pending';
  planType: 'monthly' | 'yearly';
  amountPaise: number;
  paidMethod: 'cash' | 'online' | null;
  paidAt: string | null;
}

export interface FeePaymentRecord {
  id: string;
  userId: string;
  studentName?: string;
  rollNo?: string | null;
  periodLabel: string;
  planType: 'monthly' | 'yearly';
  amountPaise: number;
  status: 'paid' | 'pending';
  paidMethod: 'cash' | 'online' | null;
  paidAt: string | null;
  recordedByName?: string | null;
  createdAt: string;
}

export interface StockRequest {
  id: string;
  requestedBy: string;
  requestedByName: string;
  bookId: string | null;
  bookCode: string | null;
  bookTitle: string;
  authors: string;
  edition: string;
  department: string;
  requestedQty: number;
  requestNote: string | null;
  status: 'pending' | 'sent' | 'rejected';
  sentQty: number | null;
  unitPricePaise: number | null;
  adminNote: string | null;
  respondedByName: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface Book {
  id: string;
  bookCode: string;
  title: string;
  authors: string;
  edition: string;
  department: string;
  totalQty: number;
  availableQty: number;
  pricePaise: number;
  isArchived: boolean;
}

export interface Loan {
  id: string;
  bookId: string;
  bookCode: string;
  bookTitle: string;
  bookPricePaise: number;
  availableQty: number;
  userId: string;
  memberName: string;
  memberEmail: string;
  status: 'requested' | 'issued' | 'returned' | 'rejected' | 'damaged';
  requestedAt: string;
  issueDate: string | null;
  dueDate: string | null;
  returnedAt: string | null;
  rejectReason: string | null;
  damageNote: string | null;
  damageAmountPaise: number | null;
  isOverdue: boolean;
  overdueDays: number;
  accruedFinePaise: number;
  finePaise: number | null;
  fineStatus: string | null;
}

export interface Fine {
  id: string;
  loanId: string;
  bookTitle: string;
  bookCode: string;
  memberName: string;
  memberEmail: string;
  fineType: 'late' | 'damage';
  note: string | null;
  overdueDays: number;
  amountPaise: number;
  status: 'unpaid' | 'paid' | 'waived';
  paidAt: string | null;
  paidMethod: string | null;
}

export interface FeedbackReply {
  id: string;
  feedbackId: string;
  replyText: string;
  repliedByName: string;
  repliedByRole: Role;
  createdAt: string;
}

export interface Feedback {
  id: string;
  subject: string;
  message: string;
  status: 'open' | 'reviewed' | 'resolved';
  staffNote: string | null;
  createdAt: string;
  memberName: string;
  memberRole?: Role;
  replies?: FeedbackReply[];
}

export interface AuditEvent {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  status: string;
  severity: 'info' | 'warning' | 'error';
  createdAt: string;
  actorName: string | null;
  actorEmail: string | null;
}

export interface ExpenseRecord {
  id: string;
  expenseMonth: string;
  category: string;
  title: string;
  amountPaise: number;
  expenseDate: string;
  notes: string | null;
  status: 'pending' | 'approved' | 'rejected';
  submittedBy: string;
  submittedByName: string;
  reviewedByName: string | null;
  adminNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface MonthlyExpenseTotal {
  month: string;
  totalPaise: number;
  approvedPaise: number;
  pendingPaise: number;
  count: number;
}

export const formatINR = (paise: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' }).format((paise || 0) / 100);
