import type {
  PaymentConfigInfo,
  PaymentMethod,
  PaymentStatus,
  PaymentSubmission,
} from '../src/types/domain.ts';
import { isAdminEmail } from './env.ts';
import { ApiHttpError, jsonResponse, type ApiRequest, type ApiResponse } from './http.ts';
import { FREE_DAILY_LIMIT, getUsageSummary, PRO_DAILY_LIMIT } from './quota.ts';
import {
  createServiceSupabaseClient,
  type AuthenticatedContext,
} from './supabase.ts';

interface PaymentSubmissionDbRow {
  id: string;
  user_id: string;
  user_email: string;
  method: PaymentMethod;
  reference_id: string;
  amount_pkr: number;
  receipt_path: string;
  status: PaymentStatus;
  admin_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

const VALID_METHODS = new Set<PaymentMethod>(['jazzcash', 'easypaisa', 'bank']);
const RECEIPT_BUCKET = 'payment-receipts';

function readPublicPaymentEnv(serverKey: string, viteKey: string): string {
  return (process.env[serverKey] ?? process.env[viteKey] ?? '').trim();
}

export function getPaymentConfigInfo(): PaymentConfigInfo {
  const rawPrice = Number(
    readPublicPaymentEnv('PRO_PRICE_PKR', 'VITE_PRO_PRICE_PKR') || '999',
  );
  const proPricePkr = Number.isFinite(rawPrice) && rawPrice > 0 ? Math.round(rawPrice) : 999;

  return {
    freeDailyLimit: FREE_DAILY_LIMIT,
    proDailyLimit: PRO_DAILY_LIMIT,
    proPricePkr,
    proDurationDays: 30,
    jazzcash: {
      number: readPublicPaymentEnv('PAYMENT_JAZZCASH_NUMBER', 'VITE_PAYMENT_JAZZCASH_NUMBER'),
      title: readPublicPaymentEnv('PAYMENT_JAZZCASH_TITLE', 'VITE_PAYMENT_JAZZCASH_TITLE'),
    },
    easypaisa: {
      number: readPublicPaymentEnv('PAYMENT_EASYPAISA_NUMBER', 'VITE_PAYMENT_EASYPAISA_NUMBER'),
      title: readPublicPaymentEnv('PAYMENT_EASYPAISA_TITLE', 'VITE_PAYMENT_EASYPAISA_TITLE'),
    },
    bank: {
      bankName: readPublicPaymentEnv('PAYMENT_BANK_NAME', 'VITE_PAYMENT_BANK_NAME'),
      accountNumber: readPublicPaymentEnv('PAYMENT_BANK_ACCOUNT', 'VITE_PAYMENT_BANK_ACCOUNT'),
      iban: readPublicPaymentEnv('PAYMENT_BANK_IBAN', 'VITE_PAYMENT_BANK_IBAN'),
      title: readPublicPaymentEnv('PAYMENT_BANK_TITLE', 'VITE_PAYMENT_BANK_TITLE'),
    },
  };
}

function mapSubmissionRow(
  row: PaymentSubmissionDbRow,
  signedUrl: string | null = null,
): PaymentSubmission {
  return {
    id: row.id,
    userId: row.user_id,
    userEmail: row.user_email,
    method: row.method,
    referenceId: row.reference_id,
    amountPkr: row.amount_pkr,
    receiptPath: row.receipt_path,
    receiptSignedUrl: signedUrl,
    status: row.status,
    adminNote: row.admin_note,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    createdAt: row.created_at,
  };
}

export function validateReceiptPathForUser(receiptPath: string, userId: string): boolean {
  if (!receiptPath || receiptPath.includes('..') || receiptPath.includes('\\')) {
    return false;
  }
  const prefix = `${userId}/`;
  if (!receiptPath.startsWith(prefix)) return false;
  const remainder = receiptPath.slice(prefix.length);
  return remainder.length >= 3 && remainder.length <= 220 && !remainder.includes('/');
}

export async function handlePaymentRoutes(
  method: string,
  path: string,
  req: ApiRequest,
  auth: AuthenticatedContext,
): Promise<ApiResponse | null> {
  // GET /api/payments/mine — student's own payment submissions + current usage/subscription
  if (method === 'GET' && path === '/payments/mine') {
    const [usage, subRes] = await Promise.all([
      getUsageSummary(auth),
      auth.userClient
        .from('payment_submissions')
        .select(
          'id, user_id, user_email, method, reference_id, amount_pkr, receipt_path, status, admin_note, reviewed_by, reviewed_at, created_at',
        )
        .eq('user_id', auth.userId)
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    if (subRes.error) {
      throw new ApiHttpError(
        500,
        'INTERNAL_ERROR',
        `Failed to load your payment submissions: ${subRes.error.message}`,
        true,
      );
    }

    return jsonResponse(200, {
      usage,
      submissions: ((subRes.data ?? []) as PaymentSubmissionDbRow[]).map((row) =>
        mapSubmissionRow(row),
      ),
    });
  }

  // POST /api/payments/submissions — submit manual payment proof (always stored as pending)
  if (method === 'POST' && path === '/payments/submissions') {
    const body = (req.body ?? {}) as {
      method?: unknown;
      referenceId?: unknown;
      amountPkr?: unknown;
      receiptPath?: unknown;
    };

    const payMethod =
      typeof body.method === 'string' && VALID_METHODS.has(body.method as PaymentMethod)
        ? (body.method as PaymentMethod)
        : null;
    const referenceId =
      typeof body.referenceId === 'string' ? body.referenceId.trim() : '';
    const amountPkr =
      typeof body.amountPkr === 'number' && Number.isFinite(body.amountPkr)
        ? Math.round(body.amountPkr)
        : -1;
    const receiptPath =
      typeof body.receiptPath === 'string' ? body.receiptPath.trim() : '';

    if (!payMethod) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        'Choose a valid transfer method: JazzCash, Easypaisa, or Bank transfer.',
        false,
      );
    }
    if (referenceId.length < 3 || referenceId.length > 100) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        'Transaction reference (TID) must be between 3 and 100 characters.',
        false,
      );
    }
    if (amountPkr < 1 || amountPkr > 1_000_000) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        'Enter a valid PKR transfer amount.',
        false,
      );
    }
    if (!validateReceiptPathForUser(receiptPath, auth.userId)) {
      throw new ApiHttpError(
        400,
        'BAD_REQUEST',
        'Invalid receipt screenshot path. Please re-upload your screenshot.',
        false,
      );
    }

    const { data, error } = await auth.userClient
      .from('payment_submissions')
      .insert({
        user_id: auth.userId,
        user_email: auth.email || 'unknown@student',
        method: payMethod,
        reference_id: referenceId,
        amount_pkr: amountPkr,
        receipt_path: receiptPath,
        status: 'pending',
      })
      .select(
        'id, user_id, user_email, method, reference_id, amount_pkr, receipt_path, status, admin_note, reviewed_by, reviewed_at, created_at',
      )
      .single();

    if (error || !data) {
      throw new ApiHttpError(
        500,
        'INTERNAL_ERROR',
        `Could not record payment submission: ${error?.message ?? 'Unknown error'}`,
        true,
      );
    }

    return jsonResponse(201, {
      submission: mapSubmissionRow(data as PaymentSubmissionDbRow),
    });
  }

  // Admin routes below are strictly gated by server-side ADMIN_EMAILS check
  if (path.startsWith('/admin/payments')) {
    if (!isAdminEmail(auth.email)) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Admin access required. Your account email is not listed in ADMIN_EMAILS.',
        false,
      );
    }

    const serviceClient = createServiceSupabaseClient();

    // GET /api/admin/payments?status=pending|approved|rejected|all
    if (method === 'GET' && path === '/admin/payments') {
      const statusParam = (req.query.get('status') ?? 'pending').trim().toLowerCase();
      let query = serviceClient
        .from('payment_submissions')
        .select(
          'id, user_id, user_email, method, reference_id, amount_pkr, receipt_path, status, admin_note, reviewed_by, reviewed_at, created_at',
        )
        .order('created_at', { ascending: false })
        .limit(50);

      if (
        statusParam === 'pending' ||
        statusParam === 'approved' ||
        statusParam === 'rejected'
      ) {
        query = query.eq('status', statusParam);
      }

      const { data, error } = await query;
      if (error) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Failed to load payment submissions: ${error.message}`,
          true,
        );
      }

      const rows = (data ?? []) as PaymentSubmissionDbRow[];
      const withUrls = await Promise.all(
        rows.map(async (row) => {
          const signed = await serviceClient.storage
            .from(RECEIPT_BUCKET)
            .createSignedUrl(row.receipt_path, 300);
          return mapSubmissionRow(row, signed.data?.signedUrl ?? null);
        }),
      );

      return jsonResponse(200, { submissions: withUrls });
    }

    // POST /api/admin/payments/:submissionId/review
    const reviewMatch = path.match(/^\/admin\/payments\/([0-9a-fA-F-]{36})\/review$/);
    if (method === 'POST' && reviewMatch) {
      const submissionId = reviewMatch[1];
      const body = (req.body ?? {}) as {
        decision?: unknown;
        durationDays?: unknown;
        adminNote?: unknown;
      };

      const decision = body.decision;
      if (decision !== 'approved' && decision !== 'rejected') {
        throw new ApiHttpError(
          400,
          'BAD_REQUEST',
          'Decision must be either "approved" or "rejected".',
          false,
        );
      }

      const adminNote =
        typeof body.adminNote === 'string' ? body.adminNote.trim().slice(0, 400) : '';
      const durationDays =
        typeof body.durationDays === 'number' && Number.isInteger(body.durationDays)
          ? Math.min(365, Math.max(1, body.durationDays))
          : 30;

      if (decision === 'approved') {
        const { data: rpcData, error: rpcErr } = await serviceClient.rpc(
          'approve_payment_submission',
          {
            p_submission_id: submissionId,
            p_admin_email: auth.email,
            p_duration_days: durationDays,
            p_admin_note: adminNote || null,
          },
        );

        if (rpcErr) {
          throw new ApiHttpError(
            400,
            'BAD_REQUEST',
            `Could not approve submission: ${rpcErr.message}`,
            false,
          );
        }

        const firstRow = Array.isArray(rpcData) ? rpcData[0] : rpcData;
        return jsonResponse(200, {
          approved: true,
          submissionId,
          paidUntil: (firstRow as { new_paid_until?: string } | null)?.new_paid_until ?? null,
        });
      }

      // Reject without altering subscriptions
      const { data: rejRow, error: rejErr } = await serviceClient
        .from('payment_submissions')
        .update({
          status: 'rejected',
          admin_note: adminNote || null,
          reviewed_by: auth.email,
          reviewed_at: new Date().toISOString(),
        })
        .eq('id', submissionId)
        .eq('status', 'pending')
        .select(
          'id, user_id, user_email, method, reference_id, amount_pkr, receipt_path, status, admin_note, reviewed_by, reviewed_at, created_at',
        )
        .maybeSingle();

      if (rejErr) {
        throw new ApiHttpError(
          500,
          'INTERNAL_ERROR',
          `Could not reject submission: ${rejErr.message}`,
          true,
        );
      }
      if (!rejRow) {
        throw new ApiHttpError(
          404,
          'NOT_FOUND',
          'Pending payment submission not found.',
          false,
        );
      }

      return jsonResponse(200, {
        approved: false,
        submission: mapSubmissionRow(rejRow as PaymentSubmissionDbRow),
      });
    }
  }

  return null;
}
