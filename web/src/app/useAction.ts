import type { ActionIntent, ActionKind, ActionStatus } from "@contract";
import { createElement, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { HttpQueryError } from "@/app/http";
import {
  POLL_MS,
  useConfirmIntentMutation,
  useCreateIntentMutation,
  useGetActionQuery,
  usePollInterval,
} from "@/app/opsApi";
import { ConfirmActionDialog } from "@/ui/ConfirmActionDialog";

interface PendingRequest {
  kind: ActionKind;
  target: string;
  params?: Record<string, string>;
}

function isTerminalStatus(status: ActionStatus | null | undefined): boolean {
  return status?.status === "succeeded" || status?.status === "failed" || status?.status === "expired";
}

function getErrorStatus(err: unknown): number | string | undefined {
  if (typeof err === "object" && err !== null && "status" in err) {
    return (err as HttpQueryError).status;
  }
  return undefined;
}

function getErrorMessage(err: unknown): string {
  if (typeof err === "object" && err !== null && "message" in err && typeof err.message === "string") {
    return err.message;
  }
  return "Action request failed.";
}

export interface UseActionResult {
  start: (kind: ActionKind, target: string, params?: Record<string, string>) => void;
  dialog: ReactNode;
  status: ActionStatus | undefined;
}

export function useAction(): UseActionResult {
  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<ActionIntent | null>(null);
  const [expired, setExpired] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [actionStatus, setActionStatus] = useState<ActionStatus | null>(null);
  const [lastRequest, setLastRequest] = useState<PendingRequest | null>(null);

  const confirmLockRef = useRef(false);

  const [createIntent, { isLoading: creating }] = useCreateIntentMutation();
  const [confirmIntent, { isLoading: confirming }] = useConfirmIntentMutation();

  const pollMs = usePollInterval(POLL_MS.action);
  const shouldPoll = Boolean(actionStatus?.id && !isTerminalStatus(actionStatus));

  const { data: polledStatus } = useGetActionQuery(actionStatus?.id ?? "", {
    pollingInterval: shouldPoll ? pollMs : 0,
    skip: !shouldPoll,
  });

  useEffect(() => {
    if (polledStatus) {
      setActionStatus(polledStatus);
    }
  }, [polledStatus]);

  const start = useCallback(
    (kind: ActionKind, target: string, params?: Record<string, string>) => {
      confirmLockRef.current = false;
      setLastRequest({ kind, target, params });
      setOpen(true);
      setIntent(null);
      setExpired(false);
      setErrorMessage(null);
      setActionStatus(null);

      void createIntent({ kind, target, params })
        .unwrap()
        .then((res) => {
          setIntent(res);
        })
        .catch((err: unknown) => {
          setErrorMessage(getErrorMessage(err));
        });
    },
    [createIntent],
  );

  const handleConfirm = useCallback(() => {
    if (!intent || confirmLockRef.current) return;
    confirmLockRef.current = true;
    setExpired(false);
    setErrorMessage(null);

    void confirmIntent(intent.intentId)
      .unwrap()
      .then((res) => {
        setActionStatus(res);
      })
      .catch((err: unknown) => {
        confirmLockRef.current = false;
        if (getErrorStatus(err) === 410) {
          setExpired(true);
        } else {
          setErrorMessage(getErrorMessage(err));
        }
      });
  }, [confirmIntent, intent]);

  const handleRetry = useCallback(() => {
    if (!lastRequest) return;
    start(lastRequest.kind, lastRequest.target, lastRequest.params);
  }, [lastRequest, start]);

  const handleOpenChange = useCallback((next: boolean) => {
    setOpen(next);
    if (!next) {
      confirmLockRef.current = false;
    }
  }, []);

  const currentStatus = polledStatus ?? actionStatus ?? undefined;

  const dialog = createElement(ConfirmActionDialog, {
    open,
    onOpenChange: handleOpenChange,
    intent,
    creating,
    confirming,
    expired,
    errorMessage,
    status: currentStatus ?? null,
    onConfirm: handleConfirm,
    onRetry: lastRequest ? handleRetry : undefined,
  });

  return {
    start,
    dialog,
    status: currentStatus,
  };
}
