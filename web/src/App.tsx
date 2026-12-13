import { RouterProvider } from "@tanstack/react-router";
import { Provider } from "react-redux";
import { store as defaultStore } from "@/app/store";
import { router as defaultRouter } from "@/router";

export interface AppProps {
  router?: typeof defaultRouter;
  store?: typeof defaultStore;
}

export function App({ router = defaultRouter, store = defaultStore }: AppProps) {
  return (
    <Provider store={store}>
      <RouterProvider router={router} />
    </Provider>
  );
}
