import { useMemo } from 'react';
import type { AddressErrors } from '../lib/address';
import { countryOptions, findCountry } from '../lib/countries';
import type { Address } from '../types/order';

interface Props {
  value: Address;
  errors: AddressErrors;
  onChange: (address: Address) => void;
}

export function AddressForm({ value, errors, onChange }: Props) {
  const countries = useMemo(countryOptions, []);
  const country = findCountry(value.country);

  function set<K extends keyof Address>(key: K, next: Address[K]) {
    onChange({ ...value, [key]: next });
  }

  function field(key: 'name' | 'line1' | 'city' | 'postcode', label: string, autoComplete: string) {
    return (
      <label className="field">
        <span>{label}</span>
        <input
          value={value[key]}
          autoComplete={autoComplete}
          aria-invalid={Boolean(errors[key])}
          onChange={(event) => set(key, event.target.value)}
        />
        {errors[key] && <small className="field-error">{errors[key]}</small>}
      </label>
    );
  }

  return (
    <fieldset className="address-form">
      <legend>Delivery address</legend>
      {field('name', 'Full name', 'name')}
      {field('line1', 'Address line 1', 'address-line1')}
      <label className="field">
        <span>Address line 2 (optional)</span>
        <input
          value={value.line2 ?? ''}
          autoComplete="address-line2"
          onChange={(event) => set('line2', event.target.value || null)}
        />
      </label>
      {field('city', 'Town or city', 'address-level2')}
      <label className="field">
        <span>Country</span>
        <select
          value={value.country}
          autoComplete="country"
          onChange={(event) => onChange({ ...value, country: event.target.value, region: null })}
        >
          {countries.map((option) => (
            <option key={option.code} value={option.code}>
              {option.name}
            </option>
          ))}
        </select>
        {errors.country && <small className="field-error">{errors.country}</small>}
      </label>
      {country && country.regions.length > 0 ? (
        <label className="field">
          <span>{country.regionLabel}</span>
          <select value={value.region ?? ''} onChange={(event) => set('region', event.target.value || null)}>
            <option value="">Choose…</option>
            {country.regions.map((region) => (
              <option key={region.code} value={region.name}>
                {region.name}
              </option>
            ))}
          </select>
          {errors.region && <small className="field-error">{errors.region}</small>}
        </label>
      ) : (
        <label className="field">
          <span>Region (optional)</span>
          <input value={value.region ?? ''} onChange={(event) => set('region', event.target.value || null)} />
        </label>
      )}
      {field('postcode', value.country === 'IE' ? 'Eircode' : 'Postcode', 'postal-code')}
    </fieldset>
  );
}
