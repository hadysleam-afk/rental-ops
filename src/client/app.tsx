import { useEffect, useState } from "react";
import { NavLink, Route, Routes, useLocation } from "react-router-dom";
import { api, User } from "./api";
import Login from "./pages/login";
import Dashboard from "./pages/dashboard";
import Units from "./pages/units";
import Tenants from "./pages/tenants";
import Contracts from "./pages/contracts";
import Payments from "./pages/payments";
import Expenses from "./pages/expenses";
import Reports from "./pages/reports";
import Audit from "./pages/audit";
import Users from "./pages/users";

const NAV = [
  { to: "/", label: "نظرة عامة", ico: "◧" },
  { to: "/units", label: "الوحدات", ico: "▤" },
  { to: "/tenants", label: "المستأجرون", ico: "☰" },
  { to: "/contracts", label: "العقود", ico: "✎" },
  { to: "/payments", label: "التحصيل", ico: "◎" },
  { to: "/expenses", label: "المصروفات", ico: "▽" },
  { to: "/reports", label: "التقارير", ico: "◔" },
  { to: "/audit", label: "سجل العمليات", ico: "⟳" },
];

const TITLES: Record<string, string> = {
  "/": "نظرة عامة",
  "/units": "الوحدات",
  "/tenants": "المستأجرون",
  "/contracts": "العقود",
  "/payments": "التحصيل والدفعات",
  "/expenses": "المصروفات",
  "/reports": "التقارير",
  "/audit": "سجل العمليات",
  "/users": "المستخدمون والصلاحيات",
};

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const location = useLocation();

  useEffect(() => {
    api<{ user: User }>("/auth/me")
      .then((data) => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="empty">جارٍ التحميل…</div>;
  if (!user) return <Login onLogin={setUser} />;

  const logout = async () => {
    await api("/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">إ</div>
          <div>
            <div className="brand-name">إدارة الإيجار</div>
            <div className="brand-sub">RENTAL OPS</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.to === "/"} className={({ isActive }) => (isActive ? "active" : "")}>
              <span className="ico">{item.ico}</span>
              {item.label}
            </NavLink>
          ))}
          {user.role === "owner" && (
            <NavLink to="/users" className={({ isActive }) => (isActive ? "active" : "")}>
              <span className="ico">⚙</span>
              المستخدمون
            </NavLink>
          )}
        </nav>
        <div className="sidebar-foot">نسخة تجريبية — بيانات وهمية</div>
      </aside>

      <div className="main">
        <header className="topbar">
          <h1>{TITLES[location.pathname] ?? "إدارة الإيجار"}</h1>
          <div className="who">
            <span>{user.name}</span>
            <span className="badge badge-gray">{user.role}</span>
            <div className="avatar">{user.name.slice(0, 1)}</div>
            <button className="btn btn-sm" onClick={logout}>
              خروج
            </button>
          </div>
        </header>
        <main className="content">
          <Routes>
            <Route path="/" element={<Dashboard user={user} />} />
            <Route path="/units" element={<Units user={user} />} />
            <Route path="/tenants" element={<Tenants user={user} />} />
            <Route path="/contracts" element={<Contracts user={user} />} />
            <Route path="/payments" element={<Payments user={user} />} />
            <Route path="/expenses" element={<Expenses user={user} />} />
            <Route path="/reports" element={<Reports user={user} />} />
            <Route path="/audit" element={<Audit user={user} />} />
            {user.role === "owner" && <Route path="/users" element={<Users user={user} />} />}
          </Routes>
        </main>
        <footer style={{ padding: "10px 28px 22px", fontSize: 12.5, color: "#94a3b8", textAlign: "center" }}>
          تصميم وتطوير: هادي سليم
        </footer>
      </div>
    </div>
  );
}
