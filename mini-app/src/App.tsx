import React, { useState, useEffect, useMemo } from 'react';
import bridge from '@vkontakte/vk-bridge';
import {
  AdaptivityProvider,
  ConfigProvider,
  AppRoot,
  SplitLayout,
  SplitCol,
  View,
  Panel,
  PanelHeader,
  PanelHeaderBack,
  Tabbar,
  TabbarItem,
  Search,
  Button,
  Group,
  SimpleCell,
  Avatar,
  SubnavigationBar,
  SubnavigationButton,
  Tabs,
  TabsItem,
  ModalRoot,
  ModalPage,
  ModalPageHeader,
  PanelHeaderSubmit,
  PanelHeaderClose,
  FormItem,
  Input,
  Select,
  Textarea,
  Snackbar,
  Div,
  Title,
  Text,
  Caption,
  Card,
  Checkbox,
  Header,
  Switch,
  Spinner,
  Badge,
} from '@vkontakte/vkui';
import '@vkontakte/vkui/dist/vkui.css';
import {
  Droplets,
  SprayCan,
  Flower2,
  Calculator,
  Sprout,
  Plus,
  PenLine,
  Search as SearchIcon,
  CheckCircle2,
  Trash2,
  Users,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { supabase } from './supabaseClient';

// --- НАСТРОЙКИ ТВОЕГО КЛУБА (ЗАМЕНИ НА СВОИ ПОСЛЕ НАСТРОЙКИ ВК И RENDER) ---
const VK_GROUP_ID = 235910323; // Числовой ID сообщества ВК (без минуса)
const BOT_API_URL = 'https://citrus-vk-club-1.onrender.com/'; // Ссылка на бота в Render

type EventType = 'watering' | 'fertilizing' | 'blooming' | 'note';

interface ClubUser {
  vk_id: number;
  first_name: string;
  last_name: string;
  photo_url: string;
  is_public: boolean;
}

interface Plant {
  id: string;
  user_id: number;
  name: string;
  species: string;
  location: string;
  photo_url: string;
  is_blooming: boolean;
  has_cuttings: boolean;
  last_watered_at: string | null;
}

interface CareLog {
  id: string;
  plant_id: string;
  user_id: number;
  type: EventType;
  text: string;
  event_date: string;
}

const DEFAULT_PLANT_PHOTO =
  'https://images.unsplash.com/photo-1591857177580-dc82b9ac4e1e?w=300&q=80';

function formatDaysAgo(isoDate: string | null): string {
  if (!isoDate) return 'Ещё не поливали';
  const diffDays = Math.floor((Date.now() - new Date(isoDate).getTime()) / 86400000);
  if (diffDays <= 0) return 'Поливали сегодня';
  if (diffDays === 1) return 'Поливали вчера';
  if (diffDays > 30) return 'Поливали >30 дней назад';
  const lastDigit = diffDays % 10;
  const lastTwoDigits = diffDays % 100;
  let word = 'дней';
  if (lastTwoDigits < 11 || lastTwoDigits > 14) {
    if (lastDigit === 1) word = 'день';
    else if (lastDigit >= 2 && lastDigit <= 4) word = 'дня';
  }
  return `Поливали ${diffDays} ${word} назад`;
}

function formatLogDate(isoDate: string): { dateStr: string; timeStr: string } {
  const d = new Date(isoDate);
  return {
    dateStr: d.toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }),
    timeStr: d.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  };
}

export function App() {
  const [me, setMe] = useState<ClubUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [hasAccess, setHasAccess] = useState(false);

  const [activeStory, setActiveStory] = useState<'plants' | 'calculator' | 'club'>('plants');
  const [activePanel, setActivePanel] = useState<'list' | 'detail'>('list');
  const [selectedPlant, setSelectedPlant] = useState<Plant | null>(null);
  const [isReadOnlyView, setIsReadOnlyView] = useState(false);

  const [myPlants, setMyPlants] = useState<Plant[]>([]);
  const [plantLogs, setPlantLogs] = useState<CareLog[]>([]);
  const [plantSearch, setPlantSearch] = useState('');
  const [plantFilter, setPlantFilter] = useState<'all' | 'dry' | 'blooming'>('all');

  const [detailTab, setDetailTab] = useState<'journal' | 'info'>('journal');
  const [logSearch, setLogSearch] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState<'all' | EventType>('all');

  const [clubUsers, setClubUsers] = useState<ClubUser[]>([]);
  const [clubSearch, setClubSearch] = useState('');
  const [viewingUser, setViewingUser] = useState<ClubUser | null>(null);
  const [viewingUserPlants, setViewingUserPlants] = useState<Plant[]>([]);

  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<React.ReactNode | null>(null);

  const [newPlantName, setNewPlantName] = useState('');
  const [newPlantSpecies, setNewPlantSpecies] = useState('');
  const [newPlantLocation, setNewPlantLocation] = useState('');
  const [newPlantPhoto, setNewPlantPhoto] = useState('');
  const [newPlantCuttings, setNewPlantCuttings] = useState(false);

  const [newLogType, setNewLogType] = useState<EventType>('watering');
  const [newLogText, setNewLogText] = useState('');
  const [newLogDate, setNewLogDate] = useState(() => new Date().toISOString().slice(0, 16));

  const [calcName, setCalcName] = useState('');
  const [packDose, setPackDose] = useState('2');
  const [packUnit, setPackUnit] = useState<'мл' | 'г'>('мл');
  const [packWaterLiters, setPackWaterLiters] = useState('1');
  const [myWaterAmount, setMyWaterAmount] = useState('750');
  const [myWaterUnit, setMyWaterUnit] = useState<'мл' | 'л'>('мл');
  const [selectedPlantsForCalc, setSelectedPlantsForCalc] = useState<string[]>([]);

  const showToast = (msg: string) => {
    setSnackbar(
      <Snackbar
        onClose={() => setSnackbar(null)}
        before={<CheckCircle2 color="#4BB34B" size={22} />}
      >
        {msg}
      </Snackbar>
    );
  };

  const verifyMembership = async (vkId: number) => {
    try {
      const res = await fetch(`${BOT_API_URL}/api/check-access?user_id=${vkId}`);
      const json = await res.json();
      return Boolean(json.allowed);
    } catch {
      return false;
    }
  };

  useEffect(() => {
    async function init() {
      try {
        let vkUser = {
          id: 100001,
          first_name: 'Саша',
          last_name: 'Цитрусовод',
          photo_200: '',
        };

        try {
          vkUser = await bridge.send('VKWebAppGetUserInfo');
        } catch {
          // Тестовый режим в браузере вне ВК
        }

        const allowed = await verifyMembership(vkUser.id);
        setHasAccess(allowed);

        if (!allowed) {
          setLoading(false);
          return;
        }

        const userPayload = {
          vk_id: vkUser.id,
          first_name: vkUser.first_name,
          last_name: vkUser.last_name,
          photo_url: vkUser.photo_200 || '',
          search_name: `${vkUser.first_name} ${vkUser.last_name}`.toLowerCase(),
        };

        const { data: savedUser } = await supabase
          .from('users')
          .upsert(userPayload, { onConflict: 'vk_id' })
          .select()
          .single();

        const currentUser: ClubUser = savedUser || { ...userPayload, is_public: true };
        setMe(currentUser);

        await loadMyPlants(currentUser.vk_id);
        await loadClubUsers();

        const hash = window.location.hash;
        const match = hash.match(/user=(\d+)/);
        if (match) {
          const targetVkId = Number(match[1]);
          if (targetVkId && targetVkId !== currentUser.vk_id) {
            await openOtherUserProfile(targetVkId);
          }
        }
      } finally {
        setLoading(false);
      }
    }
    init();
  }, []);

  const loadMyPlants = async (userId: number) => {
    const { data } = await supabase
      .from('plants')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false });
    if (data) setMyPlants(data);
  };

  const loadClubUsers = async () => {
    const { data } = await supabase
      .from('users')
      .select('*')
      .eq('is_public', true)
      .order('created_at', { ascending: false })
      .limit(50);
    if (data) setClubUsers(data);
  };

  const loadLogsForPlant = async (plantId: string) => {
    const { data } = await supabase
      .from('care_logs')
      .select('*')
      .eq('plant_id', plantId)
      .order('event_date', { ascending: false });
    setPlantLogs(data || []);
  };

  const openOtherUserProfile = async (vkId: number) => {
    const { data: user } = await supabase
      .from('users')
      .select('*')
      .eq('vk_id', vkId)
      .single();

    if (!user || !user.is_public) {
      showToast('Коллекция пользователя скрыта или не найдена');
      return;
    }

    const { data: plants } = await supabase
      .from('plants')
      .select('*')
      .eq('user_id', vkId)
      .order('created_at', { ascending: false });

    setViewingUser(user);
    setViewingUserPlants(plants || []);
    setActiveStory('club');
  };

  const handleQuickWater = async (e: React.MouseEvent, plant: Plant) => {
    e.stopPropagation();
    if (!me) return;
    const now = new Date().toISOString();

    await supabase.from('care_logs').insert({
      plant_id: plant.id,
      user_id: me.vk_id,
      type: 'watering',
      text: 'Полив',
      event_date: now,
    });

    await supabase
      .from('plants')
      .update({ last_watered_at: now })
      .eq('id', plant.id);

    setMyPlants((prev) =>
      prev.map((p) => (p.id === plant.id ? { ...p, last_watered_at: now } : p))
    );
    showToast(`Отмечен полив: ${plant.name}`);
  };

  const handleAddPlant = async () => {
    if (!newPlantName.trim() || !me) return;
    const { data } = await supabase
      .from('plants')
      .insert({
        user_id: me.vk_id,
        name: newPlantName.trim(),
        species: newPlantSpecies.trim() || 'Цитрус',
        location: newPlantLocation.trim(),
        photo_url: newPlantPhoto.trim() || DEFAULT_PLANT_PHOTO,
        has_cuttings: newPlantCuttings,
      })
      .select()
      .single();

    if (data) {
      setMyPlants((prev) => [data, ...prev]);
    }
    setNewPlantName('');
    setNewPlantSpecies('');
    setNewPlantLocation('');
    setNewPlantPhoto('');
    setNewPlantCuttings(false);
    setActiveModal(null);
    showToast('Растение добавлено');
  };

  const handleAddLog = async () => {
    if (!selectedPlant || !me) return;
    const defaultTitles: Record<EventType, string> = {
      watering: 'Полив',
      fertilizing: 'Подкормка / обработка',
      blooming: 'Начало цветения',
      note: 'Заметка',
    };
    const finalText = newLogText.trim()
      ? `${defaultTitles[newLogType]}: ${newLogText.trim()}`
      : defaultTitles[newLogType];

    const isoDate = new Date(newLogDate).toISOString();

    const { data: inserted } = await supabase
      .from('care_logs')
      .insert({
        plant_id: selectedPlant.id,
        user_id: me.vk_id,
        type: newLogType,
        text: finalText,
        event_date: isoDate,
      })
      .select()
      .single();

    if (inserted) {
      setPlantLogs((prev) => [inserted, ...prev]);
    }

    const updates: Partial<Plant> = {};
    if (newLogType === 'watering') updates.last_watered_at = isoDate;
    if (newLogType === 'blooming') updates.is_blooming = true;

    if (Object.keys(updates).length > 0) {
      await supabase.from('plants').update(updates).eq('id', selectedPlant.id);
      setSelectedPlant((prev) => (prev ? { ...prev, ...updates } : null));
      setMyPlants((prev) =>
        prev.map((p) => (p.id === selectedPlant.id ? { ...p, ...updates } : p))
      );
    }

    setNewLogText('');
    setActiveModal(null);
    showToast('Запись добавлена в журнал');
  };

  const handleDeleteLog = async (logId: string) => {
    await supabase.from('care_logs').delete().eq('id', logId);
    setPlantLogs((prev) => prev.filter((l) => l.id !== logId));
  };

  const handleTogglePrivacy = async (checked: boolean) => {
    if (!me) return;
    await supabase.from('users').update({ is_public: checked }).eq('vk_id', me.vk_id);
    setMe({ ...me, is_public: checked });
    loadClubUsers();
    showToast(checked ? 'Коллекция открыта для клуба' : 'Коллекция скрыта');
  };

  const handleCopySummaryForChat = () => {
    if (!selectedPlant) return;
    const recent = plantLogs.slice(0, 4).map((l) => {
      const { dateStr } = formatLogDate(l.event_date);
      return `• ${dateStr}: ${l.text}`;
    });
    const summary =
      `🍋 ${selectedPlant.name} (${selectedPlant.species})\n` +
      `Последние записи из журнала:\n` +
      (recent.length > 0 ? recent.join('\n') : '• Записей пока нет');

    navigator.clipboard?.writeText(summary);
    showToast('Сводка скопирована! Вставьте её в общий чат ВК');
  };

  const calcResult = useMemo(() => {
    const dose = parseFloat(packDose.replace(',', '.')) || 0;
    const packL = parseFloat(packWaterLiters.replace(',', '.')) || 1;
    const myRaw = parseFloat(myWaterAmount.replace(',', '.')) || 0;
    const myLiters = myWaterUnit === 'мл' ? myRaw / 1000 : myRaw;
    if (packL <= 0 || myLiters <= 0 || dose <= 0) return 0;
    return Number(((dose / packL) * myLiters).toFixed(2));
  }, [packDose, packWaterLiters, myWaterAmount, myWaterUnit]);

  const handleSaveCalcToJournal = async () => {
    if (selectedPlantsForCalc.length === 0 || !me) return;
    const now = new Date().toISOString();
    const prepTitle = calcName.trim() || 'Удобрение';
    const text = `Подкормка / обработка: ${prepTitle} (${calcResult} ${packUnit} на ${myWaterAmount} ${myWaterUnit})`;

    const rows = selectedPlantsForCalc.map((pid) => ({
      plant_id: pid,
      user_id: me.vk_id,
      type: 'fertilizing',
      text,
      event_date: now,
    }));

    await supabase.from('care_logs').insert(rows);
    setSelectedPlantsForCalc([]);
    setActiveModal(null);
    showToast(`Записано в журнал (${rows.length} раст.)`);
  };

  const filteredPlants = useMemo(() => {
    return myPlants.filter((p) => {
      const matchesSearch =
        p.name.toLowerCase().includes(plantSearch.toLowerCase()) ||
        p.location.toLowerCase().includes(plantSearch.toLowerCase()) ||
        p.species.toLowerCase().includes(plantSearch.toLowerCase());
      if (!matchesSearch) return false;
      if (plantFilter === 'blooming') return p.is_blooming;
      if (plantFilter === 'dry') {
        if (!p.last_watered_at) return true;
        return (Date.now() - new Date(p.last_watered_at).getTime()) / 86400000 >= 7;
      }
      return true;
    });
  }, [myPlants, plantSearch, plantFilter]);

  const filteredLogs = useMemo(() => {
    return plantLogs
      .filter((l) => (logTypeFilter === 'all' ? true : l.type === logTypeFilter))
      .filter((l) => l.text.toLowerCase().includes(logSearch.toLowerCase()));
  }, [plantLogs, logTypeFilter, logSearch]);

  const filteredClubUsers = useMemo(() => {
    return clubUsers.filter((u) =>
      `${u.first_name} ${u.last_name}`.toLowerCase().includes(clubSearch.toLowerCase())
    );
  }, [clubUsers, clubSearch]);

  const renderLogIcon = (type: EventType) => {
    const map: Record<EventType, { bg: string; icon: React.ReactNode }> = {
      watering: { bg: '#E8F4FD', icon: <Droplets size={22} color="#2D81E0" /> },
      fertilizing: { bg: '#F3E8FD', icon: <SprayCan size={22} color="#8B5CF6" /> },
      blooming: { bg: '#FCE7F3', icon: <Flower2 size={22} color="#EC4899" /> },
      note: { bg: '#ECFDF5', icon: <PenLine size={22} color="#10B981" /> },
    };
    return (
      <div
        style={{
          width: 44,
          height: 44,
          borderRadius: '50%',
          backgroundColor: map[type].bg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {map[type].icon}
      </div>
    );
  };

  if (loading) {
    return (
      <ConfigProvider>
        <AdaptivityProvider>
          <AppRoot>
            <div style={{ display: 'flex', height: '100vh', alignItems: 'center', justifyContent: 'center' }}>
              <Spinner size="large" />
            </div>
          </AppRoot>
        </AdaptivityProvider>
      </ConfigProvider>
    );
  }

  if (!hasAccess) {
    return (
      <ConfigProvider>
        <AdaptivityProvider>
          <AppRoot>
            <Div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                height: '100vh',
                textAlign: 'center',
                padding: 24,
              }}
            >
              <Title level="2" weight="2" style={{ marginBottom: 8 }}>
                Закрытый клуб цитрусоводов
              </Title>
              <Text style={{ color: '#818C99', marginBottom: 20 }}>
                Дневник растений, калькулятор удобрений и коллекции участников доступны только
                подписчикам нашего сообщества и участникам общего чата.
              </Text>
              <Button
                size="l"
                stretched
                style={{ marginBottom: 10 }}
                onClick={async () => {
                  try {
                    await bridge.send('VKWebAppJoinGroup', { group_id: VK_GROUP_ID });
                    setLoading(true);
                    const user = await bridge.send('VKWebAppGetUserInfo');
                    const ok = await verifyMembership(user.id);
                    setHasAccess(ok);
                    if (ok) window.location.reload();
                  } catch {
                    window.open(`https://vk.com/club${VK_GROUP_ID}`, '_blank');
                  } finally {
                    setLoading(false);
                  }
                }}
              >
                Подписаться на сообщество
              </Button>
              <Button
                size="l"
                mode="secondary"
                stretched
                onClick={() => window.location.reload()}
              >
                Я уже в чате / подписался — проверить
              </Button>
            </Div>
          </AppRoot>
        </AdaptivityProvider>
      </ConfigProvider>
    );
  }

  const modal = (
    <ModalRoot activeModal={activeModal} onClose={() => setActiveModal(null)}>
      <ModalPage
        id="add-plant"
        onClose={() => setActiveModal(null)}
        header={
          <ModalPageHeader
            before={<PanelHeaderClose onClick={() => setActiveModal(null)} />}
            after={<PanelHeaderSubmit onClick={handleAddPlant} />}
          >
            Новое растение
          </ModalPageHeader>
        }
      >
        <Group>
          <FormItem top="Название / Сорт *">
            <Input
              placeholder="Например: Апельсин Гамлин"
              value={newPlantName}
              onChange={(e) => setNewPlantName(e.target.value)}
            />
          </FormItem>
          <FormItem top="Вид">
            <Input
              placeholder="Лимон, Апельсин, Бергамот..."
              value={newPlantSpecies}
              onChange={(e) => setNewPlantSpecies(e.target.value)}
            />
          </FormItem>
          <FormItem top="Местоположение">
            <Input
              placeholder="Спальня, Балкон, Подоконник"
              value={newPlantLocation}
              onChange={(e) => setNewPlantLocation(e.target.value)}
            />
          </FormItem>
          <FormItem top="Ссылка на фото (необязательно)">
            <Input
              placeholder="https://..."
              value={newPlantPhoto}
              onChange={(e) => setNewPlantPhoto(e.target.value)}
            />
          </FormItem>
          <Checkbox
            checked={newPlantCuttings}
            onChange={(e) => setNewPlantCuttings(e.target.checked)}
          >
            Есть черенки на обмен / продажу
          </Checkbox>
        </Group>
      </ModalPage>

      <ModalPage
        id="add-log"
        onClose={() => setActiveModal(null)}
        header={
          <ModalPageHeader
            before={<PanelHeaderClose onClick={() => setActiveModal(null)} />}
            after={<PanelHeaderSubmit onClick={handleAddLog} />}
          >
            Запись в журнал
          </ModalPageHeader>
        }
      >
        <Group>
          <FormItem top="Тип действия">
            <Select
              value={newLogType}
              onChange={(e) => setNewLogType(e.target.value as EventType)}
              options={[
                { label: '💧 Полив', value: 'watering' },
                { label: '🧪 Подкормка / Опрыскивание', value: 'fertilizing' },
                { label: '🌸 Начало цветения', value: 'blooming' },
                { label: '📝 Заметка', value: 'note' },
              ]}
            />
          </FormItem>
          <FormItem top="Дата и время">
            <Input
              type="datetime-local"
              value={newLogDate}
              onChange={(e) => setNewLogDate(e.target.value)}
            />
          </FormItem>
          <FormItem top="Препарат / Комментарий">
            <Textarea
              placeholder="Например: плантафол 5.15.45 или появилось 4 бутона"
              value={newLogText}
              onChange={(e) => setNewLogText(e.target.value)}
            />
          </FormItem>
        </Group>
      </ModalPage>

      <ModalPage
        id="save-calc"
        onClose={() => setActiveModal(null)}
        header={
          <ModalPageHeader
            before={<PanelHeaderClose onClick={() => setActiveModal(null)} />}
            after={<PanelHeaderSubmit onClick={handleSaveCalcToJournal} />}
          >
            Выбери растения
          </ModalPageHeader>
        }
      >
        <Group header={<Header>Отметить подкормку для:</Header>}>
          {myPlants.map((plant) => (
            <Checkbox
              key={plant.id}
              checked={selectedPlantsForCalc.includes(plant.id)}
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedPlantsForCalc((prev) => [...prev, plant.id]);
                } else {
                  setSelectedPlantsForCalc((prev) => prev.filter((id) => id !== plant.id));
                }
              }}
            >
              {plant.name}
            </Checkbox>
          ))}
        </Group>
      </ModalPage>
    </ModalRoot>
  );

  const renderPlantDetailPanel = (onBack: () => void) => (
    <Panel id="detail">
      <PanelHeader before={<PanelHeaderBack onClick={onBack} />}>
        {selectedPlant?.name || 'Растение'}
      </PanelHeader>

      {selectedPlant && (
        <>
          <Group>
            <Div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <Avatar size={80} src={selectedPlant.photo_url || DEFAULT_PLANT_PHOTO} />
              <div style={{ flex: 1 }}>
                <Title level="2" weight="2">
                  {selectedPlant.name}
                </Title>
                <Text style={{ color: '#818C99', marginTop: 2 }}>
                  {selectedPlant.species}
                  {selectedPlant.location ? ` • ${selectedPlant.location}` : ''}
                </Text>
                {selectedPlant.has_cuttings && (
                  <div style={{ marginTop: 4 }}>
                    <Badge mode="prominent">Есть черенки</Badge>
                  </div>
                )}

                {!isReadOnlyView && (
                  <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                    <Button
                      size="s"
                      mode={selectedPlant.is_blooming ? 'primary' : 'secondary'}
                      onClick={async () => {
                        const next = !selectedPlant.is_blooming;
                        await supabase
                          .from('plants')
                          .update({ is_blooming: next })
                          .eq('id', selectedPlant.id);
                        setSelectedPlant({ ...selectedPlant, is_blooming: next });
                        setMyPlants((prev) =>
                          prev.map((p) =>
                            p.id === selectedPlant.id ? { ...p, is_blooming: next } : p
                          )
                        );
                      }}
                    >
                      {selectedPlant.is_blooming ? '🌸 Цветёт' : 'Отметить цветение'}
                    </Button>
                    <Button
                      size="s"
                      mode="outline"
                      before={<Copy size={14} />}
                      onClick={handleCopySummaryForChat}
                    >
                      Для чата
                    </Button>
                  </div>
                )}
              </div>
            </Div>

            <Tabs>
              <TabsItem
                selected={detailTab === 'journal'}
                onClick={() => setDetailTab('journal')}
              >
                Журнал
              </TabsItem>
              <TabsItem
                selected={detailTab === 'info'}
                onClick={() => setDetailTab('info')}
              >
                Сводка
              </TabsItem>
            </Tabs>
          </Group>

          {detailTab === 'journal' ? (
            <Group>
              <Div style={{ display: 'flex', gap: 8, alignItems: 'center', paddingBottom: 0 }}>
                <div style={{ flex: 1 }}>
                  <Input
                    before={<SearchIcon size={16} color="#818C99" />}
                    placeholder="Поиск в журнале..."
                    value={logSearch}
                    onChange={(e) => setLogSearch(e.target.value)}
                  />
                </div>
                {!isReadOnlyView && (
                  <Button
                    size="m"
                    mode="outline"
                    after={<PenLine size={16} />}
                    onClick={() => {
                      setNewLogDate(new Date().toISOString().slice(0, 16));
                      setActiveModal('add-log');
                    }}
                  >
                    Написать
                  </Button>
                )}
              </Div>

              <SubnavigationBar>
                <SubnavigationButton
                  selected={logTypeFilter === 'all'}
                  onClick={() => setLogTypeFilter('all')}
                >
                  Все
                </SubnavigationButton>
                <SubnavigationButton
                  selected={logTypeFilter === 'watering'}
                  onClick={() => setLogTypeFilter('watering')}
                >
                  Полив
                </SubnavigationButton>
                <SubnavigationButton
                  selected={logTypeFilter === 'fertilizing'}
                  onClick={() => setLogTypeFilter('fertilizing')}
                >
                  Подкормки
                </SubnavigationButton>
                <SubnavigationButton
                  selected={logTypeFilter === 'blooming'}
                  onClick={() => setLogTypeFilter('blooming')}
                >
                  Цветение
                </SubnavigationButton>
              </SubnavigationBar>

              {filteredLogs.length === 0 ? (
                <Div style={{ textAlign: 'center', color: '#818C99', padding: 24 }}>
                  Записей пока нет
                </Div>
              ) : (
                filteredLogs.map((log) => {
                  const { dateStr, timeStr } = formatLogDate(log.event_date);
                  return (
                    <SimpleCell
                      key={log.id}
                      before={renderLogIcon(log.type)}
                      subtitle={`${log.text} в ${timeStr}`}
                      after={
                        !isReadOnlyView && (
                          <Button
                            mode="tertiary"
                            size="s"
                            onClick={() => handleDeleteLog(log.id)}
                          >
                            <Trash2 size={16} color="#99A2AD" />
                          </Button>
                        )
                      }
                    >
                      <span style={{ fontWeight: 600 }}>{dateStr}</span>
                    </SimpleCell>
                  );
                })
              )}
            </Group>
          ) : (
            <Group>
              <SimpleCell subtitle={formatDaysAgo(selectedPlant.last_watered_at)}>
                Последний полив
              </SimpleCell>
              <SimpleCell
                subtitle={
                  plantLogs.find((l) => l.type === 'fertilizing')?.text || 'Записей не было'
                }
              >
                Последняя подкормка
              </SimpleCell>
              <SimpleCell
                subtitle={
                  plantLogs.find((l) => l.type === 'blooming')
                    ? formatLogDate(
                        plantLogs.find((l) => l.type === 'blooming')!.event_date
                      ).dateStr
                    : 'Не отмечалось'
                }
              >
                Дата цветения
              </SimpleCell>
            </Group>
          )}
        </>
      )}
      <div style={{ height: 60 }} />
    </Panel>
  );

  return (
    <ConfigProvider>
      <AdaptivityProvider>
        <AppRoot>
          <SplitLayout modal={modal} popout={snackbar}>
            <SplitCol>
              {activeStory === 'plants' && (
                <View activePanel={activePanel}>
                  <Panel id="list">
                    <PanelHeader
                      after={
                        <Button
                          size="s"
                          mode="primary"
                          before={<Plus size={16} />}
                          onClick={() => setActiveModal('add-plant')}
                        >
                          Добавить
                        </Button>
                      }
                    >
                      Мои растения
                    </PanelHeader>

                    <Group>
                      <Search
                        value={plantSearch}
                        onChange={(e) => setPlantSearch(e.target.value)}
                        placeholder="Поиск по сорту или месту..."
                      />
                      <SubnavigationBar>
                        <SubnavigationButton
                          selected={plantFilter === 'all'}
                          onClick={() => setPlantFilter('all')}
                        >
                          Все ({myPlants.length})
                        </SubnavigationButton>
                        <SubnavigationButton
                          selected={plantFilter === 'dry'}
                          onClick={() => setPlantFilter('dry')}
                        >
                          Пора полить
                        </SubnavigationButton>
                        <SubnavigationButton
                          selected={plantFilter === 'blooming'}
                          onClick={() => setPlantFilter('blooming')}
                        >
                          Цветут 🌸
                        </SubnavigationButton>
                      </SubnavigationBar>
                    </Group>

                    <Group>
                      {filteredPlants.length === 0 ? (
                        <Div style={{ textAlign: 'center', color: '#818C99', padding: 32 }}>
                          Нажмите «Добавить», чтобы завести первое растение
                        </Div>
                      ) : (
                        filteredPlants.map((plant) => (
                          <SimpleCell
                            key={plant.id}
                            before={
                              <Avatar
                                size={56}
                                mode="app"
                                src={plant.photo_url || DEFAULT_PLANT_PHOTO}
                              />
                            }
                            subtitle={
                              <div>
                                {plant.location && <div>{plant.location}</div>}
                                <div>{formatDaysAgo(plant.last_watered_at)}</div>
                              </div>
                            }
                            after={
                              <div
                                onClick={(e) => handleQuickWater(e, plant)}
                                style={{
                                  width: 42,
                                  height: 42,
                                  borderRadius: '50%',
                                  backgroundColor: '#E8F4FD',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  cursor: 'pointer',
                                }}
                              >
                                <Droplets size={22} color="#2D81E0" />
                              </div>
                            }
                            onClick={async () => {
                              setSelectedPlant(plant);
                              setIsReadOnlyView(false);
                              setLogSearch('');
                              setLogTypeFilter('all');
                              await loadLogsForPlant(plant.id);
                              setActivePanel('detail');
                            }}
                          >
                            <span style={{ fontWeight: 600 }}>
                              {plant.name} {plant.is_blooming ? '🌸' : ''}
                            </span>
                          </SimpleCell>
                        ))
                      )}
                    </Group>
                    <div style={{ height: 60 }} />
                  </Panel>

                  {renderPlantDetailPanel(() => {
                    setActivePanel('list');
                    setSelectedPlant(null);
                  })}
                </View>
              )}

              {activeStory === 'calculator' && (
                <View activePanel="calc">
                  <Panel id="calc">
                    <PanelHeader>Калькулятор</PanelHeader>
                    <Group header={<Header>1. Данные с упаковки</Header>}>
                      <FormItem top="Название препарата">
                        <Input
                          placeholder="Например: Плантафол 5.15.45"
                          value={calcName}
                          onChange={(e) => setCalcName(e.target.value)}
                        />
                      </FormItem>

                      <Div style={{ display: 'flex', gap: 10 }}>
                        <div style={{ flex: 2 }}>
                          <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                            Норма
                          </Caption>
                          <Input
                            type="number"
                            value={packDose}
                            onChange={(e) => setPackDose(e.target.value)}
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                            Ед.
                          </Caption>
                          <Select
                            value={packUnit}
                            onChange={(e) => setPackUnit(e.target.value as 'мл' | 'г')}
                            options={[
                              { label: 'мл', value: 'мл' },
                              { label: 'г', value: 'г' },
                            ]}
                          />
                        </div>
                        <div style={{ flex: 2 }}>
                          <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                            На сколько л
                          </Caption>
                          <Input
                            type="number"
                            value={packWaterLiters}
                            onChange={(e) => setPackWaterLiters(e.target.value)}
                          />
                        </div>
                      </Div>
                    </Group>

                    <Group header={<Header>2. Мой объём воды</Header>}>
                      <Div style={{ display: 'flex', gap: 10, paddingBottom: 4 }}>
                        <div style={{ flex: 2 }}>
                          <Input
                            type="number"
                            value={myWaterAmount}
                            onChange={(e) => setMyWaterAmount(e.target.value)}
                          />
                        </div>
                        <div style={{ flex: 1 }}>
                          <Select
                            value={myWaterUnit}
                            onChange={(e) => setMyWaterUnit(e.target.value as 'мл' | 'л')}
                            options={[
                              { label: 'мл', value: 'мл' },
                              { label: 'л', value: 'л' },
                            ]}
                          />
                        </div>
                      </Div>
                      <SubnavigationBar>
                        {[
                          { label: '500 мл', val: '500', u: 'мл' as const },
                          { label: '750 мл', val: '750', u: 'мл' as const },
                          { label: '1 л', val: '1', u: 'л' as const },
                          { label: '1.5 л', val: '1.5', u: 'л' as const },
                          { label: '2 л', val: '2', u: 'л' as const },
                        ].map((p) => (
                          <SubnavigationButton
                            key={p.label}
                            selected={myWaterAmount === p.val && myWaterUnit === p.u}
                            onClick={() => {
                              setMyWaterAmount(p.val);
                              setMyWaterUnit(p.u);
                            }}
                          >
                            {p.label}
                          </SubnavigationButton>
                        ))}
                      </SubnavigationBar>
                    </Group>

                    <Group>
                      <Div>
                        <Card mode="outline" style={{ padding: 16, textAlign: 'center' }}>
                          <Caption level="1" style={{ color: '#6D7885' }}>
                            Добавить препарата:
                          </Caption>
                          <Title level="1" weight="1" style={{ margin: '8px 0', color: '#2D81E0' }}>
                            {calcResult} {packUnit}
                          </Title>
                          {packUnit === 'мл' && calcResult > 0 && calcResult <= 2 && (
                            <Caption level="1" style={{ color: '#818C99' }}>
                              ≈ {Math.round(calcResult * 20)} капель (20 капель = 1 мл)
                            </Caption>
                          )}
                          <div style={{ marginTop: 16 }}>
                            <Button
                              size="l"
                              stretched
                              disabled={calcResult <= 0}
                              onClick={() => setActiveModal('save-calc')}
                            >
                              Записать в журнал растений
                            </Button>
                          </div>
                        </Card>
                      </Div>
                    </Group>
                    <div style={{ height: 60 }} />
                  </Panel>
                </View>
              )}

              {activeStory === 'club' && (
                <View activePanel={selectedPlant ? 'detail' : viewingUser ? 'user-plants' : 'users'}>
                  <Panel id="users">
                    <PanelHeader>Участники клуба</PanelHeader>
                    {me && (
                      <Group>
                        <SimpleCell
                          after={
                            <Switch
                              checked={me.is_public}
                              onChange={(e) => handleTogglePrivacy(e.target.checked)}
                            />
                          }
                          subtitle="Другие участники чата смогут смотреть ваши сорта"
                        >
                          Показывать мою коллекцию
                        </SimpleCell>
                      </Group>
                    )}

                    <Group header={<Header>Коллекции участников</Header>}>
                      <Search
                        value={clubSearch}
                        onChange={(e) => setClubSearch(e.target.value)}
                        placeholder="Найти участника по имени..."
                      />
                      {filteredClubUsers.map((u) => (
                        <SimpleCell
                          key={u.vk_id}
                          before={<Avatar size={48} src={u.photo_url} />}
                          subtitle="Нажмите, чтобы посмотреть растения"
                          onClick={() => openOtherUserProfile(u.vk_id)}
                        >
                          {u.first_name} {u.last_name}
                        </SimpleCell>
                      ))}
                    </Group>
                    <div style={{ height: 60 }} />
                  </Panel>

                  <Panel id="user-plants">
                    <PanelHeader
                      before={
                        <PanelHeaderBack
                          onClick={() => {
                            setViewingUser(null);
                            window.history.replaceState(null, '', window.location.pathname);
                          }}
                        />
                      }
                    >
                      {viewingUser ? `${viewingUser.first_name} ${viewingUser.last_name}` : 'Коллекция'}
                    </PanelHeader>

                    {viewingUser && (
                      <Group>
                        <Div>
                          <Button
                            mode="secondary"
                            stretched
                            before={<ExternalLink size={16} />}
                            href={`https://vk.com/im?sel=${viewingUser.vk_id}`}
                            target="_blank"
                          >
                            Написать в ЛС ВКонтакте
                          </Button>
                        </Div>

                        {viewingUserPlants.length === 0 ? (
                          <Div style={{ textAlign: 'center', color: '#818C99', padding: 24 }}>
                            У участника пока нет растений в списке
                          </Div>
                        ) : (
                          viewingUserPlants.map((plant) => (
                            <SimpleCell
                              key={plant.id}
                              before={
                                <Avatar
                                  size={56}
                                  mode="app"
                                  src={plant.photo_url || DEFAULT_PLANT_PHOTO}
                                />
                              }
                              subtitle={
                                <div>
                                  <div>{plant.species}</div>
                                  {plant.has_cuttings && (
                                    <span style={{ color: '#4BB34B', fontWeight: 500 }}>
                                      • Есть черенки
                                    </span>
                                  )}
                                </div>
                              }
                              onClick={async () => {
                                setSelectedPlant(plant);
                                setIsReadOnlyView(true);
                                setLogSearch('');
                                setLogTypeFilter('all');
                                await loadLogsForPlant(plant.id);
                              }}
                            >
                              <span style={{ fontWeight: 600 }}>
                                {plant.name} {plant.is_blooming ? '🌸' : ''}
                              </span>
                            </SimpleCell>
                          ))
                        )}
                      </Group>
                    )}
                    <div style={{ height: 60 }} />
                  </Panel>

                  {renderPlantDetailPanel(() => {
                    setSelectedPlant(null);
                  })}
                </View>
              )}

              <Tabbar>
                <TabbarItem
                  selected={activeStory === 'plants'}
                  onClick={() => {
                    setActiveStory('plants');
                    setActivePanel('list');
                    setSelectedPlant(null);
                  }}
                  text="Мои растения"
                >
                  <Sprout size={24} />
                </TabbarItem>
                <TabbarItem
                  selected={activeStory === 'calculator'}
                  onClick={() => setActiveStory('calculator')}
                  text="Калькулятор"
                >
                  <Calculator size={24} />
                </TabbarItem>
                <TabbarItem
                  selected={activeStory === 'club'}
                  onClick={() => {
                    setActiveStory('club');
                    setSelectedPlant(null);
                  }}
                  text="Клуб"
                >
                  <Users size={24} />
                </TabbarItem>
              </Tabbar>
            </SplitCol>
          </SplitLayout>
        </AppRoot>
      </AdaptivityProvider>
    </ConfigProvider>
  );
}

export default App;
