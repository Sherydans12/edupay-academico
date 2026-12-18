import { describe, expect, it } from 'vitest';

import { validateClientEnvironment } from './environment';

describe('validateClientEnvironment', () => {
  it('accepts the versioned API base URL', () => {
    expect(
      validateClientEnvironment({
        NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001/api/v1',
        NEXT_PUBLIC_IDENTITY_BASE_URL: 'http://localhost:3000',
      }),
    ).toEqual({
      NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001/api/v1',
      NEXT_PUBLIC_IDENTITY_BASE_URL: 'http://localhost:3000',
    });
  });

  it('fails when the API base URL is absent', () => {
    expect(() => validateClientEnvironment({})).toThrow(
      /Client environment validation failed/,
    );
  });

  it('rejects an Identity URL with an application path', () => {
    expect(() =>
      validateClientEnvironment({
        NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001/api/v1',
        NEXT_PUBLIC_IDENTITY_BASE_URL: 'https://identity.example.test/api/v1',
      }),
    ).toThrow(/NEXT_PUBLIC_IDENTITY_BASE_URL/);
  });

  it('requires HTTPS for both public browser-facing services in production', () => {
    expect(() =>
      validateClientEnvironment({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: 'http://academico.example.test/api/v1',
        NEXT_PUBLIC_IDENTITY_BASE_URL: 'https://identity.example.test',
      }),
    ).toThrow(/NEXT_PUBLIC_API_BASE_URL/);

    expect(() =>
      validateClientEnvironment({
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: 'https://academico.example.test/api/v1',
        NEXT_PUBLIC_IDENTITY_BASE_URL: 'http://identity.example.test',
      }),
    ).toThrow(/NEXT_PUBLIC_IDENTITY_BASE_URL/);
  });

  describe('NEXT_PUBLIC_EXECUTIVE_PANEL_URL', () => {
    const base = {
      NEXT_PUBLIC_API_BASE_URL: 'http://localhost:3001/api/v1',
      NEXT_PUBLIC_IDENTITY_BASE_URL: 'http://localhost:3000',
    };

    it('is optional and an empty value counts as not configured', () => {
      expect(
        validateClientEnvironment(base).NEXT_PUBLIC_EXECUTIVE_PANEL_URL,
      ).toBeUndefined();
      expect(
        validateClientEnvironment({
          ...base,
          NEXT_PUBLIC_EXECUTIVE_PANEL_URL: '  ',
        }).NEXT_PUBLIC_EXECUTIVE_PANEL_URL,
      ).toBeUndefined();
    });

    it('accepts an http(s) link and rejects other schemes or malformed values', () => {
      expect(
        validateClientEnvironment({
          ...base,
          NEXT_PUBLIC_EXECUTIVE_PANEL_URL: 'http://localhost:3100',
        }).NEXT_PUBLIC_EXECUTIVE_PANEL_URL,
      ).toBe('http://localhost:3100');
      for (const value of [
        'javascript:alert(1)',
        'not a url',
        'ftp://x.test',
      ]) {
        expect(() =>
          validateClientEnvironment({
            ...base,
            NEXT_PUBLIC_EXECUTIVE_PANEL_URL: value,
          }),
        ).toThrow(/NEXT_PUBLIC_EXECUTIVE_PANEL_URL/);
      }
    });

    it('requires HTTPS in production', () => {
      const production = {
        NODE_ENV: 'production',
        NEXT_PUBLIC_API_BASE_URL: 'https://academico.example.test/api/v1',
        NEXT_PUBLIC_IDENTITY_BASE_URL: 'https://identity.example.test',
      };
      expect(() =>
        validateClientEnvironment({
          ...production,
          NEXT_PUBLIC_EXECUTIVE_PANEL_URL: 'http://direccion.example.test',
        }),
      ).toThrow(/NEXT_PUBLIC_EXECUTIVE_PANEL_URL/);
      expect(
        validateClientEnvironment({
          ...production,
          NEXT_PUBLIC_EXECUTIVE_PANEL_URL: 'https://direccion.example.test',
        }).NEXT_PUBLIC_EXECUTIVE_PANEL_URL,
      ).toBe('https://direccion.example.test');
    });
  });
});
