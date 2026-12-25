import { NavLink } from 'react-router-dom';
import { paths } from '../lib/paths';
import type { Category } from '../types/product';

interface Props {
  categories: Category[];
  current?: string;
}

export function CategoryNav({ categories, current }: Props) {
  return (
    <nav className="category-nav" aria-label="Categories">
      <NavLink to={paths.products()} className={current ? undefined : 'is-current'} end>
        Everything
      </NavLink>
      {categories.map((category) => (
        <NavLink
          key={category.id}
          to={paths.products(category.slug)}
          className={current === category.slug ? 'is-current' : undefined}
        >
          {category.name} <span className="category-count">{category.productCount}</span>
        </NavLink>
      ))}
    </nav>
  );
}
