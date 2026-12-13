import { configureStore } from "@reduxjs/toolkit";
import { setupListeners } from "@reduxjs/toolkit/query";
import { opsApi } from "./opsApi";
import { sessionReducer } from "./sessionSlice";

export function createOpsStore() {
  const store = configureStore({
    reducer: {
      session: sessionReducer,
      [opsApi.reducerPath]: opsApi.reducer,
    },
    middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(opsApi.middleware),
  });
  setupListeners(store.dispatch);
  return store;
}

export const store = createOpsStore();

export type RootState = ReturnType<typeof store.getState>;
export type AppDispatch = typeof store.dispatch;
