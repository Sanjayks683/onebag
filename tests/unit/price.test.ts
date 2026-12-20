import { describe, expect, it } from 'vitest';
import { formatMoney, inferCurrencyFromOrigin, parsePrice } from '@onebag/core';

describe('price parser and formatter', () => {
  it('parses Indian rupee formats accurately into paise', () => {
    expect(parsePrice('₹1,299')).toEqual({ priceMinor: 129900, currency: 'INR', raw: '₹1,299' });
    expect(parsePrice('Rs. 1,25,000.50')).toEqual({ priceMinor: 12500050, currency: 'INR', raw: 'Rs. 1,25,000.50' });
  });

  it('parses USD, European comma decimals, GBP, and zero-decimal JPY', () => {
    expect(parsePrice('$49.99')).toEqual({ priceMinor: 4999, currency: 'USD', raw: '$49.99' });
    expect(parsePrice('1.299,50 €')).toEqual({ priceMinor: 129950, currency: 'EUR', raw: '1.299,50 €' });
    expect(parsePrice('49,90 €')).toEqual({ priceMinor: 4990, currency: 'EUR', raw: '49,90 €' });
    expect(parsePrice('£79')).toEqual({ priceMinor: 7900, currency: 'GBP', raw: '£79' });
    expect(parsePrice('¥4500')).toEqual({ priceMinor: 4500, currency: 'JPY', raw: '¥4500' });
  });

  it('rejects empty or zero values', () => {
    expect(parsePrice('')).toBeNull();
    expect(parsePrice(0)).toBeNull();
    expect(parsePrice('Free')).toBeNull();
  });

  it('infers currency from regional origins', () => {
    expect(inferCurrencyFromOrigin('https://www.nykaa.com')).toBe('INR');
    expect(inferCurrencyFromOrigin('https://shop.example.co.uk')).toBe('GBP');
    expect(inferCurrencyFromOrigin('https://boutique.example.de')).toBe('EUR');
  });

  it('formats INR and USD cleanly', () => {
    expect(formatMoney(129900, 'INR')).toContain('1,299');
    expect(formatMoney(4999, 'USD')).toBe('$49.99');
  });
});
