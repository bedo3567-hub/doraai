export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ reply: 'Sunucuda GEMINI_API_KEY tanımlı değil.' });
  }

  try {
    const { userName, message, files = [], history = [] } = req.body || {};
    const parts = [];

    const systemText = userName
      ? `Sen DoraAI asistanısın. Kullanıcıya "${userName}" diye hitap et. Kısa, net ve Türkçe yanıt ver.`
      : 'Sen DoraAI asistanısın. Kısa, net ve Türkçe yanıt ver.';

    if (message) parts.push({ text: `${systemText}\n\nKullanıcı: ${message}` });
    else parts.push({ text: systemText });

    for (const f of files.slice(0, 3)) {
      if (f?.dataUrl && f?.type?.startsWith('image/')) {
        const base64 = f.dataUrl.split(',')[1];
        if (base64) {
          parts.push({ inlineData: { mimeType: f.type, data: base64 } });
        }
      }
    }

    const contents = [
      ...history.slice(-6).map((m) => ({
        role: m.role === 'ai' ? 'model' : 'user',
        parts: [{ text: m.text || '' }],
      })),
      { role: 'user', parts },
    ];

    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents }),
      }
    );

    const data = await r.json();
    const reply =
      data?.candidates?.[0]?.content?.parts?.[0]?.text ||
      'Şu an yanıt üretemedim.';

    return res.status(200).json({ reply });
  } catch {
    return res.status(500).json({ reply: 'Bağlantı hatası oluştu.' });
  }
}
