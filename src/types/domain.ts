export type DocumentStatus = 'indexing' | 'ready' | 'needs_ocr' | 'error';

export type PlanTier = 'free' | 'pro';

export type UsageKind =
  | 'qa'
  | 'qa_miss'
  | 'quiz'
  | 'grade'
  | 'ocr_page'
  | 'embed_chunk';

export interface UsageKindBucket {
  used: number;
  limit: number;
  remaining: number;
}

export type PaymentMethod = 'jazzcash' | 'easypaisa' | 'bank';

export type PaymentStatus = 'pending' | 'approved' | 'rejected';

export type AppView = 'landing' | 'workspace' | 'pricing' | 'admin';

export interface AuthUserProfile {
  id: string;
  email: string;
  fullName: string | null;
  avatarUrl: string | null;
}

export interface Course {
  id: string;
  userId: string;
  title: string;
  code: string;
  createdAt: string;
  updatedAt: string;
  documentCount?: number;
}

export interface StudyDocument {
  id: string;
  userId: string;
  courseId: string;
  title: string;
  fileName: string;
  pageCount: number;
  scannedPages: number[];
  status: DocumentStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DocumentPageSnapshot {
  documentId: string;
  title: string;
  fileName: string;
  pageCount: number;
  scannedPages: number[];
  pageTexts: Record<string, string>;
}

export interface Citation {
  documentId: string;
  documentTitle: string;
  page: number;
  quote: string;
}

export interface GroundedAnswer {
  found: boolean;
  answer: string;
  citations: Citation[];
  retrievedChunks: number;
  topSimilarity: number | null;
}

export interface QuizMcqQuestion {
  id: string;
  type: 'mcq';
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  citation: Citation;
}

export interface QuizShortAnswerQuestion {
  id: string;
  type: 'short_answer';
  prompt: string;
  modelAnswer: string;
  keyPoints: string[];
  citation: Citation;
}

export type QuizQuestion = QuizMcqQuestion | QuizShortAnswerQuestion;

export interface UsageSummary {
  day: string;
  used: number;
  limit: number;
  remaining: number;
  plan: PlanTier;
  paidUntil: string | null;
  byKind: Record<UsageKind, UsageKindBucket>;
}

export interface PaymentSubmission {
  id: string;
  userId: string;
  userEmail: string;
  method: PaymentMethod;
  referenceId: string;
  amountPkr: number;
  receiptPath: string;
  receiptSignedUrl?: string | null;
  status: PaymentStatus;
  adminNote: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdAt: string;
}

export interface ModelVerificationStatus {
  checked: boolean;
  geminiConfigured: boolean;
  verifiedModels: string[];
  missingModels: string[];
  activeEmbeddingModel: string;
  activeQaFallbackModel?: string | null;
  activeQuizFallbackModel?: string | null;
  error: string | null;
}

export interface HealthResponse {
  ok: boolean;
  supabaseConfigured: boolean;
  geminiConfigured: boolean;
  models: ModelVerificationStatus;
}

export interface PaymentConfigInfo {
  freeDailyLimit: number;
  proDailyLimit: number;
  proPricePkr: number;
  proDurationDays: number;
  jazzcash: {
    number: string;
    title: string;
  };
  easypaisa: {
    number: string;
    title: string;
  };
  bank: {
    bankName: string;
    accountNumber: string;
    iban: string;
    title: string;
  };
}

export interface ApiErrorPayload {
  code:
    | 'UNAUTHORIZED'
    | 'FORBIDDEN'
    | 'BAD_REQUEST'
    | 'NOT_FOUND'
    | 'RATE_LIMIT'
    | 'DAILY_LIMIT_REACHED'
    | 'GEMINI_KEY_MISSING'
    | 'GEMINI_KEY_INVALID'
    | 'SUPABASE_NOT_CONFIGURED'
    | 'UPSTREAM_TIMEOUT'
    | 'UPSTREAM_ERROR'
    | 'NETWORK_ERROR'
    | 'INTERNAL_ERROR';
  message: string;
  retryable: boolean;
}
