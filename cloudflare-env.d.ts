declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    BUCKET?: R2Bucket;
    ASSETS?: Fetcher;
    WORKSPACE_ADMIN_EMAILS?: string;
    REPORT_ADMIN_EMAILS?: string;
    REPORT_REPRESENTATIVES?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    GOOGLE_REDIRECT_URI?: string;
    GOOGLE_TOKEN_ENCRYPTION_KEY?: string;
    GOOGLE_EXPECTED_ACCOUNT?: string;
  }
}
