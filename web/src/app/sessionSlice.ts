import { createSlice } from "@reduxjs/toolkit";

export interface SessionState {
  expired: boolean;
}

const initialState: SessionState = {
  expired: false,
};

export const sessionSlice = createSlice({
  name: "session",
  initialState,
  reducers: {
    sessionExpired(state) {
      state.expired = true;
    },
    resetSession(state) {
      state.expired = false;
    },
  },
});

export const { sessionExpired, resetSession } = sessionSlice.actions;
export const sessionReducer = sessionSlice.reducer;
