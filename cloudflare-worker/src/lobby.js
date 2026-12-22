// Danh sách phòng đang mở (chạy trong instance Durable Object "__LOBBY__")
import { MAX_PARTICIPANTS, jsonResponse } from './utils.js';

const LOBBY_TTL_MS = 6 * 60 * 60 * 1000;

export async function handleLobby(hub, request, path) {
  const storage = hub.state.storage;
  const load = async () => (await storage.get('lobbyRooms')) || {};

  if (path === '/lobby-list' && request.method === 'GET') {
    const map = await load();
    const now = Date.now();
    const active = [];
    let changed = false;
    for (const [k, v] of Object.entries(map)) {
      const limitMs = (Number(v?.durationLimitMinutes) || 15) * 60 * 1000;
      const ended = !v || (v.createdAt || 0) < now - LOBBY_TTL_MS || (v.createdAt || 0) + limitMs < now;
      if (ended) {
        delete map[k];
        changed = true;
      } else {
        active.push(v);
      }
    }
    if (changed) await storage.put('lobbyRooms', map);
    active.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return jsonResponse({ rooms: active });
  }

  if (path === '/lobby-add' && request.method === 'POST') {
    const item = await request.json();
    const map = await load();
    map[item.code] = {
      code: item.code,
      hostName: item.hostName || 'Chủ phòng',
      language: item.language || 'Tiếng Việt',
      hasPassword: Boolean(item.hasPassword),
      plan: item.plan || 'free',
      durationLimitMinutes: item.durationLimitMinutes || 15,
      participants: 0,
      maxParticipants: item.maxParticipants || MAX_PARTICIPANTS,
      createdAt: item.createdAt || Date.now(),
    };
    await storage.put('lobbyRooms', map);
    return jsonResponse({ ok: true });
  }

  const body = await request.json().catch(() => ({}));
  const map = await load();
  const entry = body.code ? map[body.code] : null;

  if (path === '/lobby-upgrade' && request.method === 'POST') {
    if (entry) {
      entry.plan = body.plan || entry.plan;
      entry.durationLimitMinutes = body.durationLimitMinutes || entry.durationLimitMinutes;
      if (body.maxParticipants) entry.maxParticipants = Number(body.maxParticipants) || entry.maxParticipants;
      await storage.put('lobbyRooms', map);
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/lobby-count' && request.method === 'POST') {
    if (entry) {
      entry.participants = Math.max(0, Number(body.participants) || 0);
      await storage.put('lobbyRooms', map);
    }
    return jsonResponse({ ok: true });
  }

  if (path === '/lobby-remove' && request.method === 'POST') {
    if (entry) {
      delete map[body.code];
      await storage.put('lobbyRooms', map);
    }
    return jsonResponse({ ok: true });
  }

  return jsonResponse({ error: 'Not found' }, 404);
}
