const express = require('express');
const cors = require('cors');
const { VK, Keyboard } = require('vk-io');
const { createClient } = require('@supabase/supabase-js');

const VK_GROUP_TOKEN = process.env.VK_GROUP_TOKEN;
const VK_SERVICE_TOKEN = process.env.VK_SERVICE_TOKEN || '';
const VK_APP_ID = process.env.VK_APP_ID || '54965338';
const VK_GROUP_ID = Number(process.env.VK_GROUP_ID);
const VK_ALLOWED_CHAT_PEER_ID = Number(process.env.VK_ALLOWED_CHAT_PEER_ID || 0);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const PORT = process.env.PORT || 3000;

const vk = new VK({ token: VK_GROUP_TOKEN });
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const app = express();
app.use(cors());
app.use(express.json({ limit: '12mb' }));

// Клавиатура для общего чата
const mainKeyboard = Keyboard.builder()
  .urlButton({
    label: '🍋 Открыть клуб',
    url: `https://vk.com/app${VK_APP_ID}`,
  })
  .row()
  .textButton({
    label: '/коллекция',
    color: Keyboard.PRIMARY_COLOR,
  })
  .textButton({
    label: '/помощь',
    color: Keyboard.SECONDARY_COLOR,
  })
  .oneTime(false);

// Утилита вызова VK API от имени пользователя или сервисного ключа
async function callVkApi(method, params) {
  const body = new URLSearchParams({ v: '5.199', ...params });
  const res = await fetch(`https://api.vk.com/method/${method}`, {
    method: 'POST',
    body,
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(json.error.error_msg || 'VK API Error');
  }
  return json.response;
}

// Загрузка бинарного JPEG на upload_url ВКонтакте через стандартный FormData
async function uploadJpegToVkServer(uploadUrl, jpegBuffer) {
  const formData = new FormData();
  const blob = new Blob([jpegBuffer], { type: 'image/jpeg' });
  formData.append('file1', blob, 'plant.jpg');

  const res = await fetch(uploadUrl, {
    method: 'POST',
    body: formData,
  });

  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Некорректный ответ сервера ВК: ${text.slice(0, 120)}`);
  }
}

// Проверка работы сервера для Render и cron-job.org
app.get('/', (req, res) => res.send('Citrus VK Bot is running!'));

// Проверка доступа для VK Mini App (подписчик сообщества или участник чата)
app.get('/api/check-access', async (req, res) => {
  const userId = Number(req.query.user_id);
  if (!userId) return res.status(400).json({ allowed: false });

  try {
    const isMember = await vk.api.groups.isMember({
      group_id: VK_GROUP_ID,
      user_id: userId,
    });
    if (Number(isMember) === 1) {
      return res.json({ allowed: true, reason: 'group_member' });
    }

    if (VK_ALLOWED_CHAT_PEER_ID) {
      const chatMembers = await vk.api.messages.getConversationMembers({
        peer_id: VK_ALLOWED_CHAT_PEER_ID,
      });
      const inChat = chatMembers.items.some((m) => m.member_id === userId);
      if (inChat) {
        return res.json({ allowed: true, reason: 'chat_member' });
      }
    }

    return res.json({ allowed: false });
  } catch (err) {
    console.error('Access check error:', err);
    return res.json({ allowed: false });
  }
});

// Прокси-загрузка JPEG на upload_url ВКонтакте (сам upload_url не привязан к IP)
app.post('/api/upload-vk-photo', async (req, res) => {
  const { upload_url, image_base64 } = req.body || {};
  if (!upload_url || !image_base64) {
    return res
      .status(400)
      .json({ error: 'Не передан upload_url или изображение' });
  }

  try {
    if (!String(upload_url).startsWith('https://')) {
      return res.status(400).json({ error: 'Некорректный адрес загрузки' });
    }

    const rawBase64 = String(image_base64).replace(/^data:[^;]+;base64,/, '');
    const jpegBuffer = Buffer.from(rawBase64, 'base64');

    if (jpegBuffer.length < 100) {
      return res
        .status(400)
        .json({ error: `Пустой файл изображения (${jpegBuffer.length} Б)` });
    }

    const uploadResult = await uploadJpegToVkServer(upload_url, jpegBuffer);

    if (!uploadResult.photos_list || uploadResult.photos_list === '[]') {
      return res.status(400).json({
        error: `ВК отклонил фото (${jpegBuffer.length} Б): ${JSON.stringify(uploadResult)}`,
      });
    }

    return res.json(uploadResult);
  } catch (err) {
    console.error('VK photo upload proxy error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

// Ежедневная проверка и рассылка фоновых push-уведомлений ВКонтакте
async function processDailyReminders() {
  if (!VK_SERVICE_TOKEN) return;

  try {
    // Текущее время по Москве (UTC+3)
    const mskNow = new Date(Date.now() + 3 * 3600 * 1000);
    const mskHour = mskNow.getUTCHours();
    if (mskHour < 10) return; // Отправляем напоминания не раньше 10:00 МСК

    const todayStr = mskNow.toISOString().slice(0, 10);

    const { data: users } = await supabase
      .from('users')
      .select('vk_id, last_notified_date')
      .eq('notifications_enabled', true);

    if (!users || users.length === 0) return;

    for (const user of users) {
      if (user.last_notified_date === todayStr) continue;

      // Активные неархивные растения пользователя
      const { data: plants } = await supabase
        .from('plants')
        .select('id, name, watering_interval, last_watered_at, is_archived')
        .eq('user_id', user.vk_id)
        .eq('is_archived', false);

      const activePlants = plants || [];
      const plantMap = new Map(activePlants.map((p) => [p.id, p]));

      // 1. Проверяем специальные напоминания (обработки от вредителей, подкормки и т.д.)
      const { data: reminders } = await supabase
        .from('plant_reminders')
        .select('*')
        .eq('user_id', user.vk_id)
        .eq('is_active', true)
        .lte('next_due_date', todayStr);

      const dueTasks = [];
      for (const r of reminders || []) {
        const plant = plantMap.get(r.plant_id);
        if (!plant) continue;
        const courseNote = r.remaining_runs ? ` (${r.remaining_runs} ост.)` : '';
        dueTasks.push(`${r.title} — ${plant.name}${courseNote}`);
      }

      // 2. Проверяем растения с заданным интервалом полива (> 0 дней)
      const dryPlants = activePlants.filter((p) => {
        const interval = Number(p.watering_interval ?? 7);
        if (interval <= 0) return false;
        if (!p.last_watered_at) return true;
        const days = (Date.now() - new Date(p.last_watered_at).getTime()) / 86400000;
        return days >= interval;
      });

      if (dryPlants.length > 0) {
        const names = dryPlants.slice(0, 2).map((p) => p.name).join(', ');
        const extra = dryPlants.length > 2 ? ` и ещё ${dryPlants.length - 2}` : '';
        dueTasks.push(`Полив: ${names}${extra}`);
      }

      if (dueTasks.length === 0) continue;

      // Лимит ВК на push-уведомление — 254 символа
      const rawMessage = `🍋 Цитрусинчик: ${dueTasks.join('; ')}`;
      const message =
        rawMessage.length > 250 ? rawMessage.slice(0, 247) + '...' : rawMessage;

      try {
        await callVkApi('notifications.sendMessage', {
          access_token: VK_SERVICE_TOKEN,
          user_ids: String(user.vk_id),
          message,
          fragment: 'plants',
        });

        await supabase
          .from('users')
          .update({ last_notified_date: todayStr })
          .eq('vk_id', user.vk_id);
      } catch (pushErr) {
        console.error(`Push error for ${user.vk_id}:`, pushErr.message);
      }
    }
  } catch (err) {
    console.error('Daily reminders error:', err);
  }
}

app.get('/api/run-reminders', async (req, res) => {
  await processDailyReminders();
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  setTimeout(processDailyReminders, 15000);
  setInterval(processDailyReminders, 60 * 60 * 1000);
});

// Проверка прав внутри бота
async function checkUserAccess(context) {
  if (VK_ALLOWED_CHAT_PEER_ID && context.peerId === VK_ALLOWED_CHAT_PEER_ID) {
    return true;
  }

  try {
    const isMember = await vk.api.groups.isMember({
      group_id: VK_GROUP_ID,
      user_id: context.senderId,
    });
    if (Number(isMember) === 1) return true;

    if (VK_ALLOWED_CHAT_PEER_ID) {
      const chatMembers = await vk.api.messages.getConversationMembers({
        peer_id: VK_ALLOWED_CHAT_PEER_ID,
      });
      if (chatMembers.items.some((m) => m.member_id === context.senderId)) {
        return true;
      }
    }
  } catch (e) {
    console.error('Bot access check error:', e);
  }
  return false;
}

vk.updates.on('message_new', async (context) => {
  if (context.isOutbox || !context.text) return;

  const text = context.text.trim();
  const lower = text.toLowerCase();

  if (lower === '/chatid') {
    return context.send(`ID этого чата (peer_id): ${context.peerId}`);
  }

  if (!lower.startsWith('/')) return;

  const hasAccess = await checkUserAccess(context);
  if (!hasAccess) {
    return context.send(
      `🔒 Бот и дневник цитрусовода доступны только участникам нашего чата и подписчикам сообщества https://vk.com/club${VK_GROUP_ID}`
    );
  }

  if (lower === '/меню' || lower === '/кнопки') {
    return context.send({
      message:
        '🍋 Меню клуба добавлено под поле ввода (нажмите на значок клавиатуры справа в строке сообщения):',
      keyboard: mainKeyboard,
    });
  }

  if (lower === '/скрыть') {
    return context.send({
      message: 'Клавиатура скрыта. Чтобы вернуть её, напишите /меню',
      keyboard: Keyboard.builder(),
    });
  }

  if (lower === '/клуб' || lower === '/помощь' || lower === '/цитрусы') {
    return context.send(
      `🍋 Дневник цитрусовода и клуб коллекционеров:\n` +
        `👉 https://vk.com/app${VK_APP_ID}\n\n` +
        `Команды в чате:\n` +
        `• /коллекция @пользователь — посмотреть растения участника\n` +
        `• /коллекция Имя — найти участника по имени\n` +
        `• /коллекция (ответом на сообщение) — открыть карточки автора сообщения\n` +
        `• /меню — включить кнопки под полем ввода`
    );
  }

  if (lower.startsWith('/коллекция') || lower.startsWith('/растения')) {
    const arg = text.replace(/^\/(коллекция|растения)\s*/i, '').trim();
    let targetUser = null;

    if (!arg && context.replyMessage) {
      const { data } = await supabase
        .from('users')
        .select('*')
        .eq('vk_id', context.replyMessage.senderId)
        .single();
      targetUser = data;
    } else if (arg.match(/\[id(\d+)\Vert{}[^\]]+\]/)) {
      const mentionedId = Number(arg.match(/\[id(\d+)\Vert{}[^\]]+\]/)[1]);
      const { data } = await supabase
        .from('users')
        .select('*')
        .eq('vk_id', mentionedId)
        .single();
      targetUser = data;
    } else if (arg) {
      const { data } = await supabase
        .from('users')
        .select('*')
        .ilike('search_name', `%${arg.toLowerCase()}%`)
        .limit(1);
      if (data && data.length > 0) targetUser = data[0];
    } else {
      const { data } = await supabase
        .from('users')
        .select('*')
        .eq('vk_id', context.senderId)
        .single();
      targetUser = data;
    }

    if (!targetUser) {
      return context.send(
        `Пользователь пока не заходил в мини-приложение клуба или не найден.\n` +
          `Открыть приложение: https://vk.com/app${VK_APP_ID}`
      );
    }

    if (!targetUser.is_public && targetUser.vk_id !== context.senderId) {
      return context.send(
        `🔒 Пользователь ${targetUser.first_name} ${targetUser.last_name} скрыл свою коллекцию настройками приватности.`
      );
    }

    const { data: plants } = await supabase
      .from('plants')
      .select('name, is_blooming, has_cuttings')
      .eq('user_id', targetUser.vk_id)
      .eq('is_archived', false)
      .order('created_at', { ascending: false });

    const list = plants || [];
    if (list.length === 0) {
      return context.send(
        `🌱 У участника [id${targetUser.vk_id}|${targetUser.first_name} ${targetUser.last_name}] пока нет добавленных растений.\n` +
          `Профиль в приложении: https://vk.com/app${VK_APP_ID}#user=${targetUser.vk_id}`
      );
    }

    const previewLines = list.slice(0, 8).map((p) => {
      const badges = [
        p.is_blooming ? '🌸' : '',
        p.has_cuttings ? '(есть черенки)' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `• ${p.name} ${badges}`.trim();
    });

    const moreText = list.length > 8 ? `\n...и ещё ${list.length - 8} шт.` : '';

    return context.send(
      `🍋 Коллекция участника [id${targetUser.vk_id}|${targetUser.first_name} ${targetUser.last_name}] (${list.length} раст.):\n\n` +
        `${previewLines.join('\n')}${moreText}\n\n` +
        `👉 Открыть карточки и журнал: https://vk.com/app${VK_APP_ID}#user=${targetUser.vk_id}`
    );
  }
});

vk.updates
  .start()
  .then(() => {
    console.log('VK Bot Long Poll started successfully');
  })
  .catch(console.error);