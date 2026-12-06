import { useState } from "react";
import { api, shortDate, User } from "../api";
import { Alert, Badge, Card, Empty, Money, useAsync } from "../ui";

interface Payment {
  id: string;
  due_date: string;
  amount: number;
  paid_at: string | null;
  method: string | null;
  status: string;
  effective_status: string;
  unit_code: string;
  tenant_name: string;
}

const METHODS = ["نقدي", "تحويل بنكي", "شيك", "محفظة إلكترونية"];

export default function Payments({ user }: { user: User }) {
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
  const list = useAsync<{ rows: Payment[]; total: number }>(
    () => api("/payments?status=" + encodeURIComponent(status) + "&limit=50"),
    [status],
  );
  const canWrite = user.role !== "viewer";

  const pay = async (payment: Payment, method: string) => {
    setBusyId(payment.id);
    setError("");
    try {
      await api("/payments/" + payment.id + "/pay", { method: "POST", body: { method } });
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusyId("");
    }
  };

  const totals = (list.data?.rows ?? []).reduce(
    (acc, row) => {
      if (row.effective_status === "مدفوع") acc.paid += row.amount;
      else if (row.effective_status === "متأخر") acc.late += row.amount;
      else if (row.effective_status === "مستحق") acc.open += row.amount;
      return acc;
    },
    { paid: 0, open: 0, late: 0 },
  );

  return (
    <>
      <div className="grid grid-3">
        <div className="kpi">
          <div className="label">محصل (في الصفحة)</div>
          <div className="value">{((totals.paid ?? 0) / 100).toLocaleString("ar-EG")}</div>
          <div className="hint">ج.م</div>
        </div>
        <div className="kpi">
          <div className="label">مستحق</div>
          <div className="value">{((totals.open ?? 0) / 100).toLocaleString("ar-EG")}</div>
          <div className="hint">ج.م</div>
        </div>
        <div className="kpi">
          <div className="label">متأخر</div>
          <div className="value" style={{ color: totals.late ? "#b91c1c" : undefined }}>
            {((totals.late ?? 0) / 100).toLocaleString("ar-EG")}
          </div>
          <div className="hint">ج.م</div>
        </div>
      </div>

      <Card title={"الدفعات (" + (list.data?.total ?? 0) + ")"}>
        <div className="card-body">
          <div className="toolbar">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">الكل</option>
              <option value="مستحق">مستحق</option>
              <option value="متأخر">متأخر</option>
              <option value="مدفوع">مدفوع</option>
              <option value="ملغي">ملغي</option>
            </select>
          </div>
          <Alert message={error} />
        </div>
        <div className="table-wrap">
          {list.loading ? (
            <Empty text="جارٍ التحميل…" />
          ) : (list.data?.rows.length ?? 0) === 0 ? (
            <Empty />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>الاستحقاق</th>
                  <th>الوحدة</th>
                  <th>المستأجر</th>
                  <th>المبلغ</th>
                  <th>الحالة</th>
                  <th>طريقة الدفع</th>
                  {canWrite && <th>تحصيل</th>}
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((payment) => (
                  <tr key={payment.id}>
                    <td className="num">{shortDate(payment.due_date)}</td>
                    <td className="num">{payment.unit_code}</td>
                    <td>{payment.tenant_name}</td>
                    <td><Money value={payment.amount} /></td>
                    <td><Badge value={payment.effective_status} /></td>
                    <td>{payment.method ?? "—"}</td>
                    {canWrite && (
                      <td>
                        {payment.effective_status === "مدفوع" ? (
                          <span className="num">{shortDate(payment.paid_at)}</span>
                        ) : (
                          <select
                            defaultValue=""
                            disabled={busyId === payment.id}
                            onChange={(e) => {
                              if (e.target.value) pay(payment, e.target.value);
                            }}
                          >
                            <option value="">سجّل دفع…</option>
                            {METHODS.map((method) => (
                              <option key={method} value={method}>
                                {method}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>
    </>
  );
}
