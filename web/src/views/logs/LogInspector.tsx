import type { LogLine } from "@contract";
import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Badge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { logLevelTone } from "./levels";

export interface LogInspectorProps {
  line: LogLine | null;
}

export function LogInspector({ line }: LogInspectorProps) {
  const [copied, setCopied] = useState(false);

  if (!line) {
    return (
      <Card title="Log inspector">
        <p className="text-body-md text-on-surface-variant">Select a log line to inspect its full details.</p>
      </Card>
    );
  }

  const fullIso = new Date(line.ts * 1000).toISOString();

  const handleCopy = () => {
    const text = `${fullIso} [${line.level.toUpperCase()}] ${line.nodeId}/${line.unit || line.scope}: ${line.msg}`;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(text).then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      });
    }
  };

  return (
    <Card
      title="Log inspector"
      actions={
        <Badge tone={logLevelTone(line.level)} className="uppercase">
          {line.level}
        </Badge>
      }
    >
      <div className="space-y-gutter-md">
        <dl className="grid grid-cols-2 gap-gutter-sm rounded-md bg-surface-low p-gutter-md">
          <div className="col-span-2">
            <dt className="text-label-sm text-on-surface-variant">Timestamp (UTC)</dt>
            <dd className="num text-mono-sm text-on-surface">{fullIso}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Node</dt>
            <dd className="num text-mono-sm text-on-surface">{line.nodeId}</dd>
          </div>
          <div>
            <dt className="text-label-sm text-on-surface-variant">Scope</dt>
            <dd className="num text-mono-sm text-on-surface">{line.scope}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-label-sm text-on-surface-variant">Unit</dt>
            <dd className="num text-mono-sm text-on-surface">{line.unit || "—"}</dd>
          </div>
        </dl>

        <div className="space-y-1">
          <p className="text-label-sm text-on-surface-variant">Message</p>
          <pre className="num max-h-60 overflow-auto rounded-md border border-outline-variant bg-surface-high p-gutter-md text-mono-sm text-on-surface whitespace-pre-wrap break-words">
            {line.msg}
          </pre>
        </div>

        <div className="flex items-center justify-between gap-2">
          <Mono size="sm" className="text-on-surface-variant">
            #{line.id}
          </Mono>
          <Button variant="secondary" icon={copied ? Check : Copy} onClick={handleCopy}>
            {copied ? "Copied" : "Copy line"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
