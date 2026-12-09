import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';

/**
 * First-run protection: creating the first admin requires a one-time setup token that is
 * only available to whoever controls the server (container logs or NSC_SETUP_TOKEN).
 * This prevents an arbitrary visitor from claiming the instance.
 */
export class SetupTokenGuard {
  private token: string | undefined;
  readonly generated: boolean;

  constructor(configured: string | undefined) {
    this.generated = !configured;
    this.token = configured ?? randomBytes(18).toString('base64url');
  }

  /** The token to show once in the logs; undefined if it was configured by the operator. */
  get displayToken(): string | undefined {
    return this.generated ? this.token : undefined;
  }

  verify(candidate: string): boolean {
    if (!this.token) return false;
    const a = createHash('sha256').update(candidate).digest();
    const b = createHash('sha256').update(this.token).digest();
    return timingSafeEqual(a, b);
  }

  consume(): void {
    this.token = undefined;
  }
}
