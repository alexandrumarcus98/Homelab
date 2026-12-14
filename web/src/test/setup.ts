import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

// Views are lazy routes; under a parallel full run a cold chunk import can exceed the 1 s default.
configure({ asyncUtilTimeout: 3000 });

if (typeof window !== "undefined") {
  window.scrollTo = () => {};
}

afterEach(() => {
  cleanup();
});
