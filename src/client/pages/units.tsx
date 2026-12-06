import { FormEvent, useState } from "react";
import { api, User } from "../api";
import { Alert, Badge, Card, Empty, Field, Modal, Money, useAsync } from "../ui";

interface Unit {
  id: string;
  code: string;
  name: string;
  kind: string;
  area_m2: number;
  rent_amount: number;
  status: string;
  branch_name: string;
  tenant_name: string | null;
}

export default function Units({ user }: { user: User }) {
  const [status, setStatus] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const list = useAsync<{ rows: Unit[]; total: number }>(
    () => api("/units?status=" + encodeURIComponent(status) + "&q=" + encodeURIComponent(query)),
    [status, query],
  );
  const bootstrap = useAsync<{ branches: { id: string; name: string }[] }>(() => api("/bootstrap"), []);
  const canWrite = user.role === "owner" || user.role === "manager";

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      await api("/units", {
        method: "POST",
        body: {
          code: form.get("code"),
          name: form.get("name"),
          kind: form.get("kind"),
          branchId: form.get("branchId"),
          areaM2: Number(form.get("areaM2")),
          rentAmount: Number(form.get("rentAmount")),
          notes: form.get("notes"),
        },
      });
      setOpen(false);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const toggleMaintenance = async (unit: Unit) => {
    const next = unit.status === "صيانة" ? "متاحة" : "صيانة";
    try {
      await api("/units/" + unit.id, { method: "PATCH", body: { status: next } });
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <Card
        title={"الوحدات (" + (list.data?.total ?? 0) + ")"}
        action={
          canWrite && (
            <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
              + وحدة جديدة
            </button>
          )
        }
      >
        <div className="card-body">
          <div className="toolbar">
            <input placeholder="بحث بالكود أو الاسم" value={query} onChange={(e) => setQuery(e.target.value)} />
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">كل الحالات</option>
              <option value="متاحة">متاحة</option>
              <option value="مؤجرة">مؤجرة</option>
              <option value="صيانة">صيانة</option>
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
                  <th>الكود</th>
                  <th>الوحدة</th>
                  <th>النوع</th>
                  <th>الفرع</th>
                  <th>المستأجر الحالي</th>
                  <th>الإيجار</th>
                  <th>الحالة</th>
                  {canWrite && <th />}
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((unit) => (
                  <tr key={unit.id}>
                    <td className="num">{unit.code}</td>
                    <td>{unit.name}</td>
                    <td>{unit.kind}</td>
                    <td>{unit.branch_name}</td>
                    <td>{unit.tenant_name ?? "—"}</td>
                    <td><Money value={unit.rent_amount} /></td>
                    <td><Badge value={unit.status} /></td>
                    {canWrite && (
                      <td>
                        <button className="btn btn-sm btn-ghost" onClick={() => toggleMaintenance(unit)}>
                          {unit.status === "صيانة" ? "إرجاع للخدمة" : "تحويل لصيانة"}
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal title="وحدة جديدة" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={create} className="form-grid">
          <Field label="الكود">
            <input name="code" required placeholder="A-301" />
          </Field>
          <Field label="الاسم">
            <input name="name" required placeholder="شقة ٣٠١ — الدور الثالث" />
          </Field>
          <Field label="النوع">
            <select name="kind" defaultValue="سكني">
              <option>سكني</option>
              <option>تجاري</option>
              <option>معدات</option>
            </select>
          </Field>
          <Field label="الفرع">
            <select name="branchId" required>
              {(bootstrap.data?.branches ?? []).map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المساحة (م²)">
            <input name="areaM2" type="number" min="0" defaultValue={0} />
          </Field>
          <Field label="الإيجار الشهري (ج.م)">
            <input name="rentAmount" type="number" min="1" step="1" required defaultValue={8500} />
          </Field>
          <div style={{ gridColumn: "1 / -1" }}>
            <Field label="ملاحظات">
              <input name="notes" placeholder="اختياري" />
            </Field>
          </div>
          <div className="form-actions" style={{ gridColumn: "1 / -1" }}>
            <button className="btn btn-primary" type="submit">
              حفظ
            </button>
            <button className="btn" type="button" onClick={() => setOpen(false)}>
              إلغاء
            </button>
          </div>
        </form>
      </Modal>
    </>
  );
}
