// Tạo phòng & token gọi video qua Daily SDK
import { normalizeCode } from './utils.js';

export async function createDailySession(roomCode, env) {
  if (!env.DAILY_API_KEY) {
    return { enabled: false, roomUrl: '', token: '', message: 'Chưa cấu hình DAILY_API_KEY trong Cloudflare Secrets.' };
  }
  const dailyRoomName = `jpvn-${normalizeCode(roomCode).toLowerCase()}`;
  const exp = Math.floor(Date.now() / 1000) + 7200;
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${env.DAILY_API_KEY}` };

  let roomUrl = '';
  const createRes = await fetch('https://api.daily.co/v1/rooms', {
    method: 'POST',
    headers,
    body: JSON.stringify({ name: dailyRoomName, privacy: 'private', properties: { exp, max_participants: 2, enable_chat: false } }),
  });

  if (createRes.ok) {
    roomUrl = (await createRes.json())?.url || '';
  } else {
    const getRes = await fetch(`https://api.daily.co/v1/rooms/${dailyRoomName}`, { headers });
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
    body: JSON.stringify({ properties: { room_name: dailyRoomName, exp } }),
  });
  const tokenData = tokenRes.ok ? await tokenRes.json() : {};
  return { enabled: true, roomUrl, token: tokenData?.token || '', message: 'Sẵn sàng kết nối Daily.' };
}
