import "../env.js";
import bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { createDb } from "./client.js";
import { departments, employees, users } from "./schema.js";

// Synthetic data only. Password comes from SEED_PASSWORD (never committed). Idempotent.
const password = process.env.SEED_PASSWORD;
if (!password || password.length < 12) throw new Error("SEED_PASSWORD (>=12 chars) is required");
const { pool, db } = createDb(process.env.DATABASE_URL!);
const hash = await bcrypt.hash(password, 10);

for (const name of ["Engineering", "Human Resources", "Finance", "Operations"]) {
  await db.insert(departments).values({ name }).onConflictDoNothing();
}
const dept = async (name: string) => (await db.select().from(departments).where(eq(departments.name, name)))[0].id;
const [eng, hr, fin] = [await dept("Engineering"), await dept("Human Resources"), await dept("Finance")];

const people = [
  { code: "E001", fullName: "Asha Admin", email: "admin@peoplecore.test", role: "administrator" as const, dept: hr },
  { code: "E002", fullName: "Harish HR", email: "hr@peoplecore.test", role: "hr_officer" as const, dept: hr },
  { code: "E003", fullName: "Priya Payroll", email: "payroll@peoplecore.test", role: "payroll_specialist" as const, dept: fin },
  { code: "E004", fullName: "Manoj Manager", email: "manager@peoplecore.test", role: "manager" as const, dept: eng },
  { code: "E005", fullName: "Esha Employee", email: "employee@peoplecore.test", role: "employee" as const, dept: eng },
];
let managerId: string | undefined;
for (const p of people) {
  await db
    .insert(employees)
    .values({ code: p.code, fullName: p.fullName, email: p.email, departmentId: p.dept, status: "active", hireDate: "2024-01-15" })
    .onConflictDoNothing();
  const [emp] = await db.select().from(employees).where(eq(employees.email, p.email));
  if (p.role === "manager") managerId = emp.id;
  await db.insert(users).values({ email: p.email, passwordHash: hash, role: p.role, employeeId: emp.id }).onConflictDoNothing();
}
if (managerId) await db.update(employees).set({ managerId }).where(eq(employees.email, "employee@peoplecore.test"));
console.log("seed complete (synthetic users: admin/hr/payroll/manager/employee@peoplecore.test)");
await pool.end();
