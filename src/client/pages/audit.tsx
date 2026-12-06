import { api, User } from "../api";
import { Badge, Card, Empty, useAsync } from "../ui";

interface Row {
  id: string;
  action: string;
  entity: string;
  entity_id: string;
  details: string;
  created_at: string;
  user_name: string | null;
}

const LABELS: Record<string, string> = {
  create: "إضافة",
  update: "تعديل",
  delete: "حذف",
  pay: "تحصيل",
  terminate: "إنهاء عقد",
  login: "دخول",
};

const ENTITIES: Record<string, string> = {
  unit: "وحدة",
  tenant: "مستأجر",
  contract: "عقد",
  payment: "دفعة",
  expense: "مصروف",
  user: "مستخدم",
  session: "جلسة",
};

export default function Audit({ user }: { user: User }) {
  const list = useAsync<{ rows: Row[]; total: number }>(() => api("/audit?limit=50"), []);
  return (
    <Card title={"سجل العمليات (" + (list.data?.total ?? 0) + ")"}>
      <div className="table-wrap">
        {list.loading ? (
          <Empty text="جارٍ التحميل…" />
        ) : (list.data?.rows.length ?? 0) === 0 ? (
          <Empty />
        ) : (
          <table>
            <thead>
              <tr>
                <th>الوقت</th>
                <th>المستخدم</th>
                <th>العملية</th>
                <th>على</th>
                <th>تفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {list.data!.rows.map((row) => (
                <tr key={row.id}>
                  <td className="num">{row.created_at.slice(0, 16)}</td>
                  <td>{row.user_name ?? "—"}</td>
                  <td><Badge value={LABELS[row.action] ?? row.action} /></td>
                  <td>{ENTITIES[row.entity] ?? row.entity}</td>
                  <td>{row.details || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Card>
  );
}
