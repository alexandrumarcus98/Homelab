import type { BackupCopy } from "@contract";
import { Database, HardDriveUpload, ShieldCheck } from "lucide-react";
import { useMemo, useState } from "react";
import { POLL_MS, useGetBackupsQuery, useGetDbTablesQuery, usePollInterval } from "@/app/opsApi";
import { useAction } from "@/app/useAction";
import { fmtAgeMin, fmtBytes, fmtTime } from "@/lib/format";
import { PageHeader } from "@/shell/PageHeader";
import { Badge, type BadgeTone } from "@/ui/Badge";
import { BentoCard } from "@/ui/BentoCard";
import { Button } from "@/ui/Button";
import { Card } from "@/ui/Card";
import { Mono } from "@/ui/Mono";
import { SectionState } from "@/ui/SectionState";

function copyStatus(copy: BackupCopy): { ageText: string; tone: BadgeTone; label: string } {
  if (copy.lastSuccessAt === null) return { ageText: "No finished copy yet", tone: "warning", label: "Never finished" };
  const ageMin = Math.max(0, (Date.now() / 1000 - copy.lastSuccessAt) / 60);
  const late = ageMin > copy.maxAgeHours * 60;
  return {
    ageText: `Last copied ${fmtAgeMin(ageMin)}`,
    tone: late ? "warning" : "success",
    label: late ? "Late" : "OK",
  };
}

export function BackupsView() {
  const pollMs = usePollInterval(POLL_MS.backups);
  const { data: section, isLoading, error } = useGetBackupsQuery(undefined, { pollingInterval: pollMs });
  const [selectedTable, setSelectedTable] = useState<string | undefined>(undefined);
  const { data: dbTables, isLoading: dbLoading } = useGetDbTablesQuery(
    selectedTable ? { table: selectedTable, limit: 25 } : { limit: 25 },
  );
  const action = useAction();

  const sortedSnapshots = useMemo(() => {
    const list = section?.data?.restic ?? [];
    return [...list].sort((a, b) => b.time - a.time);
  }, [section?.data?.restic]);

  const latestSnap = sortedSnapshots[0] ?? null;
  const latestSnapAge = latestSnap ? fmtAgeMin(Math.max(0, (Date.now() / 1000 - latestSnap.time) / 60)) : "—";
  const sqliteOkCount = (section?.data?.databases ?? []).filter((d) => d.engine === "sqlite" && d.checkOk).length;
  const activeTableName = selectedTable ?? dbTables?.selectedTable ?? dbTables?.tables[0]?.name;
  const rowKeys = useMemo(() => {
    const first = dbTables?.rows[0];
    return first ? Object.keys(first) : [];
  }, [dbTables?.rows]);

  return (
    <div className="space-y-gutter-xl">
      <PageHeader
        title="DB & Backups"
        description="Restic snapshots, SQLite integrity checks, and D1 tables."
        actions={
          <>
            <Button variant="secondary" icon={ShieldCheck} onClick={() => action.start("job.run", "db-integrity")}>
              Run integrity check
            </Button>
            <Button
              variant="primary"
              icon={HardDriveUpload}
              onClick={() => action.start("backup.snapshot", "restic-vps")}
            >
              Trigger Restic snapshot
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-gutter-xl md:grid-cols-3">
        <BentoCard tone="amber" title="D1">
          <p className="num text-display-lg">{dbTables ? `${dbTables.tables.length} tables` : "—"}</p>
          <p className="text-body-sm opacity-80">edge operational database</p>
        </BentoCard>

        <BentoCard tone="lilac" title="Restic">
          <SectionState bare section={section} isLoading={isLoading} error={error}>
            {() => (
              <div>
                <p className="num text-headline-lg">{latestSnap ? latestSnapAge : "No snapshots"}</p>
                <p className="num text-mono-sm opacity-80">
                  {latestSnap?.sizeBytes !== null && latestSnap?.sizeBytes !== undefined
                    ? fmtBytes(latestSnap.sizeBytes)
                    : "Size unavailable"}
                </p>
              </div>
            )}
          </SectionState>
        </BentoCard>

        <BentoCard tone="olive" title="SQLite stores">
          <SectionState bare section={section} isLoading={isLoading} error={error}>
            {() => (
              <div>
                <p className="num text-display-lg">{sqliteOkCount} DBs OK</p>
                <p className="text-body-sm opacity-80">verified host databases</p>
              </div>
            )}
          </SectionState>
        </BentoCard>
      </div>

      <SectionState section={section} isLoading={isLoading} error={error} title="Host backups & SQLite">
        {(backups) => (
          <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
            <div className="xl:col-span-7">
              <Card title="Database health">
                {backups.databases.length > 0 ? (
                  <div className="space-y-2 md:space-y-0 md:divide-y md:divide-outline-variant">
                    <div className="hidden md:grid md:grid-cols-12 md:gap-2 pb-2 text-label-sm text-on-surface-variant">
                      <span className="col-span-3">Name</span>
                      <span className="col-span-2">Node</span>
                      <span className="col-span-2">Size</span>
                      <span className="col-span-3">Last check</span>
                      <span className="col-span-2 text-right">Status</span>
                    </div>
                    {backups.databases.map((db) => {
                      const statusTone = db.checkOk === true ? "success" : db.checkOk === false ? "error" : "neutral";
                      const statusLabel = db.checkOk === true ? "OK" : db.checkOk === false ? "Failed" : "Unknown";
                      return (
                        <div
                          key={`${db.nodeId}:${db.name}`}
                          className="grid grid-cols-2 gap-2 rounded-md border border-outline-variant p-3 md:grid-cols-12 md:items-center md:rounded-none md:border-0 md:px-0 md:py-2.5"
                        >
                          <div className="col-span-2 md:col-span-3">
                            <p className="num text-mono-md font-semibold text-on-surface">{db.name}</p>
                            <p className="text-body-sm text-on-surface-variant uppercase">{db.engine}</p>
                          </div>
                          <div className="md:col-span-2">
                            <span className="block text-label-sm text-on-surface-variant md:hidden">Node</span>
                            <Mono size="sm" className="text-on-surface">
                              {db.nodeId}
                            </Mono>
                          </div>
                          <div className="md:col-span-2">
                            <span className="block text-label-sm text-on-surface-variant md:hidden">Size</span>
                            <Mono size="sm" className="text-on-surface">
                              {db.sizeBytes !== null ? fmtBytes(db.sizeBytes) : "—"}
                            </Mono>
                          </div>
                          <div className="md:col-span-3">
                            <span className="block text-label-sm text-on-surface-variant md:hidden">Last check</span>
                            <Mono size="sm" className="text-on-surface-variant">
                              {fmtTime(db.lastCheckAt)}
                            </Mono>
                          </div>
                          <div className="col-span-2 flex justify-start md:col-span-2 md:justify-end">
                            <Badge tone={statusTone}>{statusLabel}</Badge>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-body-md text-on-surface-variant">No database stores reported.</p>
                )}
              </Card>
            </div>

            <div className="space-y-gutter-xl xl:col-span-5">
              {backups.copies && backups.copies.length > 0 ? (
                <Card title="Second copies">
                  <ul className="divide-y divide-outline-variant" aria-label="Second copies">
                    {backups.copies.map((copy) => {
                      const { ageText, tone, label } = copyStatus(copy);
                      return (
                        <li
                          key={copy.name}
                          className="flex flex-wrap items-center justify-between gap-gutter-sm py-2.5 first:pt-0 last:pb-0"
                        >
                          <div>
                            <p className="text-body-md font-semibold text-on-surface">{copy.name}</p>
                            <p className="num text-mono-sm text-on-surface-variant">{ageText}</p>
                          </div>
                          <Badge tone={tone}>{label}</Badge>
                        </li>
                      );
                    })}
                  </ul>
                </Card>
              ) : null}
              <Card title="Restic snapshots">
                {sortedSnapshots.length > 0 ? (
                  <ul className="divide-y divide-outline-variant" aria-label="Restic snapshots">
                    {sortedSnapshots.map((snap, idx) => (
                      <li
                        key={snap.id}
                        className="flex flex-wrap items-center justify-between gap-gutter-sm py-2.5 first:pt-0 last:pb-0"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <Mono size="md" className="text-on-surface">
                              {snap.id.slice(0, 8)}
                            </Mono>
                            {idx === 0 ? <Badge tone="success">Latest</Badge> : null}
                          </div>
                          <p className="num text-mono-sm text-on-surface-variant">{fmtTime(snap.time)}</p>
                        </div>
                        <div className="text-right">
                          <p className="num text-mono-sm text-on-surface">
                            {snap.sizeBytes !== null ? fmtBytes(snap.sizeBytes) : "—"}
                          </p>
                          <p className="num text-mono-sm text-on-surface-variant">
                            {snap.durationSec !== null ? `${snap.durationSec}s` : "—"}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-body-md text-on-surface-variant">No Restic snapshots reported.</p>
                )}
              </Card>
            </div>
          </div>
        )}
      </SectionState>

      <Card
        title="D1 tables"
        actions={
          <span className="inline-flex items-center gap-1.5 text-label-sm text-on-surface-variant">
            <Database className="h-4 w-4" aria-hidden="true" />
            <span>Read-only browser</span>
          </span>
        }
      >
        {dbLoading ? (
          <div className="h-20 animate-pulse rounded-md bg-surface-container" />
        ) : dbTables && dbTables.tables.length > 0 ? (
          <div className="space-y-gutter-md">
            <fieldset aria-label="D1 tables" className="m-0 flex flex-wrap gap-1.5 border-0 p-0">
              {dbTables.tables.map((t) => {
                const active = t.name === activeTableName;
                return (
                  <button
                    key={t.name}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedTable(t.name)}
                    className={[
                      "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-label-sm cursor-pointer transition-colors duration-(--dur-state-change)",
                      active
                        ? "bg-primary text-on-primary"
                        : "border border-outline-variant bg-surface-high text-on-surface-variant hover:bg-surface-highest",
                    ].join(" ")}
                  >
                    <span className="num">{t.name}</span>
                    <Mono size="sm" className="opacity-75">
                      {t.count}
                    </Mono>
                  </button>
                );
              })}
            </fieldset>

            {dbTables.rows.length > 0 && rowKeys.length > 0 ? (
              <div className="overflow-x-auto rounded-md border border-outline-variant">
                <table className="w-full border-collapse text-left">
                  <thead className="bg-surface-low">
                    <tr>
                      {rowKeys.map((k) => (
                        <th
                          key={k}
                          className="num border-b border-outline-variant px-3 py-2 text-mono-sm text-on-surface-variant"
                        >
                          {k}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-outline-variant">
                    {dbTables.rows.map((row, idx) => (
                      <tr key={String(row.id ?? idx)} className="hover:bg-surface-low">
                        {rowKeys.map((k) => (
                          <td key={k} className="num max-w-xs truncate px-3 py-2 text-mono-sm text-on-surface">
                            {row[k] === null || row[k] === undefined ? "—" : String(row[k])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-body-sm text-on-surface-variant">Selected table has no rows.</p>
            )}
          </div>
        ) : (
          <p className="text-body-md text-on-surface-variant">No D1 tables available.</p>
        )}
      </Card>

      {action.dialog}
    </div>
  );
}

export default BackupsView;
