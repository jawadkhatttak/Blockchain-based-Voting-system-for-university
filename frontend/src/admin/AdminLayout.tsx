import { NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { AdminProvider } from "./AdminContext.tsx";

export function AdminLayout() {
  const { admin, signOutAdmin } = useAuth();
  return (
    <AdminProvider>
      <div className="row-between" style={{ marginBottom: 8 }}>
        <span className="subtle">Administration · signed in as {admin?.user.username}</span>
        <button className="btn btn-sm btn-ghost" onClick={signOutAdmin}>Sign out</button>
      </div>
      <nav className="subnav" aria-label="Administration">
        <NavLink to="/admin" end>Overview</NavLink>
        <NavLink to="/admin/registrations">Registrations</NavLink>
        <NavLink to="/admin/batches">Voter list</NavLink>
        <NavLink to="/admin/transactions">Transactions</NavLink>
        <NavLink to="/admin/students">Students</NavLink>
        <NavLink to="/admin/settings">Election details</NavLink>
      </nav>
      <Outlet />
    </AdminProvider>
  );
}
