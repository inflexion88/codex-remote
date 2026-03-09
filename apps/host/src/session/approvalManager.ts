import type { ApprovalRequest, ApprovalResolution } from "@codex-remote/shared";

export class ApprovalManager {
  private pendingApproval: ApprovalRequest | null = null;

  getPending(): ApprovalRequest | null {
    return this.pendingApproval;
  }

  setPending(approval: ApprovalRequest): void {
    if (this.pendingApproval) {
      throw new Error(
        `Approval already pending: ${this.pendingApproval.id}. Resolve it before setting a new one.`,
      );
    }

    this.pendingApproval = approval;
  }

  clearPending(): void {
    this.pendingApproval = null;
  }

  resolve(
    approvalId: string,
    resolvedBy: string,
    decision: "approved" | "rejected",
    reason?: string,
  ): ApprovalResolution {
    if (!this.pendingApproval) {
      throw new Error("No pending approval to resolve.");
    }

    if (this.pendingApproval.id !== approvalId) {
      throw new Error(
        `Approval mismatch. Expected ${this.pendingApproval.id}, received ${approvalId}.`,
      );
    }

    const resolution: ApprovalResolution = {
      approvalId,
      resolvedAt: new Date().toISOString(),
      resolvedBy,
      decision,
      reason,
    };

    this.pendingApproval = null;
    return resolution;
  }
}
