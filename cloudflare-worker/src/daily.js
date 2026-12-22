// Tạo phòng & token gọi video qua Daily SDK
import { normalizeCode } from './utils.js';

export async function createDailySession(roomCode, env, maxParticipants = 2, durationMinutes = 120) {
  if (!env.DAILY_API_KEY) {
    return { enabled: false, roomUrl: '', token: '', message: 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.' };
  }
  const dailyRoomName = `jpvn-${normalizeCode(roomCode).toLowerCase()}`;
  const safeMax = Math.max(2, Math.min(20, Number(maxParticipants) || 2));
  const ttlSec = Math.max(7200, (Number(durationMinutes) || 120) * 60 + 1800);
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${env.DAILY_API_KEY}` };

  let roomUrl = '';
  const createRes = await fetch('https://api.daily.co/v1/rooms', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ name: dailyRoomName, privacy: 'private', properties: { exp, max_participants: safeMax, enable_chat: false } }),
  });

  if (createRes.ok) {
    roomUrl = (await createRes.json())?.url || '';
  } else {
    const getRes = await fetch(`https://api.daily.co/v1/rooms/${dailyRoomName}`, {
      headers,
      signal: AbortSignal.timeout(12000),
    });
    if (getRes.ok) {
      roomUrl = (await getRes.json())?.url || '';
    } else {
      const errText = await createRes.text();
      return { enabled: false, roomUrl: '', token: '', message: `Lỗi Daily API (${createRes.status}): ${errText.slice(0, 120)}` };
    }
  }

  const tokenRes = await fetch('https://api.daily.co/v1/meeting-tokens', {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(12000),
    body: JSON.stringify({ properties: { room_name: dailyRoomName, exp } }),
  });
  const tokenData = tokenRes.ok ? await tokenRes.json() : {};
  return { enabled: true, roomUrl, token: tokenData?.token || '', message: 'Sẵn sàng kết nối Daily.' };
}
