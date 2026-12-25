const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });
const dateOnly = new Intl.DateTimeFormat('en-IE', { day: 'numeric', month: 'long', year: 'numeric' });
const dateTime = new Intl.DateTimeFormat('en-IE', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatMoney(cents: number): string {
  return money.format(cents / 100);
}

export function formatDate(iso: string): string {
  return dateOnly.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return dateTime.format(new Date(iso));
}

// Order numbers are shown as TK-000123 on screen and in emails.
export function formatOrderNumber(id: number): string {
  return `TK-${String(id).padStart(6, '0')}`;
}

export function parseOrderNumber(input: string): number | null {
  const match = /^(?:TK-?)?0*(\d{1,9})$/i.exec(input.trim());
  return match ? Number(match[1]) : null;
}

export function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function titleCase(text: string): string {
  return text.replace(/(^|[\s_-])(\p{L})/gu, (_, gap: string, letter: string) => (gap ? ' ' : '') + letter.toUpperCase());
}
