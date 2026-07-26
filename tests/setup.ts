import "@testing-library/jest-dom/vitest";

// React 19 / RTL: opt into act() environment so state updates in tests
// don't emit "not configured to support act(...)" warnings.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
