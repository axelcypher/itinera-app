import { haversineMeters, type AutocompleteSuggestion, type LatLng, type PlaceDetails } from '@itinera/shared';
import {
  ProviderError,
  type AutocompleteRequest,
  type PlacesProvider,
  type RouteResult,
  type TextSearchRequest,
} from './provider';

// Offline fixtures for tests and for working on the UI without a Google key (PLACES_PROVIDER=mock).

type Fixture = Pick<PlaceDetails, 'placeId' | 'name' | 'address' | 'lat' | 'lng' | 'category'> &
  Partial<PlaceDetails> & { placeId: string; region?: boolean; tags?: string[] };

const FIXTURES: Fixture[] = [
  {
    placeId: 'mock_lisbon_city',
    name: 'Lissabon',
    address: 'Lissabon, Portugal',
    lat: 38.7223,
    lng: -9.1393,
    category: 'Stadt',
    region: true,
  },
  {
    placeId: 'mock_porto_city',
    name: 'Porto',
    address: 'Porto, Portugal',
    lat: 41.1579,
    lng: -8.6291,
    category: 'Stadt',
    region: true,
  },
  {
    placeId: 'mock_rome_city',
    name: 'Rom',
    address: 'Rom, Italien',
    lat: 41.9028,
    lng: 12.4964,
    category: 'Stadt',
    region: true,
  },
  {
    placeId: 'mock_belem_tower',
    name: 'Torre de Belém',
    address: 'Av. Brasília, 1400-038 Lissabon',
    lat: 38.6916,
    lng: -9.216,
    category: 'Historische Sehenswürdigkeit',
    rating: 4.6,
    ratingCount: 98000,
    tags: ['attractions'],
  },
  {
    placeId: 'mock_jeronimos',
    name: 'Mosteiro dos Jerónimos',
    address: 'Praça do Império 1400-206 Lissabon',
    lat: 38.6979,
    lng: -9.2068,
    category: 'Kloster',
    rating: 4.7,
    ratingCount: 76000,
    tags: ['attractions', 'museums'],
  },
  {
    placeId: 'mock_castelo',
    name: 'Castelo de São Jorge',
    address: 'R. de Santa Cruz do Castelo, 1100-129 Lissabon',
    lat: 38.7139,
    lng: -9.1335,
    category: 'Burg',
    rating: 4.5,
    ratingCount: 87000,
    tags: ['attractions'],
  },
  {
    placeId: 'mock_alfama',
    name: 'Alfama',
    address: 'Alfama, Lissabon',
    lat: 38.7118,
    lng: -9.1301,
    category: 'Stadtviertel',
    rating: 4.7,
    ratingCount: 12000,
    tags: ['attractions'],
  },
  {
    placeId: 'mock_lx_factory',
    name: 'LX Factory',
    address: 'R. Rodrigues de Faria 103, 1300-501 Lissabon',
    lat: 38.7036,
    lng: -9.1787,
    category: 'Kulturzentrum',
    rating: 4.5,
    ratingCount: 45000,
    tags: ['attractions', 'shopping'],
  },
  {
    placeId: 'mock_pasteis_belem',
    name: 'Pastéis de Belém',
    address: 'R. de Belém 84 92, 1300-085 Lissabon',
    lat: 38.6975,
    lng: -9.2032,
    category: 'Konditorei',
    rating: 4.6,
    ratingCount: 62000,
    priceLevel: 1,
    tags: ['cafes', 'restaurants'],
  },
  {
    placeId: 'mock_time_out_market',
    name: 'Time Out Market Lisboa',
    address: 'Av. 24 de Julho 49, 1200-479 Lissabon',
    lat: 38.7069,
    lng: -9.1459,
    category: 'Food Court',
    rating: 4.5,
    ratingCount: 70000,
    priceLevel: 2,
    tags: ['restaurants'],
  },
  {
    placeId: 'mock_park_bar',
    name: 'Park Bar',
    address: 'Calçada do Combro 58, 1200-123 Lissabon',
    lat: 38.7114,
    lng: -9.1478,
    category: 'Bar',
    rating: 4.3,
    ratingCount: 9000,
    priceLevel: 2,
    tags: ['bars'],
  },
  {
    placeId: 'mock_gulbenkian',
    name: 'Museu Calouste Gulbenkian',
    address: 'Av. de Berna 45A, 1067-001 Lissabon',
    lat: 38.7372,
    lng: -9.1543,
    category: 'Kunstmuseum',
    rating: 4.7,
    ratingCount: 21000,
    tags: ['museums', 'attractions'],
  },
  {
    placeId: 'mock_monsanto',
    name: 'Parque Florestal de Monsanto',
    address: '1500-462 Lissabon',
    lat: 38.7298,
    lng: -9.1913,
    category: 'Park',
    rating: 4.5,
    ratingCount: 18000,
    tags: ['nature'],
  },
  {
    placeId: 'mock_hotel_baixa',
    name: 'Hotel Baixa Lisboa',
    address: 'R. Augusta 120, 1100-053 Lissabon',
    lat: 38.7105,
    lng: -9.1376,
    category: 'Hotel',
    rating: 4.4,
    ratingCount: 2100,
    tags: ['lodging'],
  },
  {
    placeId: 'mock_ribeira',
    name: 'Cais da Ribeira',
    address: 'Cais da Ribeira, 4050-510 Porto',
    lat: 41.1407,
    lng: -8.6132,
    category: 'Uferpromenade',
    rating: 4.7,
    ratingCount: 54000,
    tags: ['attractions'],
  },
  {
    placeId: 'mock_colosseum',
    name: 'Kolosseum',
    address: 'Piazza del Colosseo, 1, 00184 Rom',
    lat: 41.8902,
    lng: 12.4922,
    category: 'Historische Sehenswürdigkeit',
    rating: 4.7,
    ratingCount: 400000,
    tags: ['attractions'],
  },
];

const CATEGORY_WORDS: Record<string, string[]> = {
  attractions: ['sehenswürdigkeit', 'attraction'],
  restaurants: ['restaurant'],
  cafes: ['café', 'cafe', 'kaffee'],
  bars: ['bar'],
  museums: ['museum'],
  nature: ['park', 'natur'],
};

function toDetails(f: Fixture): PlaceDetails {
  return {
    placeId: f.placeId,
    name: f.name,
    address: f.address,
    lat: f.lat,
    lng: f.lng,
    rating: f.rating ?? null,
    ratingCount: f.ratingCount ?? null,
    photoName: null,
    category: f.category,
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${f.lat},${f.lng}`,
    website: null,
    phone: null,
    openingHours: ['Montag: 09:00–18:00', 'Dienstag: 09:00–18:00', 'Mittwoch: 09:00–18:00'],
    summary: `${f.name} – Beispielort aus den Offline-Testdaten.`,
    photos: [],
    priceLevel: f.priceLevel ?? null,
    types: f.tags ?? [],
  };
}

const normalize = (s: string) =>
  s
    .toLocaleLowerCase('de')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

export class MockPlacesProvider implements PlacesProvider {
  readonly name = 'mock' as const;

  async autocomplete(req: AutocompleteRequest): Promise<AutocompleteSuggestion[]> {
    const q = normalize(req.input);
    return FIXTURES.filter((f) => (req.scope === 'regions' ? f.region : true))
      .filter((f) => normalize(`${f.name} ${f.address}`).includes(q))
      .slice(0, 5)
      .map((f) => ({ placeId: f.placeId, primaryText: f.name, secondaryText: f.address ?? '', types: f.tags ?? [] }));
  }

  async details(placeId: string): Promise<PlaceDetails | null> {
    const fixture = FIXTURES.find((f) => f.placeId === placeId);
    return fixture ? toDetails(fixture) : null;
  }

  async textSearch(req: TextSearchRequest): Promise<PlaceDetails[]> {
    const q = normalize(req.query);
    const category = Object.entries(CATEGORY_WORDS).find(([, words]) => words.some((w) => q.includes(normalize(w))))?.[0];
    const near = (f: Fixture, bias?: LatLng) => !bias || haversineMeters(bias, f) < 50_000;
    return FIXTURES.filter((f) => !f.region && near(f, req.bias))
      .filter((f) => (category ? f.tags?.includes(category) : normalize(f.name).includes(q)))
      .slice(0, req.limit ?? 12)
      .map(toDetails);
  }

  async photoUrl(): Promise<string | null> {
    return null;
  }

  // No real routing offline: the route service falls back to a straight-line estimate.
  async route(): Promise<RouteResult | null> {
    return null;
  }
}

/** Used when no key is configured: lookups fail with a clear message instead of silently returning nothing. */
export class DisabledPlacesProvider implements PlacesProvider {
  readonly name = 'disabled' as const;
  private async fail(): Promise<never> {
    throw new ProviderError('Google Maps ist nicht konfiguriert (GOOGLE_MAPS_API_KEY fehlt)', 503);
  }
  autocomplete(): Promise<AutocompleteSuggestion[]> {
    return this.fail();
  }
  details(): Promise<PlaceDetails | null> {
    return this.fail();
  }
  textSearch(): Promise<PlaceDetails[]> {
    return this.fail();
  }
  async photoUrl(): Promise<string | null> {
    return null;
  }
  async route(): Promise<RouteResult | null> {
    return null;
  }
}
