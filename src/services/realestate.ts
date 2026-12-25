/*
 * Copyright (c) 2026 CodeCraft Studios LLC. All rights reserved.
 * Written by Juan Molina.
 *
 * The dash.realEstate module: a brokerage's published buildings, homes, areas, land and agents, one search for
 * cards and map pins, and the forms a visitor sends about a home.
 */

/**
 * Real estate (papi /api/storefront/realestate/..., 2026-12-25). The site's public key is enough.
 *
 *   const { results, pins, bounds } = await dash.realEstate.search({ area: ["edgewater"], beds_min: 2, bbox });
 *   const building = await dash.realEstate.buildings.get("five-park-miami-beach");
 *   const home = await dash.realEstate.buildings.home("five-park-miami-beach", "1802");
 *   await dash.realEstate.sendInquiry({ name, email, message, listing: home.slug, turnstile_token });
 *
 * **`null` means "not confirmed".** The brokerage has not checked that value: show "Ask For Pricing" or leave the
 * line out, never a guess. `checked` says when each shown fact was last checked, and where it came from.
 *
 * Money is whole cents. `kind: "rendering"` on a picture must be labelled "Artist's rendering", and a home's
 * `listing_firm` must be printed when it has one.
 *
 * Send the three forms from the visitor's browser, so the lead keeps the visitor's own address. The Turnstile
 * token goes to DashForDevs as it is: it is checked there once, against the widget whose secret the organization
 * saved as TURNSTILE_SECRET_KEY (the client's `turnstileSecret` option is not used here). `consent` is true only
 * when the visitor ticked the box, with `consent_text` the exact words beside it.
 */

import type { DashClient } from "../client.js";
import { seg } from "../core/url-guard.js";

const BASE = "/api/storefront/realestate";
/** The lead is saved, and the team told, before the answer comes back: longer than the SDK's usual 15 s. */
const SEND_TIMEOUT_MS = 30_000;

export type BuildingStatus = "pre_construction" | "under_construction" | "move_in_ready" | "sold_out";
export type BuildingOffers = "sale" | "rent" | "both";
export type ListingOffer = "sale" | "rent";
/** A withdrawn home is a 404, so it is not here. */
export type ListingStatus =
  | "coming_soon" | "available" | "on_hold" | "reserved" | "under_contract" | "sold" | "rented";
export type PropertyType = "condo" | "townhouse" | "house" | "multifamily" | "commercial" | "other";
export type LandStatus = "available" | "on_hold" | "under_contract" | "sold";
export type FactSource =
  | "team" | "developer_site" | "developer_document" | "county_records" | "city_records" | "mls" | "press" | "other";

export interface RealEstatePage<T> {
  results: T[];
  page: number;
  page_size: number;
  total: number;
  pages: number;
}

/** When each fact shown was last checked: `checked.price_from.on` is "2026-12-20". */
export type RealEstateChecked = Record<string, { on: string; source_kind: FactSource; source_url: string }>;

export interface RealEstatePicture {
  url: string;
  alt: string | null;
  caption: string | null;
  kind: "photo" | "rendering" | "plan" | "document" | null;
  width: number | null;
  height: number | null;
}

export interface RealEstateArea {
  name: string;
  slug: string;
  /** Link to the area only when it has a page. */
  has_page: boolean;
}

export interface RealEstateAddress {
  line: string;
  city: string;
  state: string;
  postal_code: string;
}

export interface RealEstatePoint {
  lat: number;
  lng: number;
}

export interface RealEstateTour {
  title: string;
  url: string;
}

export interface RealEstateFile {
  url: string;
  name: string;
  kind: "document" | "plan";
}

/** The person to talk to on a building, home or parcel. */
export interface RealEstateContact {
  slug: string;
  name: string;
  title: string;
  photo: RealEstatePicture | null;
  phone: string | null;
  email: string | null;
}

export interface RentalRules {
  rentals_allowed: boolean | null;
  min_lease_days: number | null;
  leases_per_year: number | null;
  rental_note: string | null;
}

interface Seo {
  seo_title: string;
  seo_description: string;
}

export interface BuildingCard {
  id: string;
  slug: string;
  name: string;
  neighborhood: RealEstateArea | null;
  address: RealEstateAddress | null;
  location: RealEstatePoint | null;
  status: BuildingStatus | null;
  offers: BuildingOffers | null;
  brand: string | null;
  developer: string | null;
  stories: number | null;
  residences: number | null;
  year_built: number | null;
  delivery_label: string | null;
  delivery_year: number | null;
  beds_min: number | null;
  beds_max: number | null;
  sqft_min: number | null;
  sqft_max: number | null;
  price_from_cents: number | null;
  /** Published homes that are open now. */
  homes_open: number;
  photo: RealEstatePicture | null;
  summary: string;
  featured: boolean;
  checked: RealEstateChecked;
}

export interface BuildingCollection extends RentalRules {
  name: string;
  slug: string;
  description: string;
  price_from_cents: number | null;
  pets_allowed: boolean | null;
  pets_note: string | null;
  checked: RealEstateChecked;
}

export interface BuildingFloorPlan {
  id: string;
  name: string;
  /** The slug of its collection. */
  collection: string | null;
  /** 0 is a studio. */
  beds: number | null;
  den: boolean | null;
  full_baths: number | null;
  half_baths: number | null;
  interior_sqft: number | null;
  terrace_sqft: number | null;
  total_sqft: number | null;
  price_from_cents: number | null;
  drawing: RealEstatePicture | null;
  pdf_url: string | null;
  tour_url: string;
  homes_open: number;
  checked: RealEstateChecked;
}

export interface Building extends BuildingCard, RentalRules, Seo {
  architect: string | null;
  interior_designer: string | null;
  /** A month. */
  monthly_fee_cents: number | null;
  monthly_fee_note: string | null;
  /** A year. */
  tax_estimate_cents: number | null;
  tax_estimate_note: string | null;
  pets_allowed: boolean | null;
  pets_note: string | null;
  parking: string | null;
  amenities: string[];
  /** 2000 basis points is 20%. */
  deposit_schedule: { label: string; percent_bps: number; due: string }[];
  deposit_note: string | null;
  milestones: { label: string; date: string | null; date_label: string; done: boolean }[];
  /** Sanitized HTML. */
  body_html: string;
  disclaimer: string;
  photos: RealEstatePicture[];
  tours: RealEstateTour[];
  files: RealEstateFile[];
  collections: BuildingCollection[];
  floor_plans: BuildingFloorPlan[];
  /** Open homes, by floor then unit, 500 at most. */
  listings: ListingCard[];
  agent: RealEstateContact | null;
  updated_at: string;
}

export interface ListingCard {
  id: string;
  slug: string;
  /** "Residence 1802, Five Park". "" for a stand-alone home whose address is not confirmed. */
  title: string;
  unit: string;
  unit_slug: string;
  building: { name: string; slug: string } | null;
  neighborhood: RealEstateArea | null;
  address: RealEstateAddress | null;
  location: RealEstatePoint | null;
  property_type: PropertyType;
  offer: ListingOffer;
  unit_source: "developer" | "resale";
  status: ListingStatus | null;
  /** null for a sold or rented home too. */
  price_cents: number | null;
  /** 0 is a studio. */
  beds: number | null;
  den: boolean | null;
  full_baths: number | null;
  half_baths: number | null;
  interior_sqft: number | null;
  terrace_sqft: number | null;
  floor: number | null;
  view: string | null;
  floor_plan: string;
  /** Another firm's listing: its name must be printed. */
  listing_firm: string;
  mls_number: string;
  photo: RealEstatePicture | null;
  summary: string;
  featured: boolean;
  checked: RealEstateChecked;
}

/** One home. Its rental rules are its collection's, else its building's. */
export interface Listing extends ListingCard, RentalRules, Seo {
  finish: string | null;
  monthly_fee_cents: number | null;
  monthly_fee_note: string | null;
  tax_estimate_cents: number | null;
  tax_estimate_note: string | null;
  lease_min_days: number | null;
  lease_deposit_cents: number | null;
  available_on: string | null;
  furnished: boolean | null;
  lease_note: string | null;
  /** Its floor plan's drawing. */
  drawing: RealEstatePicture | null;
  body_html: string;
  photos: RealEstatePicture[];
  tours: RealEstateTour[];
  agent: RealEstateContact | null;
  listed_on: string | null;
  disclaimer: string;
  updated_at: string;
}

export interface NeighborhoodCard extends Seo {
  id: string;
  slug: string;
  name: string;
  city: string;
  state: string;
  location: RealEstatePoint | null;
  /** GeoJSON, longitude first. */
  outline: { type: "Polygon"; coordinates: number[][][] } | { type: "MultiPolygon"; coordinates: number[][][][] } | null;
  summary: string;
  photo: RealEstatePicture | null;
  buildings_count: number;
}

export interface Neighborhood extends NeighborhoodCard {
  body_html: string;
  photos: RealEstatePicture[];
  buildings: BuildingCard[];
}

export interface LandCard {
  id: string;
  slug: string;
  name: string;
  neighborhood: RealEstateArea | null;
  address: RealEstateAddress | null;
  location: RealEstatePoint | null;
  folio: string | null;
  lot_sqft: number | null;
  frontage_ft: number | null;
  zoning: string | null;
  price_cents: number | null;
  status: LandStatus | null;
  photo: RealEstatePicture | null;
  summary: string;
  checked: RealEstateChecked;
}

export interface LandParcel extends LandCard, Seo {
  body_html: string;
  photos: RealEstatePicture[];
  files: RealEstateFile[];
  agent: RealEstateContact | null;
  updated_at: string;
}

export interface RealEstateAgentCard {
  id: string;
  slug: string;
  name: string;
  title: string;
  license_type: "sales_associate" | "broker_associate" | "broker" | null;
  license_number: string | null;
  phone: string | null;
  email: string | null;
  languages: string[];
  photo: RealEstatePicture | null;
  checked: RealEstateChecked;
}

export interface RealEstateAgent extends RealEstateAgentCard, Seo {
  bio_html: string;
}

export interface Brokerage {
  /** The name on the licence: it prints beside every phone, email and address. */
  licensed_name: string | null;
  license_number: string | null;
  broker_of_record: string | null;
  phone: string | null;
  email: string | null;
  address: RealEstateAddress | null;
  logo: RealEstatePicture | null;
  disclaimer: string;
  /** The words to show beside the consent boxes, when the brokerage wrote its own. */
  alert_consent_text: string;
  inquiry_consent_text: string;
  checked: RealEstateChecked;
}

export interface RealEstatePaging {
  page?: number;
  /** 24 unless asked, 100 at most. */
  page_size?: number;
}

type OneOrMore<T> = T | readonly T[];

export interface BuildingsListOptions extends RealEstatePaging {
  /** Neighborhood slugs. */
  area?: OneOrMore<string>;
  status?: OneOrMore<BuildingStatus>;
  /** Buildings that offer this, or both. */
  offer?: ListingOffer;
  featured?: boolean;
  sort?: "recommended" | "name" | "newest";
}

export interface ListingsListOptions extends RealEstatePaging {
  area?: OneOrMore<string>;
  /** A building's slug. */
  building?: string;
  offer?: ListingOffer;
  /** Every open status unless asked. */
  listing_status?: OneOrMore<ListingStatus>;
  property_type?: OneOrMore<PropertyType>;
  featured?: boolean;
  sort?: "recommended" | "newest";
}

export interface RealEstateBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** What a search asks for. Only confirmed facts are searched: a home without a confirmed price is not found by one. */
export interface RealEstateFilters {
  area?: OneOrMore<string>;
  /** Text in the building's name, address, unit, neighborhood or developer. */
  q?: string;
  offer?: ListingOffer;
  price_min_cents?: number;
  price_max_cents?: number;
  /** 0 is a studio. */
  beds_min?: number;
  beds_max?: number;
  /** Halves allowed: 2.5. */
  baths_min?: number;
  sqft_min?: number;
  sqft_max?: number;
  building_status?: OneOrMore<BuildingStatus>;
  listing_status?: OneOrMore<ListingStatus>;
  property_type?: OneOrMore<PropertyType>;
  /** Years. */
  delivery_from?: number;
  delivery_to?: number;
  rentals?: "allowed";
  /** The shortest stay wanted, in days. */
  lease_days?: number;
  /** The map's box: an object, or "west,south,east,north". */
  bbox?: RealEstateBounds | string;
}

export interface RealEstateSearchOptions extends RealEstateFilters, RealEstatePaging {
  /** "buildings" (one result per building, plus stand-alone homes) unless asked. */
  view?: "buildings" | "listings";
  sort?: "recommended" | "price_asc" | "price_desc" | "newest" | "delivery";
}

export type RealEstateResult =
  | ({ type: "building"; matching_homes: number; matching_price_from_cents: number | null } & BuildingCard)
  | ({ type: "listing" } & ListingCard);

export interface RealEstatePin {
  /** The id of its card. */
  id: string;
  type: "building" | "listing";
  slug: string;
  name: string;
  lat: number;
  lng: number;
  price_cents: number | null;
  homes: number;
}

export interface RealEstateSearch extends RealEstatePage<RealEstateResult> {
  view: "buildings" | "listings";
  /** Every match on the map, not only this page (1000 at most). */
  pins: RealEstatePin[];
  pins_truncated: boolean;
  /** Matches with no confirmed place: in `results`, on no pin. */
  without_location: number;
  bounds: RealEstateBounds | null;
  /** The filters as understood, ready for a link or for `createAlert({ filters })`. */
  filters: Record<string, string>;
}

export interface RealEstateVisitor {
  name: string;
  email: string;
  phone?: string;
  /** Cloudflare Turnstile's token, when the site shows the widget. Good once. */
  turnstile_token?: string;
  /** The page they were on. */
  source_url?: string;
}

/** The words beside the box, exactly as shown. Leave both out when no box was shown. */
export type RealEstateConsent = { consent: true; consent_text: string } | { consent?: false; consent_text?: string };

export interface RealEstateDetails {
  budget_min_cents?: number;
  budget_max_cents?: number;
  beds?: number;
  timeline?: string;
  financing?: string;
  interest?: string;
  working_with_agent?: boolean;
  property_address?: string;
  property_type?: string;
  lot_sqft?: number;
  country?: string;
  language?: string;
}

interface AboutHome {
  /** Name ONE of these, by slug or id. */
  listing?: string;
  building?: string;
  land?: string;
  /** A floor plan's id. */
  floor_plan?: string;
  details?: RealEstateDetails;
  session_id?: string;
}

export type InquiryInput = RealEstateVisitor & RealEstateConsent & AboutHome & (
  | { kind?: "question" | "sell" | "land"; message: string }
  | { kind: "floor_plans"; message?: string }
);

export type TourInput = RealEstateVisitor & RealEstateConsent & AboutHome & {
  message?: string;
  /** In person unless asked. */
  mode?: "in_person" | "video";
  /** Up to 5 times to come, ISO with an offset: "2026-12-28T15:00:00-05:00". */
  preferred_times?: string[];
};

export type AlertInput = RealEstateVisitor & { consent: true; consent_text: string; message?: string } & (
  | { filters: RealEstateFilters | Record<string, string>; title?: string; listing?: never; building?: never }
  | { listing: string; building?: never; filters?: never }
  | { building: string; listing?: never; filters?: never }
);

export interface RealEstateSent {
  success: true;
  message: string;
  inquiry_id: string;
}

/** Options as papi takes them: lists joined with commas, a map box as "w,s,e,n", empty and false ones left out. */
function asText(options: object): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(options)) {
    if (value === undefined || value === null || value === "" || value === false) continue;
    if (Array.isArray(value)) {
      if (value.length) out[name] = value.join(",");
    } else if (typeof value === "object") {
      const box = value as RealEstateBounds;
      out[name] = [box.west, box.south, box.east, box.north].join(",");
    } else {
      out[name] = String(value);
    }
  }
  return out;
}

export class RealEstateModule {
  client: DashClient;

  constructor(client: DashClient) {
    this.client = client;
  }

  readonly buildings = {
    list: (options: BuildingsListOptions = {}): Promise<RealEstatePage<BuildingCard>> => this._read("/buildings", options),
    get: (slug: string): Promise<Building> => this._read(`/buildings/${seg(slug)}`),
    /** One home by its unit. `offer` picks when it is both for sale and for rent. */
    home: (slug: string, unitSlug: string, options: { offer?: ListingOffer } = {}): Promise<Listing> =>
      this._read(`/buildings/${seg(slug)}/listings/${seg(unitSlug)}`, options),
  };

  readonly listings = {
    list: (options: ListingsListOptions = {}): Promise<RealEstatePage<ListingCard>> => this._read("/listings", options),
    get: (slug: string): Promise<Listing> => this._read(`/listings/${seg(slug)}`),
  };

  readonly neighborhoods = {
    list: (options: RealEstatePaging = {}): Promise<RealEstatePage<NeighborhoodCard>> => this._read("/neighborhoods", options),
    get: (slug: string): Promise<Neighborhood> => this._read(`/neighborhoods/${seg(slug)}`),
  };

  readonly land = {
    list: (options: RealEstatePaging & { area?: OneOrMore<string> } = {}): Promise<RealEstatePage<LandCard>> =>
      this._read("/land", options),
    get: (slug: string): Promise<LandParcel> => this._read(`/land/${seg(slug)}`),
  };

  /** Agents whose registered name is confirmed. */
  readonly agents = {
    list: (options: RealEstatePaging = {}): Promise<RealEstatePage<RealEstateAgentCard>> => this._read("/agents", options),
    get: (slug: string): Promise<RealEstateAgent> => this._read(`/agents/${seg(slug)}`),
  };

  brokerage(): Promise<Brokerage> {
    return this._read("/brokerage");
  }

  /** Cards and map pins for the same filters, in one answer. */
  search(options: RealEstateSearchOptions = {}): Promise<RealEstateSearch> {
    return this._read("/search", options);
  }

  /** A question, a floor plan request, a home to sell or a land inquiry. It becomes a lead that names the home. */
  sendInquiry(input: InquiryInput): Promise<RealEstateSent> {
    return this._send("/inquiries", input);
  }

  requestTour(input: TourInput): Promise<RealEstateSent> {
    return this._send("/tours", input);
  }

  /** Follow one home, or save a search. Always with the visitor's consent. */
  createAlert(input: AlertInput): Promise<RealEstateSent> {
    return this._send("/alerts", input.filters ? { ...input, filters: asText(input.filters) } : input);
  }

  /** The link in an alert email. Answers the same for any token. */
  stopAlerts(token: string): Promise<{ success: true }> {
    return this._send("/alerts/unsubscribe", { token });
  }

  private _read<T>(path: string, options: object = {}): Promise<T> {
    const query = new URLSearchParams(asText(options)).toString();
    return this.client._fetch(`${this.client.baseURL}${BASE}${path}${query ? `?${query}` : ""}`);
  }

  private _send<T>(path: string, body: object): Promise<T> {
    return this.client._fetch(`${this.client.baseURL}${BASE}${path}`, {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: SEND_TIMEOUT_MS,
    });
  }
}
