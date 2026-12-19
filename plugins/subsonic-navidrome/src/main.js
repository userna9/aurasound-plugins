'use strict';

/**
 * AuraSound 独立开源音源插件：Navidrome / Subsonic / Airsonic / Gonic (ABI 1.0)
 * 登录凭据格式（使用插件独立 AES-256-GCM 凭据库保存）：
 *   https://your-music-server.com|username|password
 *   或 https://your-music-server.com|username|token|salt
 */
const CRED_KEY = 'subsonic_auth_v1';
const CLIENT_NAME = 'AuraSound';
const API_VERSION = '1.16.1';

async function md5Hex(input) {
  return String(await qplayer.call('crypto.digest', {
    algorithm: 'MD5',
    data: String(input || ''),
    dataEncoding: 'utf8',
    outputEncoding: 'hex'
  })).toLowerCase();
}

async function loadAuth() {
  const raw = await qplayer.call('credentials.get', { key: CRED_KEY });
  if (!raw) return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (parsed && parsed.serverUrl && parsed.username && parsed.token && parsed.salt) {
      return parsed;
    }
  } catch (_e) {}
  return null;
}

async function buildApiUrl(auth, endpoint, extraParams) {
  const base = auth.serverUrl.replace(/\/+$/, '');
  const parts = [
    'u=' + encodeURIComponent(auth.username),
    't=' + encodeURIComponent(auth.token),
    's=' + encodeURIComponent(auth.salt),
    'v=' + encodeURIComponent(API_VERSION),
    'c=' + encodeURIComponent(CLIENT_NAME),
    'f=json'
  ];
  const keys = Object.keys(extraParams || {});
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (extraParams[k] !== undefined && extraParams[k] !== null && String(extraParams[k]).length > 0) {
      parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(extraParams[k])));
    }
  }
  return base + '/rest/' + endpoint + '.view?' + parts.join('&');
}

async function subsonicGet(auth, endpoint, extraParams) {
  const url = await buildApiUrl(auth, endpoint, extraParams);
  const resp = await qplayer.call('http.request', {
    url: url,
    method: 'GET',
    timeoutMs: 15000
  });
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error('服务器响应异常: HTTP ' + resp.status);
  }
  const data = JSON.parse(resp.body || '{}');
  const root = data['subsonic-response'];
  if (!root || root.status !== 'ok') {
    const msg = root && root.error && root.error.message ? root.error.message : 'Subsonic API 返回失败';
    throw new Error(msg);
  }
  return root;
}

async function coverUrlFor(auth, coverArtId) {
  if (!coverArtId) return '';
  return buildApiUrl(auth, 'getCoverArt', { id: String(coverArtId), size: '512' });
}

async function mapSong(auth, s) {
  const cover = await coverUrlFor(auth, s.coverArt || s.albumId || '');
  return {
    id: String(s.id),
    title: String(s.title || 'Untitled'),
    artists: [{ id: String(s.artistId || ''), name: String(s.artist || 'Unknown') }],
    album: { id: String(s.albumId || ''), name: String(s.album || '') },
    durationMs: s.duration ? Number(s.duration) * 1000 : 0,
    artworkUrl: cover,
    artworkThumbUrl: cover,
    rawPayload: JSON.stringify({
      suffix: s.suffix || '',
      bitRate: s.bitRate || 0,
      contentType: s.contentType || ''
    })
  };
}

async function requireAuth() {
  const auth = await loadAuth();
  if (!auth) {
    throw new Error('请先在「外部音源插件 → 登录」配置 Navidrome/Subsonic 服务器与账号');
  }
  return auth;
}

qplayer.register({
  handlers: {
    account: async function () {
      const auth = await loadAuth();
      if (!auth) {
        return { loggedIn: false };
      }
      try {
        await subsonicGet(auth, 'ping', {});
        return {
          loggedIn: true,
          id: auth.username,
          displayName: auth.username + ' @ ' + auth.serverUrl.replace(/^https?:\/\//i, ''),
          avatarUrl: '',
          membershipTier: 1,
          level: 1,
          signature: '自托管无损私人曲库'
        };
      } catch (_e) {
        return { loggedIn: false };
      }
    },

    login: async function (args) {
      const op = args && args.operation ? args.operation : 'methods';
      if (op === 'methods') {
        return [
          {
            id: 'subsonic_cred',
            type: 'credential',
            label: '服务器账号',
            instructions: '格式：服务器地址|用户名|密码（例如 https://music.example.com|alice|123456）',
            credentialLabel: 'https://server|username|password'
          }
        ];
      }
      if (op === 'logout') {
        await qplayer.call('credentials.delete', { key: CRED_KEY });
        return { id: '', methodId: 'subsonic_cred', status: 'success', message: '已退出并清除服务器凭据' };
      }
      if (op === 'submit') {
        const parts = String(args.credential || '').trim().split('|');
        if (parts.length < 3) {
          return {
            id: '',
            methodId: 'subsonic_cred',
            status: 'failed',
            message: '格式错误，请使用：https://服务器地址|用户名|密码'
          };
        }
        const serverUrl = parts[0].trim().replace(/\/+$/, '');
        if (!/^https:\/\//i.test(serverUrl)) {
          return {
            id: '',
            methodId: 'subsonic_cred',
            status: 'failed',
            message: '为保障传输安全，请使用 HTTPS 服务器地址'
          };
        }
        const username = parts[1].trim();
        let salt = '';
        let token = '';
        if (parts.length >= 4 && parts[3].trim().length > 0) {
          token = parts[2].trim();
          salt = parts[3].trim();
        } else {
          salt = String(await qplayer.call('crypto.random', { length: 8, outputEncoding: 'hex' }));
          token = await md5Hex(parts[2] + salt);
        }
        const auth = { serverUrl: serverUrl, username: username, token: token, salt: salt };
        await subsonicGet(auth, 'ping', {});
        await qplayer.call('credentials.put', { key: CRED_KEY, value: JSON.stringify(auth) });
        return {
          id: '',
          methodId: 'subsonic_cred',
          status: 'success',
          message: '服务器连接成功',
          account: {
            loggedIn: true,
            id: username,
            displayName: username + ' @ ' + serverUrl.replace(/^https?:\/\//i, ''),
            membershipTier: 1,
            level: 1
          }
        };
      }
      return { id: '', methodId: 'subsonic_cred', status: 'failed', message: '暂不支持此登录操作' };
    },

    searchSongs: async function (args) {
      const auth = await requireAuth();
      const query = String(args && args.query ? args.query : '').trim();
      const limit = Math.max(1, Math.min(100, Number(args && args.limit ? args.limit : 20)));
      const offset = args && args.cursor ? Math.max(0, parseInt(args.cursor, 10) || 0) : 0;
      const root = await subsonicGet(auth, 'search3', {
        query: query || '""',
        songCount: limit,
        songOffset: offset,
        albumCount: 0,
        artistCount: 0
      });
      const list = root.searchResult3 && Array.isArray(root.searchResult3.song) ? root.searchResult3.song : [];
      const items = [];
      for (let i = 0; i < list.length; i++) {
        items.push(await mapSong(auth, list[i]));
      }
      return {
        items: items,
        nextCursor: list.length === limit ? String(offset + limit) : ''
      };
    },

    resolveStream: async function (args) {
      const auth = await requireAuth();
      const songId = String(args && args.id ? args.id : '');
      const url = await buildApiUrl(auth, 'stream', { id: songId });
      return {
        url: url,
        headers: {},
        mimeType: 'audio/mpeg',
        expiresAtMs: Date.now() + 3600000,
        trial: false,
        cacheable: true,
        renditionId: songId
      };
    },

    lyrics: async function (args) {
      const auth = await requireAuth();
      try {
        const root = await subsonicGet(auth, 'getLyrics', {
          artist: args && args.artist ? args.artist : '',
          title: args && args.title ? args.title : ''
        });
        const text = root.lyrics && root.lyrics.value ? String(root.lyrics.value) : '';
        if (!text) return { assets: [] };
        return { assets: [{ format: 'lrc', role: 'original', text: text }] };
      } catch (_e) {
        return { assets: [] };
      }
    },

    userPlaylists: async function () {
      const auth = await requireAuth();
      const root = await subsonicGet(auth, 'getPlaylists', {});
      const list = root.playlists && Array.isArray(root.playlists.playlist) ? root.playlists.playlist : [];
      const out = [];
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const cover = await coverUrlFor(auth, p.coverArt || '');
        out.push({
          id: String(p.id),
          name: String(p.name || '未命名歌单'),
          description: String(p.comment || ''),
          artworkUrl: cover,
          artworkThumbUrl: cover,
          trackCount: Number(p.songCount || 0)
        });
      }
      return out;
    },

    playlistDetails: async function (args) {
      const auth = await requireAuth();
      const root = await subsonicGet(auth, 'getPlaylist', { id: String(args && args.id ? args.id : '') });
      const p = root.playlist || {};
      const entries = Array.isArray(p.entry) ? p.entry : [];
      const songs = [];
      for (let i = 0; i < entries.length; i++) {
        songs.push(await mapSong(auth, entries[i]));
      }
      const cover = await coverUrlFor(auth, p.coverArt || '');
      return {
        id: String(p.id || ''),
        name: String(p.name || '歌单'),
        description: String(p.comment || ''),
        artworkUrl: cover,
        trackCount: songs.length,
        songs: songs
      };
    },

    recent: async function (args) {
      const auth = await requireAuth();
      const limit = Math.max(1, Math.min(50, Number(args && args.limit ? args.limit : 20)));
      const root = await subsonicGet(auth, 'getRandomSongs', { size: limit });
      const list = root.randomSongs && Array.isArray(root.randomSongs.song) ? root.randomSongs.song : [];
      const out = [];
      for (let i = 0; i < list.length; i++) {
        out.push(await mapSong(auth, list[i]));
      }
      return out;
    }
  }
});
