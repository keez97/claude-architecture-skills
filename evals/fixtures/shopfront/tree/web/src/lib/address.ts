import type { Address } from '../types/order';
import { findCountry } from './countries';

export type AddressErrors = Partial<Record<keyof Address | 'email', string>>;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const EIRCODE = /^[AC-FHKNPRTV-Y]\d{2}\s?[0-9AC-FHKNPRTV-Y]{4}$/i;
const UK_POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2}$/i;

export function emptyAddress(country = 'IE'): Address {
  return { name: '', line1: '', line2: null, city: '', region: null, postcode: '', country };
}

export function validatePostcode(country: string, postcode: string): string | undefined {
  const value = postcode.trim();
  if (value.length < 2) {
    return 'Enter a postcode';
  }
  if (country === 'IE' && !EIRCODE.test(value)) {
    return 'Enter an Eircode, such as H91 X2Y3';
  }
  if (country === 'GB' && !UK_POSTCODE.test(value)) {
    return 'Enter a UK postcode, such as BT1 5GS';
  }
  return undefined;
}

export function validateCheckout(email: string, address: Address): AddressErrors {
  const errors: AddressErrors = {};
  if (!EMAIL.test(email.trim())) {
    errors.email = 'Enter an email address for your receipt';
  }
  if (address.name.trim().length < 2) {
    errors.name = 'Enter the name for delivery';
  }
  if (address.line1.trim().length < 2) {
    errors.line1 = 'Enter the first line of the address';
  }
  if (address.city.trim().length < 2) {
    errors.city = 'Enter a town or city';
  }
  const country = findCountry(address.country);
  if (!country) {
    errors.country = 'Choose a country';
  } else if (country.regions.length > 0 && !address.region) {
    errors.region = `Choose a ${country.regionLabel.toLowerCase()}`;
  }
  const postcodeError = validatePostcode(address.country, address.postcode);
  if (postcodeError) {
    errors.postcode = postcodeError;
  }
  return errors;
}

export function hasErrors(errors: AddressErrors): boolean {
  return Object.keys(errors).length > 0;
}
