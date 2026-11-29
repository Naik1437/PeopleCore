import { z } from "zod";

export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type Page = z.infer<typeof pageQuery>;
export const offset = (p: Page) => (p.page - 1) * p.pageSize;
export const paged = <T>(data: T[], total: number, p: Page) => ({ data, meta: { page: p.page, pageSize: p.pageSize, total, totalPages: Math.max(1, Math.ceil(total / p.pageSize)) } });
