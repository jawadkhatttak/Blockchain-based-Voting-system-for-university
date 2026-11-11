import { Link, NavLink, Outlet } from "react-router";
import { useAuth } from "../auth/AuthContext.tsx";
import { config } from "../config.ts";

export function Layout() {
  const { student, admin, signOutStudent } = useAuth();
  return (
    <div className="app">
      <header className="header">
        <div className="container header-inner">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            </span>
            University E-Voting <span className="brand-sub">· Student Elections</span>
          </Link>
          <nav className="nav" aria-label="Main">
            <NavLink to="/" end>Home</NavLink>
            <NavLink to="/student">My registration</NavLink>
            <NavLink to="/vote">Vote</NavLink>
            <NavLink to="/results">Results</NavLink>
            {admin && <NavLink to="/admin">Admin</NavLink>}
          </nav>
          <div className="header-right">
            {student ? (
              <>
                <span>{student.user.universityId}</span>
                <button className="btn btn-sm btn-ghost" onClick={signOutStudent}>Sign out</button>
              </>
            ) : (
              <Link to="/login" className="btn btn-sm">Student sign in</Link>
            )}
          </div>
        </div>
      </header>
      <main className="container">
        <Outlet />
      </main>
      <footer className="footer">
        <div className="container footer-inner">
          <span>Anonymous voting with Semaphore zero-knowledge proofs · {config.chainName}</span>
          <span className="row">
            <Link to="/results">Public results</Link>
            <Link to={admin ? "/admin" : "/admin/login"}>Administration</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
