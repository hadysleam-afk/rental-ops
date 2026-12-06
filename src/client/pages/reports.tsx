import { api, egp, User } from "../api";
import { Card, Empty, Money, useAsync } from "../ui";

interface Report {
  rows: { month: string; due: number; collected: number }[];
  byBranch: { branch: string; collected: number; expenses: number }[];
}

export default function Reports({ user }: { user: User }) {
  const { data, loading } = useAsync<Report>(() => api("/reports/collections"), []);
  if (loading || !data) return <div className="empty">جارٍ تحميل التقارير…</div>;

  const peak = Math.max(1, ...data.rows.map((r) => r.due));
  const totals = data.byBranch.reduce(
    (acc, row) => ({ collected: acc.collected + row.collected, expenses: acc.expenses + row.expenses }),
    { collected: 0, expenses: 0 },
  );

  return (
    <>
      <div className="grid grid-3">
        <div className="kpi">
          <div className="label">إجمالي المحصل</div>
          <div className="value">{egp(totals.collected)}</div>
        </div>
        <div className="kpi">
          <div className="label">إجمالي المصروفات</div>
          <div className="value">{egp(totals.expenses)}</div>
        </div>
        <div className="kpi accent">
          <div className="label">الصافي</div>
          <div className="value">{egp(totals.collected - totals.expenses)}</div>
        </div>
      </div>

      <Card title="التحصيل الشهري — آخر ٦ شهور">
        <div className="card-body">
          {data.rows.length === 0 ? (
            <Empty />
          ) : (
            <div className="bars">
              {data.rows.map((row) => {
                const dueH = Math.round((row.due / peak) * 100);
                const paidH = Math.round((row.collected / peak) * 100);
                return (
                  <div className="bar-col" key={row.month}>
                    <div className="bar-stack">
                      <div className="bar bar-paid" style={{ height: paidH + "%" }} />
                      <div className="bar bar-due" style={{ height: Math.max(2, dueH - paidH) + "%" }} />
                    </div>
                    <span className="bar-label">{row.month}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <Card title="الأداء حسب الفرع">
        <div className="table-wrap">
          {data.byBranch.length === 0 ? (
            <Empty />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>الفرع</th>
                  <th>المحصل</th>
                  <th>المصروفات</th>
                  <th>الصافي</th>
                </tr>
              </thead>
              <tbody>
                {data.byBranch.map((row) => (
                  <tr key={row.branch}>
                    <td>{row.branch}</td>
                    <td><Money value={row.collected} /></td>
                    <td><Money value={row.expenses} /></td>
                    <td><Money value={row.collected - row.expenses} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Card title="تفصيل شهري">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>الشهر</th>
                <th>المستحق</th>
                <th>المحصل</th>
                <th>نسبة التحصيل</th>
              </tr>
            </thead>
            <tbody>
              {data.rows.map((row) => (
                <tr key={row.month}>
                  <td className="num">{row.month}</td>
                  <td><Money value={row.due} /></td>
                  <td><Money value={row.collected} /></td>
                  <td className="num">{row.due ? Math.round((row.collected / row.due) * 100) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}
