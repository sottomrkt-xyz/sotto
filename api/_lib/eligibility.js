// Server-side, fail-closed availability gate for every market-data and
// chain-read API. Country comes only from x-vercel-ip-country, which the
// Vercel edge sets from the request IP. Client-supplied country in a body,
// query or other header (including cf-ipcountry, which this deployment does
// not sit behind) is never read. Unknown or missing country is refused.
// A local check may inject a country through SOTTO_TEST_COUNTRY, but only
// off Vercel and outside production, and never over a real edge header.
//
// The attestation header only proves the current terms version was
// confirmed in the browser. It is not identity verification, KYC, or proof
// of eligibility, and it never overrides the country gate.
const L = require('../../lib.js');

// RHJ restricted jurisdictions, checked 2026-12-15: the U.S., Canada, the
// United Kingdom and Switzerland, plus Prohibited Investors in Cuba,
// Belarus, Iran, North Korea, Russia, Syria, Ukraine, South Sudan, Sudan,
// Myanmar and Venezuela. The issuer list can change; re-check before and
// after any public launch.
const BLOCKED = new Set(['US', 'CA', 'GB', 'CH', 'CU', 'BY', 'IR', 'KP', 'RU', 'SY', 'UA', 'SS', 'SD', 'MM', 'VE']);
const NOT_A_COUNTRY = new Set(['XX', 'EU', 'AP']);

class GateError extends Error {
  constructor(code, message) { super(message); this.status = 403; this.code = code; }
}

function cleanCountry(v) {
  if (typeof v !== 'string') return null;
  const c = v.trim().toUpperCase();
  return /^[A-Z]{2}$/.test(c) && !NOT_A_COUNTRY.has(c) ? c : null;
}

function localCheckEnv(env) {
  return !env.VERCEL && !env.VERCEL_ENV && env.NODE_ENV !== 'production';
}

function countryOf(req, env = process.env) {
  const headers = (req && req.headers) || {};
  if ('x-vercel-ip-country' in headers) return cleanCountry(headers['x-vercel-ip-country']);
  if (localCheckEnv(env) && env.SOTTO_TEST_COUNTRY) return cleanCountry(env.SOTTO_TEST_COUNTRY);
  return null;
}

function evaluate(req, env = process.env) {
  const country = countryOf(req, env);
  if (!country) return { eligible: false, code: 'geo_unknown', country: null, termsVersion: L.TERMS_VERSION };
  if (BLOCKED.has(country)) return { eligible: false, code: 'geo_restricted', country, termsVersion: L.TERMS_VERSION };
  return { eligible: true, code: 'ok', country, termsVersion: L.TERMS_VERSION };
}

// Gate for /api/prices and /api/rpc alike: reference quotes can be an offer,
// and chain reads are the quoting path, so neither is served ungated.
function requireAccess(req, env = process.env) {
  const g = evaluate(req, env);
  if (g.code === 'geo_unknown')
    throw new GateError(g.code, 'your location could not be verified, so markets are not available');
  if (!g.eligible)
    throw new GateError(g.code, 'these markets are not available in your location');
  const headers = (req && req.headers) || {};
  if (headers['x-sotto-attestation'] !== L.TERMS_VERSION)
    throw new GateError('attestation_required', 'confirm the current eligibility statement and terms first');
  return g;
}

module.exports = { BLOCKED, GateError, countryOf, evaluate, requireAccess };
