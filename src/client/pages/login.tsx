import { FormEvent, useState } from "react";
import { api, User } from "../api";
import { Alert } from "../ui";

export default function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
              ادخل ببيانات الحساب اللي اتبعتلك.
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
            بيانات الدخول بتتشارك عند الطلب — الحساب المتاح للعرض للقراءة فقط.
          </div>
        </form>
        <div style={{ fontSize: 12.5, color: "#94a3b8", textAlign: "center", marginTop: 8 }}>
          تصميم وتطوير: هادي سليم
        </div>
      </div>
    </div>
  );
}
