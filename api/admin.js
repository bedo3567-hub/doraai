const globalStore = globalThis.__doraAdminStore || {
  maintenance: false,
  maintenanceMsg: 'DoraAI şu an bakımda. Birazdan tekrar dene.',
  users: {}, // deviceId -> { name, lastSeen, messages, banned, banReason }
};
globalThis.__doraAdminStore = globalStore;

function checkAdmin(req) {
  const secret = process.env.ADMIN_PASSWORD;
  const token = req.headers['x-admin-token'] || req.body?.adminToken;
  return Boolean(secret && token && token === secret);
}

export default async function handler(req, res) {
  if (req.method === 'POST' && req.body?.action === 'ping') {
    const { deviceId, userName, incMessage } = req.body || {};
    if (!deviceId) return res.status(400).json({ error: 'deviceId gerekli' });

    const prev = globalStore.users[deviceId] || {
      deviceId,
      name: userName || 'Anonim',
      messages: 0,
      banned: false,
      banReason: '',
    };

    prev.name = userName || prev.name;
    prev.lastSeen = new Date().toISOString();
    if (incMessage) prev.messages += 1;
    globalStore.users[deviceId] = prev;

    return res.status(200).json({
      maintenance: globalStore.maintenance,
      maintenanceMsg: globalStore.maintenanceMsg,
      banned: prev.banned,
      banReason: prev.banReason,
    });
  }

  if (!checkAdmin(req)) {
    return res.status(401).json({ error: 'Yetkisiz' });
  }

  if (req.method === 'GET') {
    return res.status(200).json({
      maintenance: globalStore.maintenance,
      maintenanceMsg: globalStore.maintenanceMsg,
      users: Object.values(globalStore.users),
    });
  }

  if (req.method === 'POST') {
    const { action, deviceId, maintenance, maintenanceMsg, banReason } = req.body || {};

    if (action === 'maintenance') {
      globalStore.maintenance = Boolean(maintenance);
      if (typeof maintenanceMsg === 'string') globalStore.maintenanceMsg = maintenanceMsg;
      return res.status(200).json({ ok: true, maintenance: globalStore.maintenance });
    }

    if (action === 'ban' && globalStore.users[deviceId]) {
      globalStore.users[deviceId].banned = true;
      globalStore.users[deviceId].banReason = banReason || 'Kötüye kullanım';
      return res.status(200).json({ ok: true });
    }

    if (action === 'unban' && globalStore.users[deviceId]) {
      globalStore.users[deviceId].banned = false;
      globalStore.users[deviceId].banReason = '';
      return res.status(200).json({ ok: true });
    }
  }

  return res.status(400).json({ error: 'Geçersiz istek' });
}
