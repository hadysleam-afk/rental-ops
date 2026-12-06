import { ReactNode, useEffect, useState } from "react";

export function Card({ title, children, action }: { title?: string; children: ReactNode; action?: ReactNode }) {
  return (
    <section className="card">
      {(title || action) && (
        <header className="card-head">
          <h2>{title}</h2>
          {action}
        </header>
      )}
      {children}
    </section>
  );
}

export function Badge({ value }: { value: string }) {
  const map: Record<string, string> = {
    "مؤجرة": "badge-green",
    "متاحة": "badge-blue",
    "صيانة": "badge-amber",
    "ساري": "badge-green",
    "منتهي": "badge-gray",
    "ملغي": "badge-gray",
    "مدفوع": "badge-green",
    "مستحق": "badge-blue",
    "متأخر": "badge-red",
    "owner": "badge-purple",
    "manager": "badge-blue",
    "accountant": "badge-amber",
    "viewer": "badge-gray",
  };
  return <span className={`badge ${map[value] ?? "badge-gray"}`}>{value}</span>;
}

export function Money({ value, className = "" }: { value: number; className?: string }) {
  return <span className={`money ${className}`}>{((value ?? 0) / 100).toLocaleString("ar-EG", { maximumFractionDigits: 0 })}</span>;
}

export function Empty({ text = "لا توجد بيانات" }: { text?: string }) {
  return <div className="empty">{text}</div>;
}

export function Modal({
  title,
  open,
  onClose,
  children,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    if (open) window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <header>
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} aria-label="إغلاق">
            ✕
          </button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

export function Alert({ message, tone = "error" }: { message: string; tone?: "error" | "success" }) {
  if (!message) return null;
  return <div className={`alert alert-${tone}`}>{message}</div>;
}

export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const reload = () => {
    setLoading(true);
    loader()
      .then((value) => {
        setData(value);
        setError("");
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setLoading(false));
  };
  useEffect(reload, deps);
  return { data, error, loading, reload, setData };
}
