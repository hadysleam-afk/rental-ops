import { FormEvent, useState } from "react";
import { api, User } from "../api";
import { Alert, Card, Empty, Field, Modal, useAsync } from "../ui";

interface Tenant {
  id: string;
  name: string;
  phone: string;
  email: string;
  active_contracts: number;
}

export default function Tenants({ user }: { user: User }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const list = useAsync<{ rows: Tenant[]; total: number }>(() => api("/tenants?q=" + encodeURIComponent(query)), [query]);
  const canWrite = user.role === "owner" || user.role === "manager";

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      await api("/tenants", {
        method: "POST",
        body: {
          name: form.get("name"),
          phone: form.get("phone"),
          email: form.get("email"),
          nationalId: form.get("nationalId"),
          notes: form.get("notes"),
        },
      });
      setOpen(false);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <Card
        title={"المستأجرون (" + (list.data?.total ?? 0) + ")"}
        action={
          canWrite && (
            <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
              + مستأجر
            </button>
          )
        }
      >
        <div className="card-body">
          <div className="toolbar">
            <input placeholder="بحث بالاسم أو التليفون" value={query} onChange={(e) => setQuery(e.target.value)} />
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
                  <th>الاسم</th>
                  <th>التليفون</th>
                  <th>البريد</th>
                  <th>عقود سارية</th>
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((tenant) => (
                  <tr key={tenant.id}>
                    <td>{tenant.name}</td>
                    <td className="num">{tenant.phone || "—"}</td>
                    <td>{tenant.email || "—"}</td>
                    <td className="num">{tenant.active_contracts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal title="مستأجر جديد" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={create} className="form-grid">
          <Field label="الاسم">
            <input name="name" required />
          </Field>
          <Field label="التليفون">
            <input name="phone" placeholder="01xxxxxxxxx" />
          </Field>
          <Field label="البريد">
            <input name="email" type="email" />
          </Field>
          <Field label="الرقم القومي">
            <input name="nationalId" inputMode="numeric" />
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
