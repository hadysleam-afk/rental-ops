import { FormEvent, useState } from "react";
import { api, shortDate, User } from "../api";
import { Alert, Badge, Card, Empty, Field, Modal, Money, useAsync } from "../ui";

interface Contract {
  id: string;
  unit_code: string;
  unit_name: string;
  tenant_name: string;
  tenant_phone: string;
  start_date: string;
  end_date: string;
  rent_amount: number;
  deposit: number;
  billing_cycle: string;
  status: string;
  paid_total: number;
  open_total: number;
}

export default function Contracts({ user }: { user: User }) {
  const [status, setStatus] = useState("ساري");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const list = useAsync<{ rows: Contract[]; total: number }>(
    () => api("/contracts?status=" + encodeURIComponent(status)),
    [status],
  );
  const units = useAsync<{ rows: { id: string; code: string; name: string; status: string; rent_amount: number }[] }>(
    () => api("/units?status=متاحة&limit=100"),
    [],
  );
  const tenants = useAsync<{ rows: { id: string; name: string }[] }>(() => api("/tenants?limit=100"), []);
  const canWrite = user.role === "owner" || user.role === "manager";

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      const result = await api<{ scheduledPayments: number }>("/contracts", {
        method: "POST",
        body: {
          unitId: form.get("unitId"),
          tenantId: form.get("tenantId"),
          startDate: form.get("startDate"),
          endDate: form.get("endDate"),
          rentAmount: Number(form.get("rentAmount")),
          deposit: Number(form.get("deposit") || 0),
          billingCycle: form.get("billingCycle"),
        },
      });
      setOpen(false);
      list.reload();
      units.reload();
      setError("تم إنشاء العقد وجدولة " + result.scheduledPayments + " دفعة");
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const terminate = async (contract: Contract) => {
    if (!confirm("إنهاء عقد " + contract.unit_code + "؟ هيتم إلغاء الدفعات المستحقة وإرجاع الوحدة متاحة.")) return;
    try {
      await api("/contracts/" + contract.id + "/terminate", { method: "POST" });
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <Card
        title={"العقود (" + (list.data?.total ?? 0) + ")"}
        action={
          canWrite && (
            <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
              + عقد جديد
            </button>
          )
        }
      >
        <div className="card-body">
          <div className="toolbar">
            <select value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">الكل</option>
              <option value="ساري">ساري</option>
              <option value="منتهي">منتهي</option>
              <option value="ملغي">ملغي</option>
            </select>
          </div>
          <Alert message={error} tone={error.startsWith("تم") ? "success" : "error"} />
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
                  <th>الوحدة</th>
                  <th>المستأجر</th>
                  <th>من</th>
                  <th>إلى</th>
                  <th>الإيجار</th>
                  <th>الدورة</th>
                  <th>محصل</th>
                  <th>متبقي</th>
                  <th>الحالة</th>
                  {canWrite && <th />}
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((contract) => (
                  <tr key={contract.id}>
                    <td className="num">{contract.unit_code}</td>
                    <td>{contract.tenant_name}</td>
                    <td className="num">{shortDate(contract.start_date)}</td>
                    <td className="num">{shortDate(contract.end_date)}</td>
                    <td><Money value={contract.rent_amount} /></td>
                    <td>{contract.billing_cycle}</td>
                    <td><Money value={contract.paid_total} /></td>
                    <td><Money value={contract.open_total} /></td>
                    <td><Badge value={contract.status} /></td>
                    {canWrite && contract.status === "ساري" && (
                      <td>
                        <button className="btn btn-sm btn-danger" onClick={() => terminate(contract)}>
                          إنهاء
                        </button>
                      </td>
                    )}
                    {canWrite && contract.status !== "ساري" && <td />}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal title="عقد جديد" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={create} className="form-grid">
          <Field label="الوحدة المتاحة">
            <select name="unitId" required>
              {(units.data?.rows ?? []).map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.code} — {unit.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="المستأجر">
            <select name="tenantId" required>
              {(tenants.data?.rows ?? []).map((tenant) => (
                <option key={tenant.id} value={tenant.id}>
                  {tenant.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="تاريخ البداية">
            <input name="startDate" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
          </Field>
          <Field label="تاريخ النهاية">
            <input name="endDate" type="date" required defaultValue={new Date(Date.now() + 31536000000).toISOString().slice(0, 10)} />
          </Field>
          <Field label="الإيجار للدورة (ج.م)">
            <input name="rentAmount" type="number" min="1" required defaultValue={8500} />
          </Field>
          <Field label="التأمين (ج.م)">
            <input name="deposit" type="number" min="0" defaultValue={8500} />
          </Field>
          <Field label="دورة التحصيل">
            <select name="billingCycle" defaultValue="شهري">
              <option>شهري</option>
              <option>ربع سنوي</option>
              <option>سنوي</option>
            </select>
          </Field>
          <div className="form-actions" style={{ gridColumn: "1 / -1" }}>
            <button className="btn btn-primary" type="submit">
              إنشاء العقد وجدولة الدفعات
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
