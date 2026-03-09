export interface ParsedApprovalEvent {
  approvalId: string;
  title: string;
  summary: string;
  files?: string[];
  diffPreview?: string;
  command?: string;
  raw: unknown;
}

export interface ParsedOutputEvent {
  message: string;
}

export interface ParsedCompletionEvent {
  done: boolean;
}

export function isRpcResponse(message: any): boolean {
  return !!message && typeof message === "object" && "id" in message;
}

export function extractApprovalEvent(message: any): ParsedApprovalEvent | null {
  const method = message?.method ?? message?.type ?? "";
  const params = message?.params ?? message?.payload ?? {};

  if (!String(method).toLowerCase().includes("approval")) {
    return null;
  }

  return {
    approvalId: String(params.approval_id ?? params.id ?? "unknown"),
    title: params.title ?? "Approval required",
    summary: params.summary ?? params.message ?? String(method),
    files: Array.isArray(params.files) ? params.files : undefined,
    diffPreview: typeof params.diff === "string" ? params.diff : undefined,
    command: typeof params.command === "string" ? params.command : undefined,
    raw: params,
  };
}

export function extractOutputEvent(message: any): ParsedOutputEvent | null {
  const params = message?.params ?? message?.payload ?? {};
  if (typeof params.message !== "string") return null;
  return { message: params.message };
}

export function extractCompletionEvent(message: any): ParsedCompletionEvent | null {
  const method = String(message?.method ?? message?.type ?? "").toLowerCase();
  if (method.includes("completed") || method.includes("done")) {
    return { done: true };
  }
  return null;
}
