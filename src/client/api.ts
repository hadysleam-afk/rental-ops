export type Role = "owner" | "manager" | "accountant" | "viewer";

export interface User {
  id: string;
  orgId: string;
  name: string;
  email: string;
  role: Role;
}

export async function api<T = any>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    headers: { "content-type": "application/json", "x-requested-with": "fetch" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((data as any).error ?? "حصل خطأ في الاتصال بالسيرفر");
  return data as T;
}

export const egp = (piastres: number | null | undefined): string =>
  `${((piastres ?? 0) / 100).toLocaleString("ar-EG", { maximumFractionDigits: 0 })} ج.م`;

export const egpPrecise = (piastres: number | null | undefined): string =>
  `${((piastres ?? 0) / 100).toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

export const shortDate = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
};
