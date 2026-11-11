import { BrowserRouter, Link, Route, Routes } from "react-router";
import { AdminLayout } from "./admin/AdminLayout.tsx";
import { AdminLogin } from "./admin/AdminLogin.tsx";
import { Batches } from "./admin/Batches.tsx";
import { ElectionSettings } from "./admin/ElectionSettings.tsx";
import { Overview } from "./admin/Overview.tsx";
import { Registrations } from "./admin/Registrations.tsx";
import { Students } from "./admin/Students.tsx";
import { Transactions } from "./admin/Transactions.tsx";
import { AuthProvider } from "./auth/AuthContext.tsx";
import { Layout } from "./components/Layout.tsx";
import { RequireAdmin, RequireStudent } from "./components/RequireAuth.tsx";
import { Empty } from "./components/ui.tsx";
import { Home } from "./pages/Home.tsx";
import { Register } from "./pages/Register.tsx";
import { Results } from "./pages/Results.tsx";
import { StudentDashboard } from "./pages/StudentDashboard.tsx";
import { StudentLogin } from "./pages/StudentLogin.tsx";
import { Vote } from "./pages/Vote.tsx";

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Home />} />
            <Route path="login" element={<StudentLogin />} />
            <Route path="student" element={<RequireStudent><StudentDashboard /></RequireStudent>} />
            <Route path="student/register" element={<RequireStudent><Register /></RequireStudent>} />
            <Route path="vote" element={<Vote />} />
            <Route path="results" element={<Results />} />
            <Route path="admin/login" element={<AdminLogin />} />
            <Route path="admin" element={<RequireAdmin><AdminLayout /></RequireAdmin>}>
              <Route index element={<Overview />} />
              <Route path="registrations" element={<Registrations />} />
              <Route path="batches" element={<Batches />} />
              <Route path="transactions" element={<Transactions />} />
              <Route path="students" element={<Students />} />
              <Route path="settings" element={<ElectionSettings />} />
            </Route>
            <Route path="*" element={<Empty>Page not found. <Link to="/">Go home</Link></Empty>} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
