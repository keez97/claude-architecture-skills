import { describe, expect, it } from 'vitest';
import { emptyAddress, hasErrors, validateCheckout, validatePostcode } from './address';

const galway = {
  ...emptyAddress(),
  name: 'Aoife Byrne',
  line1: '14 Quay Street',
  city: 'Galway',
  region: 'Galway',
  postcode: 'H91 X2Y3',
};

describe('validatePostcode', () => {
  it('accepts an Eircode with or without the space', () => {
    expect(validatePostcode('IE', 'H91 X2Y3')).toBeUndefined();
    expect(validatePostcode('IE', 'd02af30')).toBeUndefined();
  });

  it('asks for an Eircode when an Irish postcode does not look like one', () => {
    expect(validatePostcode('IE', '12345')).toMatch(/Eircode/);
  });

  it('checks UK postcodes', () => {
    expect(validatePostcode('GB', 'BT1 5GS')).toBeUndefined();
    expect(validatePostcode('GB', 'H91 X2Y3')).toMatch(/UK postcode/);
  });

  it('only checks length elsewhere', () => {
    expect(validatePostcode('FR', '75004')).toBeUndefined();
  });
});

describe('validateCheckout', () => {
  it('passes a complete Irish address', () => {
    expect(hasErrors(validateCheckout('aoife@example.com', galway))).toBe(false);
  });

  it('asks for a county where the country has them', () => {
    const errors = validateCheckout('aoife@example.com', { ...galway, region: null });
    expect(errors.region).toBe('Choose a county');
  });

  it('reports a missing email and name together', () => {
    const errors = validateCheckout('', { ...galway, name: '' });
    expect(Object.keys(errors).sort()).toEqual(['email', 'name']);
  });
});
