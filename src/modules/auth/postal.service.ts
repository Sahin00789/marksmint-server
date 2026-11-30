import { internal, isAppError, validationError } from '../../shared/errors.js';

interface IndiaPostOffice {
  Name?: string | null;
  Block?: string | null;
  District?: string | null;
  State?: string | null;
}

interface IndiaPostPayload {
  Message?: string;
  Status?: string;
  PostOffice?: IndiaPostOffice[] | null;
}

interface FallbackOffice {
  officeName?: string | null;
  districtName?: string | null;
  stateName?: string | null;
}

interface FallbackPayload {
  state?: string;
  district?: string;
  offices?: FallbackOffice[];
}

export interface PostalOffice {
  Name: string;
  Block: string | null;
  District: string;
  State: string;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const postalCache = new Map<string, { expiresAt: number; offices: PostalOffice[] }>();

function cleanPostalValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value.trim();
  return cleaned && cleaned.toLowerCase() !== 'na' ? cleaned : null;
}

function toTitleCase(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function cacheOffices(pincode: string, offices: PostalOffice[]) {
  if (postalCache.size >= CACHE_MAX_ENTRIES) {
    const oldest = postalCache.keys().next().value;
    if (oldest) postalCache.delete(oldest);
  }
  postalCache.set(pincode, { expiresAt: Date.now() + CACHE_TTL_MS, offices });
}

async function fetchFromPrimary(
  pincode: string,
): Promise<{ success: boolean; offices?: PostalOffice[]; notFound?: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);

  try {
    const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'MarksMint/1.0 (+https://marksmint.app; postal-service)',
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      return { success: false };
    }

    const data = (await response.json()) as IndiaPostPayload[];
    const payload = Array.isArray(data) ? data[0] : undefined;

    if (!payload) return { success: false };

    if (payload.Status !== 'Success') {
      if (
        payload.Message &&
        (payload.Message.toLowerCase().includes('no records') ||
          payload.Message.toLowerCase().includes('not found'))
      ) {
        return { success: false, notFound: true };
      }
      return { success: false };
    }

    if (!Array.isArray(payload.PostOffice) || payload.PostOffice.length === 0) {
      return { success: false, notFound: true };
    }

    const byName = new Map<string, PostalOffice>();
    for (const office of payload.PostOffice) {
      const name = cleanPostalValue(office.Name);
      const district = cleanPostalValue(office.District);
      const state = cleanPostalValue(office.State);
      if (!name || !district || !state || byName.has(name)) continue;

      byName.set(name, {
        Name: name,
        Block: cleanPostalValue(office.Block),
        District: district,
        State: state,
      });
    }

    const offices = Array.from(byName.values()).sort((left, right) =>
      left.Name.localeCompare(right.Name),
    );

    return offices.length > 0
      ? { success: true, offices }
      : { success: false, notFound: true };
  } catch {
    return { success: false };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchFromFallback(
  pincode: string,
): Promise<{ success: boolean; offices?: PostalOffice[]; notFound?: boolean }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6_000);

  try {
    const response = await fetch(
      `https://aniket-thapa.github.io/india-pincode-api/pincodes/${pincode}.json`,
      {
        signal: controller.signal,
        headers: {
          'User-Agent': 'MarksMint/1.0 (+https://marksmint.app; postal-fallback)',
          Accept: 'application/json',
        },
      },
    );

    if (response.status === 404) {
      return { success: false, notFound: true };
    }
    if (!response.ok) {
      return { success: false };
    }

    const data = (await response.json()) as FallbackPayload;
    if (!data || !Array.isArray(data.offices) || data.offices.length === 0) {
      return { success: false, notFound: true };
    }

    const defaultDistrict = toTitleCase(cleanPostalValue(data.district) || '');
    const defaultState = toTitleCase(cleanPostalValue(data.state) || '');

    const byName = new Map<string, PostalOffice>();
    for (const office of data.offices) {
      const rawName = cleanPostalValue(office.officeName);
      if (!rawName) continue;
      const name = rawName.replace(/\s+(BO|SO|HO|GPO)$/i, '').trim();
      const district = office.districtName
        ? toTitleCase(cleanPostalValue(office.districtName) || '')
        : defaultDistrict;
      const state = office.stateName
        ? toTitleCase(cleanPostalValue(office.stateName) || '')
        : defaultState;

      if (!name || !district || !state || byName.has(name)) continue;

      byName.set(name, {
        Name: name,
        Block: district,
        District: district,
        State: state,
      });
    }

    const offices = Array.from(byName.values()).sort((left, right) =>
      left.Name.localeCompare(right.Name),
    );

    return offices.length > 0
      ? { success: true, offices }
      : { success: false, notFound: true };
  } catch {
    return { success: false };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Server-side proxy for Indian PIN lookup with multi-provider fallback and in-memory caching.
 *
 * Keeps requests on the API server to avoid browser CORS/network failures and
 * guarantees high reliability even if the primary public India Post service is down.
 */
export async function lookupPostalOffices(
  pincode: string,
): Promise<{ pincode: string; offices: PostalOffice[] }> {
  const cached = postalCache.get(pincode);
  if (cached && cached.expiresAt > Date.now()) {
    return { pincode, offices: cached.offices };
  }

  // 1. Try primary (api.postalpincode.in)
  const primaryResult = await fetchFromPrimary(pincode);
  if (primaryResult.success && primaryResult.offices) {
    cacheOffices(pincode, primaryResult.offices);
    return { pincode, offices: primaryResult.offices };
  }

  // 2. Try fallback (aniket-thapa.github.io static database)
  const fallbackResult = await fetchFromFallback(pincode);
  if (fallbackResult.success && fallbackResult.offices) {
    cacheOffices(pincode, fallbackResult.offices);
    return { pincode, offices: fallbackResult.offices };
  }

  if (primaryResult.notFound || fallbackResult.notFound) {
    throw validationError('No locations were found for this PIN code.');
  }

  throw internal('The postal lookup service is unavailable. Please try again.');
}
