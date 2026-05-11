'use strict';

/**
 * Browser-side search client. Use with your published key — safe to expose in frontend code.
 * Domain restriction is enforced server-side via the Origin header.
 *
 * @example
 * // Next.js client component
 * import { BrowserSearchClient } from '@yourcompany/search-sdk/browser';
 * const client = new BrowserSearchClient({ publishedKey: 'aise_pub_...', baseUrl: 'https://...' });
 * const { results } = await client.search('red shoes');
 *
 * @example
 * // React Native / plain JS
 * const { BrowserSearchClient } = require('@yourcompany/search-sdk/browser');
 */
class BrowserSearchClient {
  constructor({ publishedKey, baseUrl }) {
    this._key = publishedKey;
    this._base = baseUrl.replace(/\/$/, '');
  }

  async search(query, options = {}) {
    const res = await fetch(`${this._base}/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': this._key,
      },
      body: JSON.stringify({ query, ...options }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Search failed: ${res.status}`);
    return data;
  }
}

module.exports = { BrowserSearchClient };
