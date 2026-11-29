import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import Home from "./page";

afterEach(() => vi.restoreAllMocks());

test("shows visible validation errors for empty submit", async () => {
  render(<Home />);
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  expect(await screen.findByText("Email is required")).toBeInTheDocument();
});

test("shows safe server error on failed login", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 401, json: async () => ({ error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password" } }) }));
  render(<Home />);
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Invalid email or password"));
});

test("shows success state on valid login", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ accessToken: "t", refreshToken: "r", expiresIn: 900 }) }));
  render(<Home />);
  fireEvent.change(screen.getByLabelText(/email/i), { target: { value: "a@b.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "x" } });
  fireEvent.click(screen.getByRole("button", { name: /sign in/i }));
  await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/signed in/i));
});
