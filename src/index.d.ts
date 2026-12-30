export declare const VERSION: string;
export declare const BATCH_MAX: number;

export type State = "deliverable" | "undeliverable" | "risky" | "unknown";

export interface VerifyResult {
  email: string;
  user: string | null;
  domain: string | null;
  state: State;
  category: "valid" | "invalid" | "catch_all" | "risky" | "abuse" | "do_not_mail" | "spam_trap" | "unknown" | string;
  reason: string;
  score: number;
  accept_all: boolean;
  catch_all_final: boolean;
  disposable: boolean;
  role: boolean;
  free: boolean;
  mx_record: string | null;
  smtp_provider: string | null;
  did_you_mean: string | null;
  source?: string;
  activity?: "last_30_days" | "last_90_days" | "none" | "unknown";
  risk?: { level: "low" | "medium" | "high"; reasons: string[] };
  duration?: number;
  test?: boolean;
  [key: string]: unknown;
}

export type BatchStatus = "queued" | "processing" | "paused" | "completed" | "cancelled" | "failed";

export interface Batch {
  id: number;
  status: BatchStatus;
  total: number;
  processed?: number;
  progress?: number;
  created_at?: string | null;
  finished_at?: string | null;
  catch_all_final?: boolean;
  counts?: { deliverable: number; undeliverable: number; risky: number; unknown: number };
  emails?: VerifyResult[];
  test?: boolean;
  [key: string]: unknown;
}

export interface Account {
  email: string;
  credits: number | null;
  available_credits: number | null;
  unlimited?: boolean;
  test_key?: boolean;
  [key: string]: unknown;
}

export interface FindResult {
  status: string;
  email: string | null;
  domain: string | null;
  confidence: number;
  pattern?: string | null;
  [key: string]: unknown;
}

export interface FindBatch {
  id: number;
  status: "queued" | "processing" | "completed" | "paused_no_credits" | "cancelled" | "failed" | string;
  total: number;
  processed: number;
  found: number;
  credits_charged: number;
  results?: Array<FindResult & { full_name: string; domain_input: string; charged: boolean }>;
  [key: string]: unknown;
}

export interface Person {
  full_name?: string;
  first_name?: string;
  last_name?: string;
  domain?: string;
  company?: string;
}

export interface ClientOptions {
  baseUrl?: string;
  /** Request timeout in milliseconds (default 40000). */
  timeout?: number;
  /** Retries on rate limits and failed GETs (default 2). */
  maxRetries?: number;
  fetch?: typeof fetch;
}

export declare class Mailvetted {
  constructor(apiKey?: string, options?: ClientOptions);
  apiKey: string;
  baseUrl: string;
  rateLimit: { limit?: number; remaining?: number; reset?: number };
  verify(email: string, options?: { activity?: boolean }): Promise<VerifyResult>;
  createBatch(emails: Iterable<string>, options?: { callbackUrl?: string; activity?: boolean }): Promise<Batch>;
  getBatch(id: number): Promise<Batch>;
  listBatches(options?: { status?: BatchStatus; limit?: number }): Promise<Batch[]>;
  waitForBatch(id: number, options?: { timeout?: number; interval?: number; waitForCatchAll?: boolean }): Promise<Batch>;
  verifyMany(emails: Iterable<string>, options?: { timeout?: number; interval?: number; activity?: boolean }): Promise<VerifyResult[]>;
  account(): Promise<Account>;
  find(person: { fullName?: string; firstName?: string; lastName?: string; domain?: string; company?: string }): Promise<FindResult>;
  createFindBatch(people: Iterable<Person>): Promise<FindBatch>;
  getFindBatch(id: number): Promise<FindBatch>;
  waitForFindBatch(id: number, options?: { timeout?: number; interval?: number }): Promise<FindBatch>;
}
export default Mailvetted;

export declare class MailvettedError extends Error {
  status: number;
  code: string;
  body: unknown;
}
export declare class AuthenticationError extends MailvettedError {}
export declare class InsufficientCreditsError extends MailvettedError {}
export declare class PermissionDeniedError extends MailvettedError {}
export declare class NotFoundError extends MailvettedError {}
export declare class InvalidRequestError extends MailvettedError {}
export declare class RateLimitError extends MailvettedError { retryAfter: number; }
export declare class APIConnectionError extends MailvettedError {}

export declare function verifyWebhook(secret: string, body: string | Uint8Array, signatureHeader: string,
  options?: { tolerance?: number; now?: number }): boolean;
