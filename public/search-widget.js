(function () {
  'use strict';

  globalThis.AISearch = {
    _config: {},

    /**
     * @param {{ publishedKey: string, searchUrl: string, onResult: function, onError?: function }} config
     */
    init: function (config) {
      this._config = config;
    },

    /**
     * @param {string} query
     * @param {{ filters?: object, limit?: number, offset?: number }} options
     */
    search: async function (query, options) {
      const config = this._config;
      const body = Object.assign({ query: query }, options || {});

      try {
        const res = await fetch(config.searchUrl + '/search', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': config.publishedKey,
          },
          body: JSON.stringify(body),
        });

        if (!res.ok) {
          throw new Error('Search request failed: ' + res.status);
        }

        const data = await res.json();

        if (typeof config.onResult === 'function') {
          config.onResult(data.results, data);
        }

        return data;
      } catch (err) {
        if (typeof config.onError === 'function') {
          config.onError(err);
        }
        throw err;
      }
    },
  };
})();
