import { FormEvent, useState } from "react";
import { api, User } from "../api";
import { Alert } from "../ui";

export default function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [email, setEmail] = useState("owner@demo.local");
  const [password, setPassword] = useState("Demo#2026");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api("/auth/login", { method: "POST", body: { email, password } });
      const me = await api<{ user: User }>("/auth/me");
      onLogin(me.user);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <aside className="login-aside">
        <div>
          <h1>كل عقودك ودفعاتك في مكان واحد</h1>
          <p>لوحة إدارة إيجار متعددة الفروع: وحدات، مستأجرون، عقود، تحصيل شهري، مصروفات وتقارير.</p>
        </div>
        <ul>
          <li>جدولة دفعات تلقائية مع كل عقد</li>
          <li>تأخيرات التحصيل ظاهرة أول ما تفتح</li>
          <li>صلاحيات منفصلة للمالك والمحاسب والمشاهد</li>
          <li>سجل عمليات لكل تعديل</li>
        </ul>
      </aside>
      <div className="login-form">
        <form className="login-card" onSubmit={submit}>
          <div>
            <h2>تسجيل الدخول</h2>
            <p style={{ color: "#64748b", margin: "6px 0 0", fontSize: 13.5 }}>
              استخدم حسابًا تجريبيًا من القائمة تحت.
            </p>
          </div>
          <Alert message={error} />
          <label className="field">
            <span>البريد الإلكتروني</span>
            <input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required autoComplete="username" />
          </label>
          <label className="field">
            <span>كلمة المرور</span>
            <input value={password} onChange={(e) => setPassword(e.target.value)} type="password" required autoComplete="current-password" />
          </label>
          <button className="btn btn-primary" disabled={busy} type="submit">
            {busy ? "جارٍ الدخول…" : "دخول"}
          </button>
          <div className="hint-box">
            حسابات تجريبية (كلمة المرور <b>Demo#2026</b>):
            <br />
            owner@demo.local — كل الصلاحيات
            <br />
            manager@demo.local — تشغيل
            <br />
            accountant@demo.local — تحصيل ومصروفات
            <br />
            viewer@demo.local — قراءة فقط
          </div>
        </form>
      </div>
    </div>
  );
}
