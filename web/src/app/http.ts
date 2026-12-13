import type { BaseQueryFn } from "@reduxjs/toolkit/query";
import { sessionExpired } from "./sessionSlice";

export class SessionExpiredError extends Error {
  readonly status: number;

  constructor(status: number, message = "Session expired") {
    super(message);
    this.name = "SessionExpiredError";
    this.status = status;
  }
}

export interface HttpRequestArgs {
  url: string;
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
}

export interface HttpQueryError {
  status: number | "FETCH_ERROR" | "SESSION_EXPIRED";
  message: string;
  data?: unknown;
}

export const httpBaseQuery: BaseQueryFn<string | HttpRequestArgs, unknown, HttpQueryError> = async (rawArgs, api) => {
  const args: HttpRequestArgs = typeof rawArgs === "string" ? { url: rawArgs } : rawArgs;
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...args.headers,
  };

  let bodyInit: BodyInit | undefined;
  if (args.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyInit = JSON.stringify(args.body);
  }

  try {
    const response = await fetch(args.url, {
      method: args.method ?? "GET",
      credentials: "same-origin",
      headers,
      body: bodyInit,
    });

    if (response.status === 401 || response.status === 403) {
      api.dispatch(sessionExpired());
      return {
        error: {
          status: response.status,
          message: new SessionExpiredError(response.status).message,
        },
      };
    }

    if (response.status === 204) {
      return { data: undefined };
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (!contentType.includes("application/json")) {
      api.dispatch(sessionExpired());
      return {
        error: {
          status: "SESSION_EXPIRED",
          message: new SessionExpiredError(response.status, "Unexpected non-JSON response").message,
        },
      };
    }

    const data: unknown = await response.json();
    if (!response.ok) {
      const errMsg =
        typeof data === "object" && data !== null && "error" in data && typeof data.error === "string"
          ? data.error
          : `Request failed (${response.status})`;
      return {
        error: {
          status: response.status,
          message: errMsg,
          data,
        },
      };
    }

    return { data };
  } catch (err) {
    return {
      error: {
        status: "FETCH_ERROR",
        message: err instanceof Error ? err.message : "Network error",
      },
    };
  }
};
