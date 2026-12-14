const express = require('express');
const cors = require('cors');
const { VK } = require('vk-io');
const { createClient } = require('@supabase/supabase-js');

const VK_GROUP_TOKEN = process.env.VK_GROUP_TOKEN;
const VK_APP_ID = process.env.VK_APP_ID;
const VK_GROUP_ID = Number(process.env.VK_GROUP_ID);
const VK_ALLOWED_CHAT_PEER_ID = Number(process.env.VK_ALLOWED_CHAT_PEER_ID || 0);
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_KEY;
const PORT = process.env.PORT || 3000;

const vk = new VK({ token: VK_GROUP_TOKEN });
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const app = express();
app.use(cors());
app.use(express.json());

// Проверка работы сервера для Render
app.get('/', (req, res) => res.send('Citrus VK Bot is running!'));

// Проверка доступа для VK Mini App (подписчик сообщества или участник чата)
app.get('/api/check-access', async (req, res) => {
  const userId = Number(req.query.user_id);
  if (!userId) return res.status(400).json({ allowed: false });

  try {
    // 1. Проверяем подписку на сообщество
    const isMember = await vk.api.groups.isMember({
      group_id: VK_GROUP_ID,
      user_id: userId,
    });
    if (Number(isMember) === 1) {
      return res.json({ allowed: true, reason: 'group_member' });
    }

    // 2. Проверяем наличие в общем чате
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

app.listen(PORT, () => console.log(`Server running on port ${PORT}`));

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

  // Служебная команда, чтобы узнать ID чата при настройке
  if (lower === '/chatid') {
    return context.send(`ID этого чата (peer_id): ${context.peerId}`);
  }

  // Бот реагирует только на команды, начинающиеся с /
  if (!lower.startsWith('/')) return;

  const hasAccess = await checkUserAccess(context);
  if (!hasAccess) {
    return context.send(
      `🔒 Бот и дневник цитрусовода доступны только участникам нашего чата и подписчикам сообщества https://vk.com/club${VK_GROUP_ID}`
    );
  }

  if (lower === '/клуб' || lower === '/помощь' || lower === '/цитрусы') {
    return context.send(
      `🍋 Дневник цитрусовода и клуб коллекционеров:\n` +
      `👉 https://vk.com/app${VK_APP_ID}\n\n` +
      `Команды в чате:\n` +
      `• /коллекция @пользователь — посмотреть растения участника\n` +
      `• /коллекция Имя — найти участника по имени\n` +
      `• /коллекция (ответом на сообщение) — открыть карточки автора сообщения`
    );
  }

  if (lower.startsWith('/коллекция') || lower.startsWith('/растения')) {
    const arg = text.replace(/^\/(коллекция|растения)\s*/i, '').trim();
    let targetUser = null;

    // Поиск по ответу (reply) на сообщение
    if (!arg && context.replyMessage) {
      const { data } = await supabase
        .from('users')
        .select('*')
        .eq('vk_id', context.replyMessage.senderId)
        .single();
      targetUser = data;
    }
    // Поиск по упоминанию @пользователь
    else if (arg.match(/\[id(\d+)\|[^\]]+\]/)) {
      const mentionedId = Number(arg.match(/\[id(\d+)\|[^\]]+\]/)[1]);
      const { data } = await supabase
        .from('users')
        .select('*')
        .eq('vk_id', mentionedId)
        .single();
      targetUser = data;
    }
    // Поиск по имени/фамилии
    else if (arg) {
      const { data } = await supabase
        .from('users')
        .select('*')
        .ilike('search_name', `%${arg.toLowerCase()}%`)
        .limit(1);
      if (data && data.length > 0) targetUser = data[0];
    }
    // Если без параметров — своя коллекция
    else {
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

vk.updates.start().then(() => {
  console.log('VK Bot Long Poll started successfully');
}).catch(console.error);
