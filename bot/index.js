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

app.listen(PORT, () =>
