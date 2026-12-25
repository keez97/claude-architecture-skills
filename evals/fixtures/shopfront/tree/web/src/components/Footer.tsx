import { Link } from 'react-router-dom';
import { paths } from '../lib/paths';

export function Footer() {
  return (
    <footer className="site-footer">
      <div>
        <strong>Thistle &amp; Kiln</strong>
        <p>12 Quay Lane, Galway. Open Tuesday to Saturday, 10 to 6.</p>
      </div>
      <nav aria-label="Help">
        <Link to={paths.trackOrder}>Track an order</Link>
        <a href="mailto:hello@thistleandkiln.example">hello@thistleandkiln.example</a>
      </nav>
      <p className="site-footer-small">Free standard delivery in Ireland on orders over €75. Prices include VAT.</p>
    </footer>
  );
}
