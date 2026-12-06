import { FormEvent, useState } from "react";
import { api, User } from "../api";
import { Alert, Badge, Card, Empty, Field, Modal, useAsync } from "../ui";

interface Row {
  id: string;
  name: string;
  email: string;
  role: string;
  is_active: number;
  created_at: string;
}

export default function Users({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const list = useAsync<{ rows: Row[] }>(() => api("/users"), []);

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      await api("/users", {
        method: "POST",
        body: {
          name: form.get("name"),
          email: form.get("email"),
          password: form.get("password"),
          role: form.get("role"),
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
        title="المستخدمون والصلاحيات"
        action={
          <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
            + مستخدم
          </button>
        }
      >
        <div className="card-body">
          <Alert message={error} />
          <p style={{ color: "#64748b", fontSize: 13, margin: 0 }}>
            المالك: كل الصلاحيات · مدير تشغيل: وحدات وعقود · محاسب: تحصيل ومصروفات · مشاهد: قراءة فقط.
          </p>
        </div>
        <div className="table-wrap">
          {list.loading ? (
            <Empty text="جارٍ التحميل…" />
          ) : (
            <table>
              <thead>
                <tr>
                  <th>الاسم</th>
                  <th>البريد</th>
                  <th>الدور</th>
                  <th>الحالة</th>
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.name}</td>
                    <td>{row.email}</td>
                    <td><Badge value={row.role} /></td>
                    <td>{row.is_active ? "نشط" : "موقوف"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal title="مستخدم جديد" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={create} className="form-grid">
          <Field label="الاسم">
            <input name="name" required />
          </Field>
          <Field label="البريد">
            <input name="email" type="email" required />
          </Field>
          <Field label="كلمة مرور مبدئية (٨ حروف على الأقل)">
            <input name="password" type="text" minLength={8} required />
          </Field>
          <Field label="الدور">
            <select name="role" defaultValue="viewer">
              <option value="manager">مدير تشغيل</option>
              <option value="accountant">محاسب</option>
              <option value="viewer">مشاهد</option>
            </select>
          </Field>
          <div className="form-actions" style={{ gridColumn: "1 / -1" }}>
            <button className="btn btn-primary" type="submit">
              إضافة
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
