import "express";

declare global {
  namespace Express {
    interface Request {
      id: string;
      auth?: { userId: string; role: Role; employeeId: string | null };
    }
  }
}

export type Role = "employee" | "manager" | "hr_officer" | "payroll_specialist" | "administrator";
