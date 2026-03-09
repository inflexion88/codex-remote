import type { ApprovalRequest } from "@codex-remote/shared";

interface Props {
  approval: ApprovalRequest | null;
  disabled?: boolean;
  onApprove: (approvalId: string) => void;
  onReject: (approvalId: string) => void;
}

export function ApprovalCard({ approval, disabled = false, onApprove, onReject }: Props) {
  if (!approval) {
    return (
      <section className="card">
        <div className="label">Approval</div>
        <div className="muted">No pending approval.</div>
      </section>
    );
  }

  return (
    <section className="card">
      <div className="label">Approval required</div>
      <h3>{approval.title}</h3>
      <p>{approval.summary}</p>

      {approval.details?.files?.length ? (
        <div className="muted">Files: {approval.details.files.join(", ")}</div>
      ) : null}

      {approval.details?.command ? <div className="muted">Command: {approval.details.command}</div> : null}

      {approval.details?.diffPreview ? <pre className="diff">{approval.details.diffPreview}</pre> : null}

      <div className="actions">
        <button disabled={disabled} onClick={() => onApprove(approval.id)}>
          Approve
        </button>
        <button className="secondary" disabled={disabled} onClick={() => onReject(approval.id)}>
          Reject
        </button>
      </div>
    </section>
  );
}
