import { AlertTriangle } from "lucide-react";
import { Modal } from "./Modal";
import { Button } from "../ui/Button";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "primary";
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "확인",
  cancelLabel = "취소",
  tone = "danger",
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  if (!open) return null;

  return (
    <Modal title={title} onClose={onCancel} size="sm" portal closeOnBackdrop>
      <div className="space-y-5">
        <div className="flex items-start gap-3">
          {tone === "danger" ? (
            <span
              className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-danger/12 text-danger"
              aria-hidden="true"
            >
              <AlertTriangle size={16} />
            </span>
          ) : null}
          <p className="text-sm leading-6 text-ui-secondary">{description}</p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-ui-divider pt-3">
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button
            type="button"
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={() => void onConfirm()}
            disabled={busy}
            data-modal-initial-focus
          >
            {busy ? "처리 중..." : confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
