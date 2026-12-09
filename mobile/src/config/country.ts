export interface CountryOption {
  name: string;
  isoCode: string;
  callingCode: string;
  flag: string;
  language: string;
  currencyCode: string;
  currencySymbol: string;
}

export const DEFAULT_COUNTRY: CountryOption & {
  defaultCenter: { lat: number; lng: number };
  defaultCity: string;
} = {
  name: 'The Gambia',
  isoCode: 'GM',
  callingCode: '+220',
  flag: '🇬🇲',
  language: 'en',
  currencyCode: 'GMD',
  currencySymbol: 'D',
  defaultCity: 'Banjul',
  defaultCenter: { lat: 13.4549, lng: -16.579 }, // Banjul, The Gambia
};

// Extensible list for future international expansion; The Gambia is primary/default
export const SUPPORTED_COUNTRIES: CountryOption[] = [
  DEFAULT_COUNTRY,
  {
    name: 'Senegal',
    isoCode: 'SN',
    callingCode: '+221',
    flag: '🇸🇳',
    language: 'fr',
    currencyCode: 'XOF',
    currencySymbol: 'CFA',
  },
  {
    name: 'United Kingdom',
    isoCode: 'GB',
    callingCode: '+44',
    flag: '🇬🇧',
    language: 'en',
    currencyCode: 'GBP',
    currencySymbol: '£',
  },
  {
    name: 'United States',
    isoCode: 'US',
    callingCode: '+1',
    flag: '🇺🇸',
    language: 'en',
    currencyCode: 'USD',
    currencySymbol: '$',
  },
];

export function formatCurrency(
  amount: number | string | undefined | null,
  symbol: string = DEFAULT_COUNTRY.currencySymbol
): string {
  const num = Number(amount || 0);
  return `${symbol}${num.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export function normalizePhoneInput(callingCode: string, rawInput: string): string {
  const trimmed = rawInput.trim();
  if (trimmed.startsWith('+')) {
    return '+' + trimmed.slice(1).replace(/\D/g, '');
  }
  const digits = trimmed.replace(/\D/g, '').replace(/^0+/, '');
  return `${callingCode}${digits}`;
}

export function isValidPhoneForCountry(callingCode: string, rawInput: string): boolean {
  const full = normalizePhoneInput(callingCode, rawInput);
  if (callingCode === '+220') {
    // Gambian numbers: +220 followed by 7 digits (e.g. +2207012345)
    return /^\+220\d{7}$/.test(full);
  }
  return /^\+\d{8,15}$/.test(full);
}

