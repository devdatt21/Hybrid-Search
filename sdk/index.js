'use strict';

/**
 * Server-side search client. Use with your secret key — never expose this in the browser.
 *
 * @example
 * const { SearchClient } = require('@yourcompany/search-sdk');
 * const client = new SearchClient({ secretKey: process.env.SEARCH_SECRET_KEY, baseUrl: 'https://...' });
 * const { results } = await client.search('red shoes', { filters: { price_max: 3000 } });
 */
class SearchClient {
  constructor({ secretKey, baseUrl }) {
    this._key = secretKey;
    this._base = baseUrl.replace(/\/$/, '');
  }

  async _post(path, body) {
    const res = await fetch(`${this._base}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-Key': this._key,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Request failed: ${res.status}`);
    return data;
  }

  search(query, options = {}) {
    return this._post('/search', { query, ...options });
  }

  addDomain(domain) {
    return this._post('/projects/domains', { action: 'add', domain });
  }

  removeDomain(domain) {
    return this._post('/projects/domains', { action: 'remove', domain });
  }

  rotateKey(keyType = 'secret') {
    return this._post('/projects/rotate-key', { keyType });
  }
}

module.exports = { SearchClient };
