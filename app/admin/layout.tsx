import type { ReactNode } from "react";
import AdminGuard from "@/components/auth/AdminGuard";
import AdminNavBar from "@/components/admin/AdminNavBar";
import AdminErrorBoundary from "@/components/admin/AdminErrorBoundary";
import AdminToastProvider from "@/components/admin/AdminToastProvider";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return (
    <AdminGuard>
      <AdminToastProvider>
        <AdminNavBar>
          <AdminErrorBoundary>{children}</AdminErrorBoundary>
        </AdminNavBar>
      </AdminToastProvider>
    </AdminGuard>
  );
}
