import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOpsStore } from "@/app/store";
import { useAction } from "@/app/useAction";
import { makeActionIntent, makeActionStatus } from "@/test/fixtures/ops";
import { jsonRes } from "@/test/render";
import { MasterDetail } from "@/ui/MasterDetail";

interface DemoItem {
  id: string;
  label: string;
  detail: string;
}

const DEMO_ITEMS: DemoItem[] = [
  { id: "alpha", label: "Alpha node", detail: "Detail for alpha" },
  { id: "beta", label: "Beta node", detail: "Detail for beta" },
  { id: "gamma", label: "Gamma node", detail: "Detail for gamma" },
];

function renderWithRouter(Component: () => React.ReactElement, initialEntry = "/") {
  Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 1440 });
  const rootRoute = createRootRoute({
    validateSearch: (search: Record<string, unknown>) => ({
      sel: typeof search.sel === "string" ? search.sel : undefined,
    }),
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: Component,
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([indexRoute]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  const store = createOpsStore();
  render(
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>,
  );
  return { router, store };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("B1 shared interaction patterns", () => {
  it("moves aria-selected with ArrowDown and writes sel to the URL", async () => {
    const user = userEvent.setup();
    const { router } = renderWithRouter(() => (
      <MasterDetail
        items={DEMO_ITEMS}
        getId={(i) => i.id}
        renderRow={(i) => <span>{i.label}</span>}
        renderDetail={(i) => <p>{i.detail}</p>}
        label="Demo list"
      />
    ));

    const listbox = await screen.findByRole("listbox", { name: "Demo list" });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Detail for alpha")).toBeInTheDocument();

    listbox.focus();
    await user.keyboard("{ArrowDown}");

    await waitFor(() => {
      expect(options[1]).toHaveAttribute("aria-selected", "true");
      expect((router.state.location.search as Record<string, unknown>).sel).toBe("beta");
    });
    expect(screen.getByText("Detail for beta")).toBeInTheDocument();
  });

  it("places initial focus on Cancel and shows destructive warning", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonRes(
          makeActionIntent({
            kind: "container.restart",
            target: "booth-app",
            summary: "Restart container booth-app",
            destructive: true,
          }),
          201,
        ),
      ),
    );

    function Harness() {
      const action = useAction();
      return (
        <>
          <button type="button" onClick={() => action.start("container.restart", "booth-app")}>
            Restart
          </button>
          {action.dialog}
        </>
      );
    }

    renderWithRouter(Harness);
    await user.click(await screen.findByRole("button", { name: "Restart" }));

    const cancelBtn = await screen.findByRole("button", { name: "Cancel" });
    expect(cancelBtn).toHaveFocus();
    expect(await screen.findByText(/This is destructive/i)).toBeInTheDocument();
  });

  it("submits confirmIntent exactly once on rapid double-click", async () => {
    const user = userEvent.setup();
    let confirmCalls = 0;

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v2/actions/intents")) {
          return jsonRes(makeActionIntent(), 201);
        }
        if (url.endsWith("/confirm")) {
          confirmCalls += 1;
          await new Promise((r) => setTimeout(r, 40));
          return jsonRes(makeActionStatus({ status: "succeeded", output: "Done OK" }), 202);
        }
        return jsonRes(makeActionStatus({ status: "succeeded", output: "Done OK" }), 200);
      }),
    );

    function Harness() {
      const action = useAction();
      return (
        <>
          <button type="button" onClick={() => action.start("job.run", "health-check-all")}>
            Run
          </button>
          {action.dialog}
        </>
      );
    }

    renderWithRouter(Harness);
    await user.click(await screen.findByRole("button", { name: "Run" }));

    const confirmBtn = await screen.findByRole("button", { name: "Confirm" });
    await waitFor(() => expect(confirmBtn).toBeEnabled());
    await user.dblClick(confirmBtn);

    await waitFor(() => {
      expect(screen.getByText("Done OK")).toBeInTheDocument();
    });
    expect(confirmCalls).toBe(1);
  });

  it("shows 'Expired, start again' when confirm returns 410", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v2/actions/intents")) {
          return jsonRes(makeActionIntent(), 201);
        }
        if (url.endsWith("/confirm")) {
          return jsonRes({ error: "Intent expired" }, 410);
        }
        return jsonRes({ error: "Not found" }, 404);
      }),
    );

    function Harness() {
      const action = useAction();
      return (
        <>
          <button type="button" onClick={() => action.start("job.run", "health-check-all")}>
            Run
          </button>
          {action.dialog}
        </>
      );
    }

    renderWithRouter(Harness);
    await user.click(await screen.findByRole("button", { name: "Run" }));
    const confirmBtn = await screen.findByRole("button", { name: "Confirm" });
    await waitFor(() => expect(confirmBtn).toBeEnabled());
    await user.click(confirmBtn);

    expect(await screen.findByText("Expired, start again")).toBeInTheDocument();
  });
});
