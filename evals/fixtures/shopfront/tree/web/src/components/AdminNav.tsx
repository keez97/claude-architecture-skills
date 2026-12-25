import { NavLink } from 'react-router-dom';
import { clearAdminToken } from '../lib/adminToken';
import { paths } from '../lib/paths';

export function AdminNav() {
  function signOut() {
    clearAdminToken();
    window.location.assign(paths.home);
  }

  return (
    <nav className="admin-nav" aria-label="Admin">
      <NavLink to={paths.adminOrders}>Orders</NavLink>
      <NavLink to={paths.adminStock}>Stock</NavLink>
      <NavLink to={paths.adminProducts}>Products</NavLink>
      <button type="button" className="link-button" onClick={signOut}>
        Sign out
      </button>
    </nav>
  );
}
