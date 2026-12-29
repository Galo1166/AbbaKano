export type AdminRole = "super_admin" | "support_admin";

export function getAdminRole(value: unknown): AdminRole | null {
  return value === "super_admin" || value === "support_admin" ? value : null;
}

export function canAccess(role: AdminRole, permission: "deposits" | "transactions" | "vtu_services" | "support"): boolean {
  return role === "super_admin" ||
    (permission === "deposits" || permission === "transactions" || permission === "vtu_services" || permission === "support");
}
