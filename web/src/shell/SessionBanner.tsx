import { RefreshCw } from "lucide-react";
import { useSelector } from "react-redux";
import type { RootState } from "@/app/store";
import { Button } from "@/ui/Button";

export function SessionBanner() {
  const expired = useSelector((state: RootState) => state.session.expired);

  if (!expired) return null;

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-gutter-md border-b border-outline-variant bg-error-container px-page-margin py-gutter-md text-on-error-container"
    >
      <p className="text-label-lg">Session expired: reload to sign in</p>
      <Button
        variant="secondary"
        icon={RefreshCw}
        onClick={() => {
          window.location.reload();
        }}
      >
        Reload
      </Button>
    </div>
  );
}
