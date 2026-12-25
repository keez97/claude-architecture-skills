import { Link, NavLink } from 'react-router-dom';
import { useCartTotals } from '../hooks/useCartTotals';
import { paths } from '../lib/paths';
import { SearchBox } from './SearchBox';

export function Header() {
  const { count } = useCartTotals();

  return (
    <header className="site-header">
      <Link to={paths.home} className="site-logo">
        Thistle &amp; Kiln
      </Link>
      <nav className="site-nav" aria-label="Main">
        <NavLink to={paths.products()}>Shop</NavLink>
        <NavLink to={paths.products('kitchen')}>Kitchen</NavLink>
        <NavLink to={paths.products('tableware')}>Tableware</NavLink>
        <NavLink to={paths.products('textiles')}>Textiles</NavLink>
      </nav>
      <SearchBox />
      <Link to={paths.cart} className="site-basket" aria-label={`Basket, ${count} items`}>
        Basket <span className="site-basket-count">{count}</span>
      </Link>
    </header>
  );
}
