import { api, egp, shortDate, User } from "../api";
import { Badge, Card, Empty, Money, useAsync } from "../ui";

interface DashboardData {
  units: { total: number; available: number; rented: number; maintenance: number; occupancy: number };
  money: { due: number; collected: number; overdue: number; expenses: number; net: number };
  activeContracts: number;
  expiring: { id: string; end_date: string; unit_code: string; tenant_name: string }[];
  upcoming: { id: string; due_date: string; amount: number; unit_code: string; tenant_name: string }[];
  activity: { id: string; action: string; entity: string; created_at: string; user_name: string | null }[];
}

const ACTIONS: Record<string, string> = {
  create: "إضافة",
  update: "تعديل",
  delete: "حذف",
  pay: "تحصيل",
  terminate: "إنهاء عقد",
  login: "دخول",
};

export default function Dashboard({ user }: { user: User }) {
  const { data, loading } = useAsync<DashboardData>(() => api("/dashboard"), []);
  const collections = useAsync<{ rows: { month: string; due: number; collected: number }[] }>(
    () => api("/reports/collections"),
    [],
  );

  if (loading || !data) return <div className="empty">جارٍ تحميل البيانات…</div>;

  const rows = collections.data?.rows ?? [];
  const peak = Math.max(1, ...rows.map((r) => r.due));

  return (
    <>
      <div className="grid grid-4">
        <div className="kpi accent">
          <div className="label">تحصيل الشهر</div>
          <div className="value">{egp(data.money.collected)}</div>
          <div className="hint">من إجمالي مستحق {egp(data.money.due)}</div>
        </div>
        <div className="kpi">
          <div className="label">متأخرات</div>
          <div className="value" style={{ color: data.money.overdue ? "#b91c1c" : undefined }}>
            {egp(data.money.overdue)}
          </div>
          <div className="hint">دفعات فات ميعادها ولسه متحصلة</div>
        </div>
        <div className="kpi">
          <div className="label">نسبة الإشغال</div>
          <div className="value">{data.units.occupancy}%</div>
          <div className="hint">
            {data.units.rented} مؤجرة · {data.units.available} متاحة · {data.units.maintenance} صيانة
          </div>
        </div>
        <div className="kpi">
          <div className="label">صافي الشهر</div>
          <div className="value">{egp(data.money.net)}</div>
          <div className="hint">بعد مصروفات {egp(data.money.expenses)}</div>
        </div>
      </div>

      <div className="grid grid-2">
        <Card title="التحصيل مقابل المستحق — آخر ٦ شهور">
          <div className="card-body">
            {rows.length === 0 ? (
              <Empty />
            ) : (
              <>
                <div className="bars">
                  {rows.map((row) => {
                    const dueH = Math.round((row.due / peak) * 100);
                    const paidH = Math.round((row.collected / peak) * 100);
                    return (
                      <div className="bar-col" key={row.month}>
                        <div className="bar-stack">
                          <div className="bar bar-paid" style={{ height: paidH + "%" }} title={"محصل " + egp(row.collected)} />
                          <div className="bar bar-due" style={{ height: Math.max(2, dueH - paidH) + "%" }} title={"متبقي " + egp(row.due - row.collected)} />
                        </div>
                        <span className="bar-label">{row.month}</span>
                      </div>
                    );
                  })}
                </div>
                <div className="legend" style={{ marginTop: 12 }}>
                  <span><i style={{ background: "#0f766e" }} />محصل</span>
                  <span><i style={{ background: "#cbd5e1" }} />متبقي</span>
                </div>
              </>
            )}
          </div>
        </Card>

        <Card title="دفعات مستحقة قريبًا">
          <div className="table-wrap">
            {data.upcoming.length === 0 ? (
              <Empty text="لا توجد دفعات مستحقة" />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>الاستحقاق</th>
                    <th>الوحدة</th>
                    <th>المستأجر</th>
                    <th>المبلغ</th>
                  </tr>
                </thead>
                <tbody>
                  {data.upcoming.map((row) => (
                    <tr key={row.id}>
                      <td>{shortDate(row.due_date)}</td>
                      <td>{row.unit_code}</td>
                      <td>{row.tenant_name}</td>
                      <td><Money value={row.amount} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      <div className="grid grid-2">
        <Card title="عقود تنتهي خلال ٤٥ يوم">
          <div className="table-wrap">
            {data.expiring.length === 0 ? (
              <Empty text="لا توجد عقود قاربت على الانتهاء" />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>الوحدة</th>
                    <th>المستأجر</th>
                    <th>تاريخ الانتهاء</th>
                  </tr>
                </thead>
                <tbody>
                  {data.expiring.map((row) => (
                    <tr key={row.id}>
                      <td>{row.unit_code}</td>
                      <td>{row.tenant_name}</td>
                      <td>{shortDate(row.end_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>

        <Card title="آخر العمليات">
          <div className="table-wrap">
            {data.activity.length === 0 ? (
              <Empty />
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>العملية</th>
                    <th>المستخدم</th>
                    <th>الوقت</th>
                  </tr>
                </thead>
                <tbody>
                  {data.activity.map((row) => (
                    <tr key={row.id}>
                      <td><Badge value={ACTIONS[row.action] ?? row.action} /></td>
                      <td>{row.user_name ?? "—"}</td>
                      <td className="num">{row.created_at.slice(0, 16)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Card>
      </div>

      {user.role === "viewer" && (
        <div className="hint-box">حسابك للقراءة فقط: تقدر تشوف كل البيانات لكن مش هتقدر تضيف أو تعدل.</div>
      )}
    </>
  );
}
