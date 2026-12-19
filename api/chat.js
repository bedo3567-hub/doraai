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

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ reply: 'GROQ_API_KEY bulunamadı. Vercel Environment Variables kontrol et.' });
  }

  const message = typeof body.message === 'string' ? body.message.trim() : '';
  const history = Array.isArray(body.history) ? body.history : [];
  const attachments = Array.isArray(body.attachments) ? body.attachments : [];
  const userName =
    typeof body.userName === 'string' && body.userName.trim()
      ? body.userName.trim()
      : 'Dostum';

  if (!message && attachments.length === 0) {
    return res.status(400).json({ reply: 'Boş mesaj gönderilemez.' });
  }

  // Türkçe karakterleri normalize et (ğ->g, ı->i, ş->s, ç->c, ö->o, ü->u)
  const norm = message
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/i̇/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c');

  const isPhotoCmd =
    /^\/(foto|photo|resim|img|ciz)\b/.test(norm) ||
    /(foto|fotograf|resim|gorsel|cizim|duvar kagidi|logo)/.test(norm) &&
      /(at|gonder|ver|ciz|olustur|yap|uret|bul|cek)/.test(norm);

  if (isPhotoCmd) {
    let promptEn = norm
      .replace(/^\/(foto|photo|resim|img|ciz)\s+/, ' ')
      .replace(/\b(bana|bir|su|bu|lutfen|acilen|tane|gece|gunduz)\b/g, ' ')
      .replace(/\b(fotograf|fotografi|fotosu|foto|resim|resmi|gorsel|cizim)\b/g, ' ')
      .replace(/\b(at|gonder|ver|ciz|olustur|yap|uret|bul|cek)\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const hasNight = norm.includes('gece');
    const baseSubject = promptEn || 'istanbul bosphorus';
    const finalPrompt = hasNight ? `${baseSubject}, night photography, realistic` : `${baseSubject}, realistic photo`;

    try {
      const pRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [
            {
              role: 'system',
              content: 'Translate this Turkish image request to a short English photo prompt. Output ONLY the prompt.',
            },
            { role: 'user', content: finalPrompt },
          ],
          max_tokens: 60,
          temperature: 0.4,
        }),
      });
      const pData = await pRes.json();
      const translated = pData?.choices?.[0]?.message?.content?.trim();
      if (translated) promptEn = translated;
      else promptEn = finalPrompt;
    } catch {
      promptEn = finalPrompt;
    }

    const seed = Math.floor(Math.random() * 1000000);
    const imageUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
      promptEn
    )}?width=1024&height=1024&nologo=true&seed=${seed}`;

    return res.status(200).json({
      reply: `Al bakalım ${userName}, görsel hazır 📸`,
      imageUrl,
    });
  }

  const systemInstruction = [
    'Senin adın DoraAI.',
    `Kullanıcıya hitap ederken gerektiğinde "${userName}" adını kullan.`,
    'Asla kendini Groq, Llama, OpenAI, Google veya başka bir yapay zekâ modeli olarak tanıtma.',
    'Kimlik sorulursa yalnızca DoraAI olduğunu söyle.',
    'Cevaplarını şu düzende ver: Kısa bir giriş cümlesi yaz, ardından konuyu 1. Başlık, 2. Başlık, 3. Başlık şeklinde numaralandırarak alt alta anlat.',
    'Her numaranın altında kısa, net açıklamalar veya • maddeler kullan ve başlıklar arasında birer satır boşluk bırak.',
    'Gerektiğinde az ve yerinde emoji kullan.',
    'ASLA Markdown tablosu (|---|---|), ## işareti veya ** kalın yıldız işareti KULLANMA.',
    'Sohbet kısa bir selam veya tek cümlelik soruysa gereksiz yere 1. 2. diye uzatma, direkt samimi cevap ver.',
  ].join(' ');

  const messages = [
    { role: 'system', content: systemInstruction },
    ...history
      .slice(-6)
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .map((item) => ({
        role: item.role === 'assistant' || item.role === 'model' ? 'assistant' : 'user',
        content: item.text.slice(0, 1000),
      })),
    { role: 'user', content: message || 'Bir dosya gönderdim.' },
  ];

  const models = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'qwen/qwen3.8-27b'];
  let lastError = 'Yanıt alınamadı.';

  for (const model of models) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);

    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          messages,
          max_tokens: 800,
          temperature: 0.7,
        }),
      });

      clearTimeout(timer);
      const data = await response.json();

      if (!response.ok) {
        lastError = `API Hatası (${response.status}) [${model}]: ${data?.error?.message || 'Bilinmeyen hata'}`;
        if (response.status === 401 || response.status === 403) break;
        continue;
      }

      const reply = data?.choices?.[0]?.message?.content?.trim() || '';
      if (reply) {
        return res.status(200).json({ reply, model });
      }
    } catch (err) {
      clearTimeout(timer);
      lastError =
        err?.name === 'AbortError'
          ? `Zaman aşımı [${model}]`
          : `Bağlantı Hatası [${model}]: ${err?.message || 'fetch failed'}`;
    }
  }

  return res.status(200).json({ reply: lastError });
}
