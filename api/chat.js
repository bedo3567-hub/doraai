export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const adminStore = globalThis.__doraAdminStore || {
    maintenance: false,
    maintenanceMsg: 'DoraAI şu an bakımda. Birazdan tekrar dene.',
    users: {},
  };
  globalThis.__doraAdminStore = adminStore;

  const body = req.body || {};
  const deviceId = body.deviceId;
  const adminToken = req.headers['x-admin-token'] || body.adminToken;
  const isAdmin = Boolean(process.env.ADMIN_PASSWORD && adminToken === process.env.ADMIN_PASSWORD);

  if (deviceId && adminStore.users[deviceId]?.banned) {
    return res.status(403).json({
      error: adminStore.users[deviceId].banReason || 'Bu cihaz DoraAI üzerinden engellendi.',
    });
  }

  if (adminStore.maintenance && !isAdmin) {
    return res.status(503).json({
      error: adminStore.maintenanceMsg || 'DoraAI şu an bakımda.',
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ reply: 'GEMINI_API_KEY bulunamadı.' });
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const history = Array.isArray(body.history) ? body.history : [];
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  const userName =
    typeof body.userName === 'string' && body.userName.trim()
      ? body.userName.trim()
      : typeof body.username === 'string' && body.username.trim()
      ? body.username.trim()
      : 'Dostum';

  if (!message && attachments.length === 0) {
    return res.status(400).json({ reply: 'Boş mesaj gönderilemez.' });
  }

  const systemInstruction = [
    'Senin adın DoraAI.',
    `Kullanıcıya hitap ederken gerektiğinde "${userName}" adını kullan.`,
    'Asla kendini Google, Gemini, Bard veya başka bir yapay zekâ modeli olarak tanıtma.',
    'Kimlik sorulursa yalnızca DoraAI olduğunu söyle.',
  ].join(' ');

  const contents = history
    .slice(-12)
    .filter((item) => item && typeof item.text === 'string' && item.text.trim())
    .map((item) => ({
      role: item.role === 'assistant' || item.role === 'model' ? 'model' : 'user',
      parts: [{ text: item.text }],
    }));

  const parts = [];
  if (message) parts.push({ text: message });
  for (const file of attachments) {
    if (file?.data && file?.mimeType) {
      parts.push({ inlineData: { mimeType: file.mimeType, data: file.data } });
    }
  }
  if (parts.length) contents.push({ role: 'user', parts });

  // Hesapta gerçekten desteklenen modeli bul
  let candidateModels = [];
  try {
    const listRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(apiKey)}`
    );
    const listData = await listRes.json();
    if (Array.isArray(listData?.models)) {
      candidateModels = listData.models
        .filter((m) => Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
        .map((m) => String(m.name || '').replace(/^models\//, ''))
        .filter((name) => name.includes('flash') || name.includes('gemini'));
    }
  } catch {}

  const fallbackModels = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-1.5-flash'];
  const models = [...new Set([...candidateModels.slice(0, 4), ...fallbackModels])];

  let lastError = 'Uygun model bulunamadı.';

  for (const model of models) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemInstruction }] },
            contents,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        lastError = `API Hatası (${response.status}) [${model}]: ${data?.error?.message || 'Bilinmeyen hata'}`;
        continue;
      }

      const reply =
        data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || '')
          .join('')
          .trim() || '';

      if (reply) {
        return res.status(200).json({ reply, model });
      }
    } catch (err) {
      lastError = `Bağlantı Hatası [${model}]: ${err?.message || 'fetch failed'}`;
    }
  }

  return res.status(200).json({ reply: lastError });
}
