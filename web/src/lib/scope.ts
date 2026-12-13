import { useNavigate, useRouterState } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";

export function parseScopes(param?: string): string[] {
  if (!param) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of param.split(",")) {
    const clean = part.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export function serializeScopes(ids: string[]): string | undefined {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of ids) {
    const clean = id.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.length > 0 ? out.join(",") : undefined;
}

export function useScopes(): {
  selected: string[];
  toggle: (id: string) => void;
  clear: () => void;
  matches: (scopes: string[]) => boolean;
} {
  const rawScope = useRouterState({
    select: (s) => {
      const search = s.location.search as Record<string, unknown>;
      return typeof search.scope === "string" ? search.scope : undefined;
    },
  });
  const navigate = useNavigate();

  const selected = useMemo(() => parseScopes(rawScope), [rawScope]);

  const setScopeList = useCallback(
    (next: string[]) => {
      const serialized = serializeScopes(next);
      void navigate({
        to: ".",
        search: (prev: Record<string, unknown>) => {
          const updated = { ...prev };
          if (serialized) {
            updated.scope = serialized;
          } else {
            delete updated.scope;
          }
          return updated;
        },
        replace: true,
      });
    },
    [navigate],
  );

  const toggle = useCallback(
    (id: string) => {
      if (selected.includes(id)) {
        setScopeList(selected.filter((x) => x !== id));
      } else {
        setScopeList([...selected, id]);
      }
    },
    [selected, setScopeList],
  );

  const clear = useCallback(() => {
    setScopeList([]);
  }, [setScopeList]);

  const matches = useCallback(
    (scopes: string[]) => {
      if (selected.length === 0) return true;
      return scopes.some((s) => selected.includes(s));
    },
    [selected],
  );

  return { selected, toggle, clear, matches };
}
