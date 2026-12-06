import { FormEvent, useState } from "react";
import { api, shortDate, User } from "../api";
import { Alert, Card, Empty, Field, Modal, Money, useAsync } from "../ui";

interface Expense {
  id: string;
  branch_name: string;
  category: string;
  amount: number;
  spent_on: string;
  note: string;
}

export default function Expenses({ user }: { user: User }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const list = useAsync<{ rows: Expense[]; total: number }>(() => api("/expenses?limit=50"), []);
  const bootstrap = useAsync<{ branches: { id: string; name: string }[] }>(() => api("/bootstrap"), []);
  const canWrite = user.role !== "viewer";

  const create = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError("");
    try {
      await api("/expenses", {
        method: "POST",
        body: {
          branchId: form.get("branchId"),
          category: form.get("category"),
          amount: Number(form.get("amount")),
          spentOn: form.get("spentOn"),
          note: form.get("note"),
        },
      });
      setOpen(false);
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const remove = async (expense: Expense) => {
    if (!confirm("حذف مصروف " + expense.category + "؟")) return;
    try {
      await api("/expenses/" + expense.id, { method: "DELETE" });
      list.reload();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <Card
        title={"المصروفات (" + (list.data?.total ?? 0) + ")"}
        action={
          canWrite && (
            <button className="btn btn-primary btn-sm" onClick={() => setOpen(true)}>
              + مصروف
            </button>
          )
        }
      >
        <div className="card-body">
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
                  <th>التاريخ</th>
                  <th>الفرع</th>
                  <th>البند</th>
                  <th>المبلغ</th>
                  <th>ملاحظة</th>
                  {canWrite && <th />}
                </tr>
              </thead>
              <tbody>
                {list.data!.rows.map((expense) => (
                  <tr key={expense.id}>
                    <td className="num">{shortDate(expense.spent_on)}</td>
                    <td>{expense.branch_name}</td>
                    <td>{expense.category}</td>
                    <td><Money value={expense.amount} /></td>
                    <td>{expense.note || "—"}</td>
                    {canWrite && (
                      <td>
                        <button className="btn btn-sm btn-danger" onClick={() => remove(expense)}>
                          حذف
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

      <Modal title="مصروف جديد" open={open} onClose={() => setOpen(false)}>
        <form onSubmit={create} className="form-grid">
          <Field label="الفرع">
            <select name="branchId" required>
              {(bootstrap.data?.branches ?? []).map((branch) => (
                <option key={branch.id} value={branch.id}>
                  {branch.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="البند">
            <select name="category" defaultValue="صيانة">
              <option>صيانة</option>
              <option>نظافة</option>
              <option>كهرباء</option>
              <option>مياه</option>
              <option>أمن</option>
              <option>تسويق</option>
              <option>مستلزمات</option>
            </select>
          </Field>
          <Field label="المبلغ (ج.م)">
            <input name="amount" type="number" min="1" step="1" required />
          </Field>
          <Field label="التاريخ">
            <input name="spentOn" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
          </Field>
          <div style={{ gridColumn: "1 / -1" }}>
            <Field label="ملاحظة">
              <input name="note" placeholder="اختياري" />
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
