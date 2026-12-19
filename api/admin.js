export default async function handler(req, res) {
  const adminStore = globalThis.__doraAdminStore || {
    maintenance: false,
    maintenanceMsg: 'DoraAI şu an bakımda. Birazdan tekrar dene.',
    users: {},
  };
  globalThis.__doraAdminStore = adminStore;

  const adminPass = process.env.ADMIN_PASSWORD || '';
  const token = req.headers['x-admin-token'] || req.body?.adminToken || '';
  const isAdmin = Boolean(adminPass && token === adminPass);

  // Admin paneli verilerini getir
  if (req.method === 'GET') {
    if (!isAdmin) {
      return res.status(401).json({ error: 'Yetkisiz giriş.' });
    }
    const users = Object.values(adminStore.users).sort(
      (a, b) => new Date(b.lastSeen || 0) - new Date(a.lastSeen || 0)
    );
    return res.status(200).json({
      maintenance: adminStore.maintenance,
      maintenanceMsg: adminStore.maintenanceMsg,
      users,
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const action = body.action;

  // Normal kullanıcıların ping / durum kontrolü (şifre istemez)
  if (action === 'ping') {
    const deviceId = String(body.deviceId || '').trim();
    const userName = String(body.userName || 'Anonim').trim().slice(0, 40);
    const incMessage = Boolean(body.incMessage);

    if (deviceId) {
      if (!adminStore.users[deviceId]) {
        adminStore.users[deviceId] = {
          deviceId,
          name: userName,
          messages: 0,
          banned: false,
          banReason: '',
          lastSeen: new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }),
        };
      }
      const user = adminStore.users[deviceId];
      user.name = userName || user.name;
      if (incMessage) user.messages = Number(user.messages || 0) + 1;
      user.lastSeen = new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' });

      return res.status(200).json({
        banned: Boolean(user.banned),
        banReason: user.banReason || '',
        maintenance: Boolean(adminStore.maintenance),
        maintenanceMsg: adminStore.maintenanceMsg || '',
      });
    }

    return res.status(200).json({
      banned: false,
      maintenance: Boolean(adminStore.maintenance),
      maintenanceMsg: adminStore.maintenanceMsg || '',
    });
  }

  // Buradan sonrası sadece admin şifresiyle çalışır
  if (!isAdmin) {
    return res.status(401).json({ error: 'Admin şifresi yanlış.' });
  }

  if (action === 'maintenance') {
    adminStore.maintenance = Boolean(body.maintenance);
    if (typeof body.maintenanceMsg === 'string' && body.maintenanceMsg.trim()) {
      adminStore.maintenanceMsg = body.maintenanceMsg.trim();
    }
    return res.status(200).json({
      ok: true,
      maintenance: adminStore.maintenance,
      maintenanceMsg: adminStore.maintenanceMsg,
    });
  }

  if (action === 'ban') {
    const targetId = String(body.deviceId || '').trim();
    const reason = String(body.banReason || 'Kötüye kullanım').trim();
    if (!targetId) return res.status(400).json({ error: 'deviceId gerekli.' });

    if (!adminStore.users[targetId]) {
      adminStore.users[targetId] = {
        deviceId: targetId,
        name: 'Bilinmeyen',
        messages: 0,
        banned: true,
        banReason: reason,
        lastSeen: new Date().toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' }),
      };
    } else {
      adminStore.users[targetId].banned = true;
      adminStore.users[targetId].banReason = reason;
    }
    return res.status(200).json({ ok: true });
  }

  if (action === 'unban') {
    const targetId = String(body.deviceId || '').trim();
    if (targetId && adminStore.users[targetId]) {
      adminStore.users[targetId].banned = false;
      adminStore.users[targetId].banReason = '';
    }
    return res.status(200).json({ ok: true });
  }

  return res.status(400).json({ error: 'Geçersiz işlem.' });
}
