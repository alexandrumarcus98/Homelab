import type { LogLine } from "@contract";
import {
  createColumnHelper,
  createSortedRowModel,
  flexRender,
  type Row,
  rowSortingFeature,
  type SortingState,
  sortFn_basic,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { useRef, useState } from "react";
import { fmtUtcHms } from "@/lib/format";
import { Badge } from "@/ui/Badge";
import { Mono } from "@/ui/Mono";
import { logLevelTone, severityRank } from "./levels";

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { basic: sortFn_basic, text: sortFn_text },
});

type LogRowModel = Row<typeof features, LogLine>;

const columnHelper = createColumnHelper<typeof features, LogLine>();

const columns = columnHelper.columns([
  columnHelper.accessor("ts", {
    header: "Time",
    sortFn: "basic",
    sortDescFirst: true,
    cell: (info) => <Mono size="sm">{fmtUtcHms(info.getValue())}</Mono>,
  }),
  columnHelper.accessor("level", {
    header: "Level",
    sortDescFirst: true,
    sortFn: (a: LogRowModel, b: LogRowModel) => severityRank(a.original.level) - severityRank(b.original.level),
    cell: (info) => (
      <Badge tone={logLevelTone(info.getValue())} className="w-14 justify-center uppercase">
        {info.getValue()}
      </Badge>
    ),
  }),
  columnHelper.accessor("scope", {
    header: "Scope",
    sortFn: "text",
    cell: (info) => <Mono size="sm">{info.getValue()}</Mono>,
  }),
  columnHelper.accessor("unit", {
    header: "Unit",
    sortFn: "text",
    cell: (info) => <Mono size="sm">{info.getValue() || "—"}</Mono>,
  }),
  columnHelper.accessor("msg", {
    header: "Message",
    enableSorting: false,
    cell: (info) => <span className="num text-mono-sm text-on-surface">{info.getValue()}</span>,
  }),
]);

/** Columns hidden below the sm breakpoint to keep the message readable on phones. */
const NARROW_HIDDEN = new Set(["scope", "unit"]);

const GRID =
  "grid grid-cols-[4.5rem_4.25rem_minmax(0,1fr)] sm:grid-cols-[5rem_4.5rem_6rem_9rem_minmax(0,1fr)] items-center gap-gutter-sm px-gutter-md";

function cellClass(columnId: string): string {
  const base = "min-w-0 truncate";
  return NARROW_HIDDEN.has(columnId) ? `${base} hidden sm:block text-on-surface-variant` : base;
}

export interface LogTableProps {
  lines: LogLine[];
  selectedId: number | null;
  onSelect: (line: LogLine) => void;
  /** Accessible name, e.g. "Live log lines". */
  label: string;
}

export function LogTable({ lines, selectedId, onSelect, label }: LogTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useTable({
    features,
    columns,
    data: lines,
    getRowId: (line) => String(line.id),
    state: { sorting },
    onSortingChange: setSorting,
  });

  const rows = table.getRowModel().rows;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 36,
    overscan: 10,
    initialRect: { width: 800, height: 480 },
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement;
      if (!el) return;
      const measure = () => {
        const rect = el.getBoundingClientRect();
        cb({
          width: rect.width > 0 ? rect.width : 800,
          height: rect.height > 0 ? rect.height : 480,
        });
      };
      measure();
      if (typeof ResizeObserver === "undefined") return;
      const ro = new ResizeObserver(measure);
      ro.observe(el);
      return () => ro.disconnect();
    },
  });

  return (
    <div
      ref={scrollRef}
      className="h-[30rem] overflow-auto rounded-md border border-outline-variant bg-surface-container"
    >
      <table aria-label={label} aria-rowcount={rows.length + 1} className="grid w-full border-collapse">
        <thead className="sticky top-0 z-10 grid border-b border-outline-variant bg-surface-high">
          {table.getHeaderGroups().map((group) => (
            <tr key={group.id} aria-rowindex={1} className={`${GRID} py-1.5`}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const canSort = header.column.getCanSort();
                const SortIcon = sorted === "asc" ? ArrowUp : sorted === "desc" ? ArrowDown : ArrowUpDown;
                return (
                  <th
                    key={header.id}
                    scope="col"
                    aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined}
                    className={`${cellClass(header.column.id)} text-left text-label-sm font-normal text-on-surface-variant`}
                  >
                    {canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-sm hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        <SortIcon aria-hidden="true" className={`h-3.5 w-3.5 ${sorted ? "" : "opacity-50"}`} />
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </th>
                );
              })}
            </tr>
          ))}
        </thead>

        <tbody className="relative grid" style={{ height: `${virtualizer.getTotalSize()}px` }}>
          {virtualizer.getVirtualItems().map((vRow) => {
            const row = rows[vRow.index];
            if (!row) return null;
            const line = row.original;
            const selected = selectedId === line.id;
            return (
              <tr
                key={row.id}
                aria-rowindex={vRow.index + 2}
                className={[
                  GRID,
                  "absolute top-0 left-0 w-full border-b border-outline-variant/50 transition-colors duration-(--dur-state-change)",
                  selected ? "bg-surface-container" : "hover:bg-surface-low",
                ].join(" ")}
                style={{ height: `${vRow.size}px`, transform: `translateY(${vRow.start}px)` }}
              >
                {row.getAllCells().map((cell) => (
                  <td key={cell.id} className={cellClass(cell.column.id)}>
                    {cell.column.id === "msg" ? (
                      // The button's ::after covers the whole row, so a click anywhere on it selects the line.
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onSelect(line)}
                        className="block w-full cursor-pointer truncate text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-[-2px] focus-visible:after:outline-primary"
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </button>
                    ) : (
                      flexRender(cell.column.columnDef.cell, cell.getContext())
                    )}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
