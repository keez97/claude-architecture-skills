import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { paths } from '../lib/paths';

export function SearchBox() {
  const [text, setText] = useState('');
  const navigate = useNavigate();

  function submit(event: FormEvent) {
    event.preventDefault();
    const query = text.trim();
    if (query.length >= 2) {
      navigate(paths.search(query));
      setText('');
    }
  }

  return (
    <form className="search-box" role="search" onSubmit={submit}>
      <label className="visually-hidden" htmlFor="site-search">
        Search products
      </label>
      <input
        id="site-search"
        type="search"
        placeholder="Search"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </form>
  );
}
