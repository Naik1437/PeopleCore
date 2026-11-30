"""Read-only data access. Every connection is opened with default_transaction_read_only=on, so even a bug
cannot write. SQL is parameterised; no string interpolation of user input."""
import os
from datetime import date

import psycopg
from psycopg.rows import dict_row


class Repo:
    def __init__(self, dsn: str | None = None):
        self.dsn = dsn or os.environ.get("ANALYTICS_DATABASE_URL") or os.environ["DATABASE_URL"]  # least-privilege role URL when set

    def _q(self, sql: str, params: tuple | dict = ()) -> list[dict]:
        with psycopg.connect(self.dsn, row_factory=dict_row, options="-c default_transaction_read_only=on", connect_timeout=5) as conn:
            return list(conn.execute(sql, params).fetchall())

    def headcount_by_department(self, as_of: date) -> list[dict]:
        return self._q(
            """select coalesce(d.name, 'Unassigned') as department, count(*)::int as count
               from employees e left join departments d on d.id = e.department_id
               where e.hire_date <= %(d)s and (e.terminated_at is null or e.terminated_at > %(d)s)
               group by 1 order by 1""",
            {"d": as_of},
        )

    def headcount_by_status(self) -> list[dict]:
        return self._q("select status::text as status, count(*)::int as count from employees group by 1 order by 1")

    def attendance_daily(self, start: date, end: date) -> list[dict]:
        return self._q(
            """with days as (
                 select g::date as day from generate_series(%(s)s::date, %(e)s::date, interval '1 day') g
                 where extract(isodow from g) < 6 and not exists (select 1 from holidays h where h.date = g::date)
               )
               select d.day,
                 (select count(*) from employees e where e.hire_date <= d.day and (e.terminated_at is null or e.terminated_at > d.day))::int as expected,
                 count(a.id)::int as present,
                 count(a.id) filter (where a.late_minutes > 0)::int as late,
                 coalesce(sum(a.worked_minutes), 0)::bigint as worked_total,
                 coalesce(sum(a.overtime_minutes), 0)::bigint as overtime_total
               from days d left join attendance_records a on a.work_date = d.day
               group by d.day order by d.day""",
            {"s": start, "e": end},
        )

    def leave_utilization(self, year: int) -> list[dict]:
        return self._q(
            """select t.name, sum(b.entitled) as entitled, sum(b.used) as used
               from leave_balances b join leave_types t on t.id = b.leave_type_id
               join employees e on e.id = b.employee_id and e.status <> 'terminated'
               where b.year = %(y)s group by t.name order by t.name""",
            {"y": year},
        )

    def hires_by_month(self, months: int) -> list[dict]:
        return self._q(
            """select to_char(m, 'YYYY-MM') as month, (select count(*)::int from employees e where date_trunc('month', e.hire_date) = m) as hires
               from generate_series(date_trunc('month', current_date) - make_interval(months => %(n)s - 1), date_trunc('month', current_date), interval '1 month') m order by m""",
            {"n": months},
        )

    def attrition_by_month(self, months: int) -> list[dict]:
        return self._q(
            """select to_char(m, 'YYYY-MM') as month,
                 (select count(*)::int from employees e where date_trunc('month', e.terminated_at) = m) as terminations,
                 (select count(*)::int from employees e where e.hire_date < m and (e.terminated_at is null or e.terminated_at >= m)) as headcount_start,
                 (select count(*)::int from employees e where e.hire_date < m + interval '1 month' and (e.terminated_at is null or e.terminated_at >= m + interval '1 month')) as headcount_end
               from generate_series(date_trunc('month', current_date) - make_interval(months => %(n)s - 1), date_trunc('month', current_date), interval '1 month') m order by m""",
            {"n": months},
        )
