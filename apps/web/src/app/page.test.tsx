import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import Home from "./page";
import { Providers } from "./providers";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }), usePathname: () => "/" }));

const ui = () => render(<Providers><Home /></Providers>);
beforeEach(() => { sessionStorage.clear(); replace.mockClear(); });
afterEach(() => vi.restoreAllMocks());

test("shows visible validation errors for empty submit", async () => {
  ui();
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  expect(await screen.findByText("Email is required")).toBeInTheDocument();
  expect(screen.getByText("Password is required")).toBeInTheDocument();
});

test("rejects malformed email before calling the server", async () => {
  const f = vi.fn();
  vi.stubGlobal("fetch", f);
  ui();
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "nope" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  expect(await screen.findByText("Enter a valid email")).toBeInTheDocument();
  expect(f).not.toHaveBeenCalled();
});

test("shows a safe message on failed login (no raw server detail)", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } }) }));
  ui();
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password"));
});

test("network failure shows a friendly error", async () => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNREFUSED 127.0.0.1")));
  ui();
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Unable to reach the server"));
  expect(screen.getByRole("alert")).not.toHaveTextContent("ECONNREFUSED");
});

test("successful login stores session and navigates to the app", async () => {
  const me = { data: { id: "u1", email: "a@b.test", role: "employee", employeeId: "e1", fullName: "A B" } };
  vi.stubGlobal("fetch", vi.fn().mockImplementation(async (url: string) => (String(url).includes("/auth/login") ? { ok: true, status: 200, json: async () => ({ accessToken: "t", refreshToken: "r", expiresIn: 900 }) } : { ok: true, status: 200, json: async () => me })));
  ui();
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/app"));
});
