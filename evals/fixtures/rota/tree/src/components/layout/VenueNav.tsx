"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const STAFF_LINKS = [
  { href: "", label: "My shifts" },
  { href: "/swaps", label: "Swaps" },
  { href: "/availability", label: "Availability" },
  { href: "/timesheets", label: "Timesheets" },
];

const MANAGER_LINKS = [
  { href: "/rota", label: "Rota" },
  { href: "/staff", label: "Staff" },
  { href: "/pay-rates", label: "Pay rates" },
  { href: "/payroll", label: "Payroll" },
  { href: "/reports/labour-cost", label: "Labour cost" },
];

export function VenueNav({ venueId, manager, owner }: { venueId: string; manager: boolean; owner: boolean }) {
  const pathname = usePathname();
  const base = `/venues/${venueId}`;
  const links = [
    ...STAFF_LINKS,
    ...(manager ? MANAGER_LINKS : []),
    ...(owner ? [{ href: "/settings", label: "Settings" }] : []),
  ];

  return (
    <nav className="flex flex-wrap gap-1 border-b border-slate-200 pb-2">
      {links.map((link) => {
        const href = `${base}${link.href}`;
        const current = link.href === "" ? pathname === base : pathname.startsWith(href);
        return (
          <Link
            key={link.href}
            href={href}
            aria-current={current ? "page" : undefined}
            className={`rounded-md px-3 py-1.5 text-sm ${current ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
