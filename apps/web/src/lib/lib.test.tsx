import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import { ApiError, friendlyError, inr } from "./api";
import { navFor } from "./session";
import { LeaveForm } from "@/components/LeaveForm";
import { QueryState } from "@/components/ui";

describe("money formatting is string-based (no float math)", () => {
  test.each([["1234567.5", "₹12,34,567.50"], ["0", "₹0.00"], ["999", "₹999.00"], ["-2952.38", "-₹2,952.38"], [null, "—"], ["65600.00", "₹65,600.00"]])("%s", (v, out) => expect(inr(v as string | null)).toBe(out));
});

describe("error messages are safe for end users", () => {
  test("maps statuses", () => {
    expect(friendlyError(new ApiError(403, "FORBIDDEN", "Insufficient role"))).toMatch(/permission/);
    expect(friendlyError(new ApiError(401, "INVALID_CREDENTIALS", "x"))).toBe("Invalid email or password.");
    expect(friendlyError(new ApiError(401, "INVALID_TOKEN", "x"))).toMatch(/session has expired/);
    expect(friendlyError(new ApiError(429, "RATE_LIMITED", "x"))).toMatch(/Too many/);
    expect(friendlyError(new ApiError(500, "INTERNAL_ERROR", "stack trace here"))).not.toMatch(/stack/);
    expect(friendlyError(new ApiError(409, "LEAVE_OVERLAP", "Overlaps with an existing pending or approved leave"))).toMatch(/Overlaps/);
    expect(friendlyError(new TypeError("fetch failed"))).toMatch(/Unable to reach/);
  });
});

describe("navigation is role-tailored (UX only; the server enforces access)", () => {
  const labels = (r: Parameters<typeof navFor>[0]) => navFor(r).map((n) => n.label);
  test("employee", () => { expect(labels("employee")).not.toContain("People"); expect(labels("employee")).not.toContain("Payroll"); expect(labels("employee")).not.toContain("Approvals"); });
  test("manager", () => { expect(labels("manager")).toContain("Approvals"); expect(labels("manager")).not.toContain("Payroll"); });
  test("hr", () => { expect(labels("hr_officer")).toEqual(expect.arrayContaining(["People", "Analytics", "Approvals"])); expect(labels("hr_officer")).not.toContain("Payroll"); });
  test("payroll", () => { expect(labels("payroll_specialist")).toContain("Payroll"); expect(labels("payroll_specialist")).not.toContain("People"); });
  test("admin sees everything", () => { expect(labels("administrator")).toEqual(expect.arrayContaining(["People", "Payroll", "Admin", "Analytics"])); });
});

describe("LeaveForm validation", () => {
  const types = [{ id: "t1", name: "Annual leave" }];
  test("requires fields and shows accessible errors", async () => {
    const onSubmit = vi.fn();
    render(<LeaveForm types={types} onSubmit={onSubmit} pending={false} />);
    fireEvent.click(screen.getByRole("button", { name: /request leave/i }));
    expect(await screen.findByText("Choose a leave type")).toBeInTheDocument();
    expect(screen.getByText("Start date is required")).toBeInTheDocument();
    expect(onSubmit).not.toHaveBeenCalled();
  });
  test("rejects end before start; submits valid data", async () => {
    const onSubmit = vi.fn();
    render(<LeaveForm types={types} onSubmit={onSubmit} pending={false} />);
    fireEvent.change(screen.getByLabelText("Leave type"), { target: { value: "t1" } });
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2027-03-10" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-03-09" } });
    fireEvent.click(screen.getByRole("button", { name: /request leave/i }));
    expect(await screen.findByText("End date must be on or after start date")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2027-03-11" } });
    fireEvent.click(screen.getByRole("button", { name: /request leave/i }));
    await vi.waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ leaveTypeId: "t1", startDate: "2027-03-10", endDate: "2027-03-11" })));
  });
  test("shows server error and disables button while pending", () => {
    render(<LeaveForm types={types} onSubmit={() => {}} pending error="Insufficient leave balance" />);
    expect(screen.getByRole("alert")).toHaveTextContent("Insufficient leave balance");
    expect(screen.getByRole("button", { name: /submitting/i })).toBeDisabled();
  });
});

describe("QueryState: loading / error / empty / content", () => {
  const base = { isLoading: false, isError: false, error: null, data: { data: [1] } };
  test("loading", () => { render(<QueryState q={{ ...base, isLoading: true }}>x</QueryState>); expect(screen.getByRole("status")).toHaveTextContent("Loading"); });
  test("error is friendly with retry", () => { const refetch = vi.fn(); render(<QueryState q={{ ...base, isError: true, error: new ApiError(500, "X", "internal detail"), refetch }}>x</QueryState>); expect(screen.getByRole("alert")).not.toHaveTextContent("internal detail"); fireEvent.click(screen.getByText("Retry")); expect(refetch).toHaveBeenCalled(); });
  test("empty", () => { render(<QueryState q={{ ...base, data: { data: [] } }} empty="Nothing here">x</QueryState>); expect(screen.getByText("Nothing here")).toBeInTheDocument(); });
  test("content", () => { render(<QueryState q={base}>shown</QueryState>); expect(screen.getByText("shown")).toBeInTheDocument(); });
});
