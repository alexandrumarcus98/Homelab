import type { ActionIntent, ActionStatus } from "@contract";
import * as Dialog from "@radix-ui/react-dialog";
import { AlertTriangle, X } from "lucide-react";
import { useRef } from "react";
import { Badge, type BadgeTone } from "./Badge";
import { Button } from "./Button";
import { Mono } from "./Mono";

const MAX_OUTPUT_BYTES = 8192;

const STATUS_TONE: Record<ActionStatus["status"], BadgeTone> = {
  queued: "info",
  claimed: "info",
  succeeded: "success",
  failed: "error",
  expired: "warning",
};

export interface ConfirmActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  intent: ActionIntent | null;
  creating?: boolean;
  confirming?: boolean;
  expired?: boolean;
  errorMessage?: string | null;
  status?: ActionStatus | null;
  onConfirm: () => void;
  onRetry?: () => void;
}

export function ConfirmActionDialog({
  open,
  onOpenChange,
  intent,
  creating = false,
  confirming = false,
  expired = false,
  errorMessage = null,
  status = null,
  onConfirm,
  onRetry,
}: ConfirmActionDialogProps) {
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  const output = status?.output ? status.output.slice(0, MAX_OUTPUT_BYTES) : null;
  const isTerminal = status?.status === "succeeded" || status?.status === "failed" || status?.status === "expired";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-rail/60" />
        <Dialog.Content
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            cancelRef.current?.focus();
          }}
          className="fixed top-1/2 left-1/2 z-50 w-[min(92vw,32rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-outline-variant bg-surface-lowest p-gutter-xl text-on-surface shadow-sm focus:outline-none"
        >
          <div className="mb-gutter-lg flex items-start justify-between gap-gutter-md">
            <div>
              <Dialog.Title className="font-display text-headline-md text-on-surface">
                {status ? "Action status" : "Confirm action"}
              </Dialog.Title>
              <Dialog.Description className="mt-1 text-body-md text-on-surface-variant">
                {creating ? "Preparing command intent…" : (intent?.summary ?? "Review the target before dispatching.")}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close dialog"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-low cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {intent ? (
            <div className="mb-gutter-lg space-y-gutter-md">
              <div className="rounded-md bg-surface-low px-gutter-md py-gutter-sm">
                <p className="text-label-sm text-on-surface-variant">Target</p>
                <Mono className="mt-0.5 block break-all text-on-surface">{intent.target}</Mono>
              </div>

              {intent.destructive ? (
                <div
                  role="alert"
                  className="flex items-start gap-gutter-sm rounded-md bg-error-container px-gutter-md py-gutter-sm text-body-md text-on-error-container"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <p>This is destructive. Confirm the target before continuing.</p>
                </div>
              ) : null}
            </div>
          ) : null}

          {expired ? (
            <div
              role="alert"
              className="mb-gutter-lg rounded-md bg-warning-container px-gutter-md py-gutter-sm text-body-md text-on-warning-container"
            >
              Expired, start again
            </div>
          ) : null}

          {errorMessage && !expired ? (
            <div
              role="alert"
              className="mb-gutter-lg rounded-md bg-error-container px-gutter-md py-gutter-sm text-body-md text-on-error-container"
            >
              {errorMessage}
            </div>
          ) : null}

          {status ? (
            <div className="mb-gutter-lg space-y-gutter-sm">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="text-label-sm text-on-surface-variant">State</span>
                <Badge tone={STATUS_TONE[status.status]}>{status.status}</Badge>
              </div>
              {status.exitCode !== null ? (
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="text-label-sm text-on-surface-variant">Exit code</span>
                  <Mono size="sm">{status.exitCode}</Mono>
                </div>
              ) : null}
              {output ? (
                <pre className="num max-h-56 overflow-auto rounded-md border border-outline-variant bg-surface-low p-gutter-md text-mono-sm text-on-surface whitespace-pre-wrap">
                  {output}
                </pre>
              ) : !isTerminal ? (
                <p className="text-body-sm text-on-surface-variant">Waiting for ops-agent output…</p>
              ) : null}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-gutter-sm">
            <button
              ref={cancelRef}
              type="button"
              onClick={() => onOpenChange(false)}
              className="inline-flex items-center justify-center rounded-full border border-outline-variant bg-surface-lowest px-4 py-2 text-label-lg text-on-surface hover:bg-surface-low cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              {status ? "Close" : "Cancel"}
            </button>

            {expired && onRetry ? (
              <Button variant="primary" onClick={onRetry}>
                Start again
              </Button>
            ) : !status ? (
              <Button
                variant="primary"
                disabled={creating || !intent || confirming}
                busy={confirming}
                onClick={onConfirm}
              >
                Confirm
              </Button>
            ) : null}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
