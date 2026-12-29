/**
 * Web search contracts exposed to AI Core tools and generators. The concrete
 * implementation lives in the provider layer and only reads Worker secrets.
 */
export interface WebSearchRequest {
  query: string;
  count?: number;
  needContent?: boolean;
  signal?: AbortSignal;
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
  summary?: string;
  content?: string;
  siteName?: string;
  date?: string;
  authority?: number;
  rerankScore?: number;
}

export interface WebSearchResponse {
  query: string;
  providerId: string;
  providerName: string;
  results: WebSearchResult[];
}

export interface WebSearchAvailability {
  available: boolean;
  providerId?: string;
  providerName?: string;
  /** Safe explanation without secrets, shown when search is unavailable. */
  reason?: string;
}

export interface WebSearchPort {
  getAvailability(): WebSearchAvailability;
  search(input: WebSearchRequest): Promise<WebSearchResponse>;
}
