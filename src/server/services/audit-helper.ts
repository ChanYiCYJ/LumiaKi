import type { AuditRepository } from '../db/audit-repository';

/**
 * Audit writes are important but must not turn an otherwise successful user
 * action into a failure when the audit table has a transient issue.
 */
export async function recordAudit(
  audit: AuditRepository,
  input: Parameters<AuditRepository['record']>[0],
): Promise<void> {
  try {
    await audit.record(input);
  } catch (error) {
    console.error('[audit] write failed', {
      action: input.action,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
