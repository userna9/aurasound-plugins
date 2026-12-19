'use strict';

/**
 * AuraSound / QPlayer ABI 1.0 独立插件开发模板
 * 可用宿主能力：
 *   qplayer.call('http.request', { url, method, headers, body, params, timeoutMs })
 *   qplayer.call('storage.get' | 'storage.put' | 'storage.delete', { key, value })
 *   qplayer.call('credentials.get' | 'credentials.put' | 'credentials.delete', { key, value })
 *   qplayer.call('crypto.digest' | 'crypto.hmac' | 'crypto.aes' | 'crypto.random' | 'crypto.modPow' | 'crypto.x25519', {...})
 */
qplayer.register({
  handlers: {
    searchSongs: async function (args) {
      const _query = String(args && args.query ? args.query : '');
      return { items: [], nextCursor: '' };
    },
    resolveStream: async function (_args) {
      throw new Error('请在 src/main.js 中实现 resolveStream');
    },
    lyrics: async function (_args) {
      return { assets: [] };
    }
  }
});
