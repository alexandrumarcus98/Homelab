import { useNavigate, useRouterState } from "@tanstack/react-router";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { Card } from "./Card";

const XL_BREAKPOINT = 1280;

function useIsXl(): boolean {
  const [isXl, setIsXl] = useState<boolean>(() =>
    typeof window === "undefined" ? true : window.innerWidth >= XL_BREAKPOINT,
  );

  useEffect(() => {
    const onResize = () => setIsXl(window.innerWidth >= XL_BREAKPOINT);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return isXl;
}

export interface MasterDetailProps<T> {
  items: T[];
  getId: (item: T) => string;
  renderRow: (item: T, selected: boolean) => ReactNode;
  renderDetail: (item: T) => ReactNode;
  selectedId?: string;
  onSelect?: (id: string) => void;
  emptyText?: string;
  label?: string;
  syncUrl?: boolean;
}

export function MasterDetail<T>({
  items,
  getId,
  renderRow,
  renderDetail,
  selectedId: controlledId,
  onSelect,
  emptyText = "No items to display.",
  label = "Items",
  syncUrl = true,
}: MasterDetailProps<T>) {
  const isXl = useIsXl();
  const navigate = useNavigate();
  const urlSel = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return typeof search.sel === "string" && search.sel.length > 0 ? search.sel : undefined;
    },
  });

  const [internalId, setInternalId] = useState<string | undefined>(undefined);

  const ids = useMemo(() => items.map(getId), [items, getId]);

  const activeId = useMemo(() => {
    if (controlledId && ids.includes(controlledId)) return controlledId;
    if (syncUrl && urlSel && ids.includes(urlSel)) return urlSel;
    if (internalId && ids.includes(internalId)) return internalId;
    return ids[0];
  }, [controlledId, ids, internalId, syncUrl, urlSel]);

  const selectedIndex = useMemo(() => (activeId ? ids.indexOf(activeId) : -1), [activeId, ids]);
  const selectedItem = selectedIndex >= 0 ? items[selectedIndex] : undefined;

  const commitSelection = useCallback(
    (id: string) => {
      setInternalId(id);
      onSelect?.(id);
      if (syncUrl) {
        void navigate({
          to: ".",
          search: (prev: Record<string, unknown>) => ({
            ...prev,
            sel: id,
          }),
          replace: true,
        });
      }
    },
    [navigate, onSelect, syncUrl],
  );

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (items.length === 0) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIdx = selectedIndex < 0 ? 0 : Math.min(items.length - 1, selectedIndex + 1);
      const nextId = ids[nextIdx];
      if (nextId) commitSelection(nextId);
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIdx = selectedIndex <= 0 ? 0 : selectedIndex - 1;
      const prevId = ids[prevIdx];
      if (prevId) commitSelection(prevId);
      return;
    }

    if (e.key === "Enter" && activeId) {
      e.preventDefault();
      commitSelection(activeId);
    }
  };

  if (items.length === 0) {
    return (
      <Card>
        <p className="py-4 text-body-md text-on-surface-variant">{emptyText}</p>
      </Card>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-gutter-xl xl:grid-cols-12">
      <div className="xl:col-span-7">
        <div
          role="listbox"
          tabIndex={0}
          aria-label={label}
          aria-activedescendant={activeId ? `md-opt-${activeId}` : undefined}
          onKeyDown={handleKeyDown}
          className="divide-y divide-outline-variant overflow-hidden rounded-lg border border-outline-variant bg-surface-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {items.map((item) => {
            const id = getId(item);
            const selected = id === activeId;
            return (
              <div key={id}>
                <div
                  id={`md-opt-${id}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={selected}
                  onClick={() => commitSelection(id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      commitSelection(id);
                    }
                  }}
                  className={[
                    "cursor-pointer px-gutter-lg py-gutter-md transition-colors duration-(--dur-state-change)",
                    selected ? "bg-surface-container" : "hover:bg-surface-low",
                  ].join(" ")}
                >
                  {renderRow(item, selected)}
                </div>
                {!isXl && selected ? (
                  <div className="border-t border-outline-variant bg-surface-high p-gutter-lg">
                    {renderDetail(item)}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {isXl ? (
        <div className="xl:col-span-5 xl:sticky xl:top-gutter-xl xl:self-start">
          {selectedItem ? (
            renderDetail(selectedItem)
          ) : (
            <Card>
              <p className="text-body-md text-on-surface-variant">Select an item to inspect.</p>
            </Card>
          )}
        </div>
      ) : null}
    </div>
  );
}
