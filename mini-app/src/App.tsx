import React, { useState, useEffect, useMemo, useRef } from 'react';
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
  Camera,
  Bell,
  Archive,
  RotateCcw,
  Clock,
  Check,
  Image as ImageIcon,
  FileText,
} from 'lucide-react';
import { supabase } from './supabaseClient';

const VK_GROUP_ID = 235910323;
const VK_APP_ID = 54965338;
const BOT_API_URL = 'https://citrus-vk-club.onrender.com';

type EventType =
  | 'watering'
  | 'fertilizing'
  | 'spraying'
  | 'repotting'
  | 'blooming'
  | 'photo'
  | 'note';

type ReminderType = 'spray' | 'fertilize' | 'water';

interface ClubUser {
  vk_id: number;
  first_name: string;
  last_name: string;
  photo_url: string;
  is_public: boolean;
  notifications_enabled?: boolean;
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
  watering_interval?: number;
  fertilizing_interval?: number;
  pot_volume?: number | null;
  water_volume?: number | null;
  notes?: string;
  is_archived?: boolean;
}

interface CareLog {
  id: string;
  plant_id: string;
  user_id: number;
  type: EventType;
  text: string;
  photo_url?: string | null;
  event_date: string;
}

interface PlantReminder {
  id: number;
  plant_id: string;
  user_id: number;
  type: ReminderType;
  title: string;
  interval_days: number;
  remaining_runs: number | null;
  next_due_date: string;
  is_active: boolean;
}

const DEFAULT_PLANT_PHOTO =
  'https://images.unsplash.com/photo-1591857177580-dc82b9ac4e1e?w=600&q=80';

function getDaysNoun(days: number): string {
  const lastDigit = days % 10;
  const lastTwoDigits = days % 100;
  if (lastTwoDigits < 11 || lastTwoDigits > 14) {
    if (lastDigit === 1) return 'день';
    if (lastDigit >= 2 && lastDigit <= 4) return 'дня';
  }
  return 'дней';
}

function formatDaysAgo(isoDate: string | null | undefined, prefix = 'Поливали'): string {
  if (!isoDate) return prefix === 'Поливали' ? 'Ещё не поливали' : 'не проводилось';
  const diffDays = Math.floor((Date.now() - new Date(isoDate).getTime()) / 86400000);
  if (diffDays <= 0) return prefix ? `${prefix} сегодня` : 'сегодня';
  if (diffDays === 1) return prefix ? `${prefix} вчера` : 'вчера';
  if (diffDays > 30) return prefix ? `${prefix} >30 дней назад` : '>30 дней назад';
  const str = `${diffDays} ${getDaysNoun(diffDays)} назад`;
  return prefix ? `${prefix} ${str}` : str;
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

function addDaysToToday(days: number): string {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
}

// Сжатие фото с телефона перед отправкой в личный альбом ВК
function compressImageFile(file: File, maxSide = 1200, quality = 0.82): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Не удалось открыть выбранное фото'));
    };
    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;
        if (!width || !height) {
          throw new Error('Не удалось определить размер фото');
        }
        if (width > maxSide || height > maxSide) {
          if (width > height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Ошибка обработки изображения');
        }
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        if (!dataUrl || dataUrl === 'data:,' || dataUrl.length < 100) {
          throw new Error('Не удалось сжать фото в JPEG');
        }
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.src = objectUrl;
  });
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
  const [plantReminders, setPlantReminders] = useState<PlantReminder[]>([]);
  const [plantSearch, setPlantSearch] = useState('');
  const [plantFilter, setPlantFilter] = useState<'all' | 'dry' | 'blooming' | 'archived'>('all');

  const [detailTab, setDetailTab] = useState<'care' | 'journal' | 'photos'>('care');
  const [logSearch, setLogSearch] = useState('');
  const [logTypeFilter, setLogTypeFilter] = useState<'all' | EventType>('all');

  const [clubUsers, setClubUsers] = useState<ClubUser[]>([]);
  const [clubSearch, setClubSearch] = useState('');
  const [viewingUser, setViewingUser] = useState<ClubUser | null>(null);
  const [viewingUserPlants, setViewingUserPlants] = useState<Plant[]>([]);

  const [activeModal, setActiveModal] = useState<string | null>(null);
  const [snackbar, setSnackbar] = useState<React.ReactNode | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);

  // Поля добавления нового растения
  const [newPlantName, setNewPlantName] = useState('');
  const [newPlantSpecies, setNewPlantSpecies] = useState('');
  const [newPlantLocation, setNewPlantLocation] = useState('');
  const [newPlantPhoto, setNewPlantPhoto] = useState('');
  const [newPlantCuttings, setNewPlantCuttings] = useState(false);
  const [newPlantWaterInterval, setNewPlantWaterInterval] = useState<number>(7);
  const [newPlantPotVolume, setNewPlantPotVolume] = useState('');
  const [newPlantWaterVolume, setNewPlantWaterVolume] = useState('1');
  const [newPlantNotes, setNewPlantNotes] = useState('');

  // Поля редактирования растения
  const [editName, setEditName] = useState('');
  const [editSpecies, setEditSpecies] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editPhoto, setEditPhoto] = useState('');
  const [editCuttings, setEditCuttings] = useState(false);
  const [editWaterInterval, setEditWaterInterval] = useState<number>(7);
  const [editPotVolume, setEditPotVolume] = useState('');
  const [editWaterVolume, setEditWaterVolume] = useState('1');
  const [editNotes, setEditNotes] = useState('');

  // Поля новой записи в журнал
  const [newLogType, setNewLogType] = useState<EventType>('watering');
  const [newLogText, setNewLogText] = useState('');
  const [newLogPhoto, setNewLogPhoto] = useState('');
  const [newLogDate, setNewLogDate] = useState(() => new Date().toISOString().slice(0, 16));

  // Поля нового напоминания (обработки, подкормки, полив)
  const [remType, setRemType] = useState<ReminderType>('spray');
  const [remTitle, setRemTitle] = useState('');
  const [remInterval, setRemInterval] = useState('5');
  const [remCourseRuns, setRemCourseRuns] = useState<string>('3');

  // Калькулятор удобрений
  const [calcName, setCalcName] = useState('');
  const [packDose, setPackDose] = useState('2');
  const [packUnit, setPackUnit] = useState<'мл' | 'г'>('мл');
  const [packWaterLiters, setPackWaterLiters] = useState('1');
  const [myWaterAmount, setMyWaterAmount] = useState('1');
  const [myWaterUnit, setMyWaterUnit] = useState<'мл' | 'л'>('л');
  const [selectedPlantsForCalc, setSelectedPlantsForCalc] = useState<string[]>([]);

  // Скрытые input[type=file] для выбора фото из галереи телефона
  const addPlantFileRef = useRef<HTMLInputElement | null>(null);
  const editPlantFileRef = useRef<HTMLInputElement | null>(null);
  const quickPhotoFileRef = useRef<HTMLInputElement | null>(null);
  const logPhotoFileRef = useRef<HTMLInputElement | null>(null);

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

  // Вызов VK API с IP-адреса телефона через VK Bridge
  const callVkApiFromClient = async <T = any>(
    method: string,
    params: Record<string, string | number>
  ): Promise<T> => {
    const stringParams: Record<string, string> = { v: '5.199' };
    for (const [key, val] of Object.entries(params)) {
      stringParams[key] = String(val);
    }
    try {
      const res: any = await bridge.send('VKWebAppCallAPIMethod', {
        method,
        params: stringParams,
      });
      return res.response as T;
    } catch (err: any) {
      const msg =
        err?.error_data?.error_reason?.error_msg ||
        err?.error_data?.error_msg ||
        err?.message ||
        `Ошибка VK API (${method})`;
      throw new Error(msg);
    }
  };

  // Загрузка выбранного файла из галереи в личный закрытый альбом «Цитрусинчик» пользователя ВК
  const uploadFileToPersonalVkAlbum = async (
    file: File,
    caption = ''
  ): Promise<string | null> => {
    try {
      setUploadingPhoto(true);
      const compressedBase64 = await compressImageFile(file);

      const urlParams = new URLSearchParams(window.location.search);
      const appId = Number(urlParams.get('vk_app_id')) || VK_APP_ID;

      const tokenRes = await bridge.send('VKWebAppGetAuthToken', {
        app_id: appId,
        scope: 'photos',
      });

      const userToken = tokenRes?.access_token;
      if (!userToken) {
        showToast('Не выдано разрешение на сохранение фото в альбом ВК');
        return null;
      }

      // 1. Ищем личный альбом «Цитрусинчик» с IP пользователя
      const albums = await callVkApiFromClient<{
        items?: Array<{ id: number; title: string }>;
      }>('photos.getAlbums', { access_token: userToken });

      let album = (albums.items || []).find((a) => a.title === 'Цитрусинчик');

      // 2. Если альбома ещё нет — создаём закрытый («Только я»)
      if (!album) {
        album = await callVkApiFromClient<{ id: number; title: string }>(
          'photos.createAlbum',
          {
            access_token: userToken,
            title: 'Цитрусинчик',
            description: 'Фотографии растений из дневника цитрусовода',
            privacy_view: 'only_me',
            privacy_comment: 'only_me',
          }
        );
      }

      // 3. Получаем адрес сервера загрузки
      const uploadServer = await callVkApiFromClient<{ upload_url: string }>(
        'photos.getUploadServer',
        {
          access_token: userToken,
          album_id: album.id,
        }
      );

      // 4. Отправляем файл на upload_url через наш сервер (чтобы обойти CORS)
      const uploadResponse = await fetch(`${BOT_API_URL}/api/upload-vk-photo`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          upload_url: uploadServer.upload_url,
          image_base64: compressedBase64,
        }),
      });

      const uploadResult = await uploadResponse.json();
      if (
        !uploadResponse.ok ||
        !uploadResult.photos_list ||
        uploadResult.photos_list === '[]'
      ) {
        throw new Error(
          uploadResult.error || 'Сервер ВК не принял файл изображения'
        );
      }

      // 5. Сохраняем фото в альбоме с IP пользователя
      const saved = await callVkApiFromClient<
        Array<{ sizes?: Array<{ url: string; width: number; height: number }> }>
      >('photos.save', {
        access_token: userToken,
        album_id: album.id,
        server: uploadResult.server,
        photos_list: uploadResult.photos_list,
        hash: uploadResult.hash,
        caption: caption.slice(0, 200),
      });

      const photo = saved[0];
      const bestSize = (photo?.sizes || []).sort(
        (a, b) => b.width * b.height - a.width * a.height
      )[0];

      if (!bestSize?.url) {
        throw new Error('Не удалось получить ссылку на сохранённое фото');
      }

      return bestSize.url;
    } catch (err: any) {
      console.error('Upload error:', err);
      showToast(err?.message || 'Не удалось загрузить фото');
      return null;
    } finally {
      setUploadingPhoto(false);
    }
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
        vkUser = await Promise.race([
          bridge.send('VKWebAppGetUserInfo'),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('VK Bridge timeout')), 2500)
          ),
        ]);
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

        const currentUser: ClubUser = savedUser || {
          ...userPayload,
          is_public: true,
          notifications_enabled: false,
        };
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

  const loadLogsAndRemindersForPlant = async (plantId: string) => {
    const [{ data: logs }, { data: rems }] = await Promise.all([
      supabase
        .from('care_logs')
        .select('*')
        .eq('plant_id', plantId)
        .order('event_date', { ascending: false }),
      supabase
        .from('plant_reminders')
        .select('*')
        .eq('plant_id', plantId)
        .eq('is_active', true)
        .order('next_due_date', { ascending: true }),
    ]);
    setPlantLogs(logs || []);
    setPlantReminders(rems || []);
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
      .eq('is_archived', false)
      .order('created_at', { ascending: false });

    setViewingUser(user);
    setViewingUserPlants(plants || []);
    setActiveStory('club');
  };

  // Включение / выключение фоновых push-уведомлений ВК
  const handleTogglePushNotifications = async () => {
    if (!me) return;
    if (!me.notifications_enabled) {
      try {
        const res = await bridge.send('VKWebAppAllowNotifications');
        if (res?.result) {
          await supabase
            .from('users')
            .update({ notifications_enabled: true })
            .eq('vk_id', me.vk_id);
          setMe({ ...me, notifications_enabled: true });
          showToast('Push-уведомления включены! Будем напоминать в 10:00 МСК');
        }
      } catch {
        showToast('Разрешите уведомления в настройках мини-приложения ВК');
      }
    } else {
      await supabase
        .from('users')
        .update({ notifications_enabled: false })
        .eq('vk_id', me.vk_id);
      setMe({ ...me, notifications_enabled: false });
      showToast('Push-уведомления отключены');
    }
  };

  const handleQuickWater = async (
    e: React.MouseEvent | null,
    plant: Plant
  ) => {
    if (e) e.stopPropagation();
    if (!me) return;
    const now = new Date().toISOString();

    const { data: inserted } = await supabase
      .from('care_logs')
      .insert({
        plant_id: plant.id,
        user_id: me.vk_id,
        type: 'watering',
        text: 'Полив',
        event_date: now,
      })
      .select()
      .single();

    await supabase
      .from('plants')
      .update({ last_watered_at: now })
      .eq('id', plant.id);

    setMyPlants((prev) =>
      prev.map((p) => (p.id === plant.id ? { ...p, last_watered_at: now } : p))
    );
    if (selectedPlant?.id === plant.id) {
      setSelectedPlant({ ...selectedPlant, last_watered_at: now });
      if (inserted) setPlantLogs((prev) => [inserted, ...prev]);
    }
    showToast(`Отмечен полив: ${plant.name}`);
  };

    const handleAddPlant = async () => {
    if (!newPlantName.trim()) {
      showToast('Введите название или сорт растения');
      return;
    }
    if (!me) {
      showToast('Ошибка профиля пользователя, перезагрузите приложение');
      return;
    }

    const photoToSave = newPlantPhoto.trim() || DEFAULT_PLANT_PHOTO;
    const waterVol = parseFloat(newPlantWaterVolume.replace(',', '.')) || 1;
    const potVol = newPlantPotVolume
      ? parseFloat(newPlantPotVolume.replace(',', '.'))
      : null;

    const { data, error } = await supabase
      .from('plants')
      .insert({
        user_id: me.vk_id,
        name: newPlantName.trim(),
        species: newPlantSpecies.trim() || 'Цитрус',
        location: newPlantLocation.trim(),
        photo_url: photoToSave,
        has_cuttings: newPlantCuttings,
        watering_interval: Number(newPlantWaterInterval),
        pot_volume: potVol,
        water_volume: waterVol,
        notes: newPlantNotes.trim(),
        is_archived: false,
      })
      .select()
      .single();

    if (error || !data) {
      console.error('Ошибка добавления растения:', error);
      showToast(`Ошибка базы: ${error?.message || 'не удалось сохранить'}`);
      return;
    }

    setMyPlants((prev) => [data, ...prev]);

    if (newPlantPhoto.trim()) {
      await supabase.from('care_logs').insert({
        plant_id: data.id,
        user_id: me.vk_id,
        type: 'photo',
        text: 'Первое фото растения',
        photo_url: newPlantPhoto.trim(),
        event_date: new Date().toISOString(),
      });
    }

    setNewPlantName('');
    setNewPlantSpecies('');
    setNewPlantLocation('');
    setNewPlantPhoto('');
    setNewPlantCuttings(false);
    setNewPlantWaterInterval(7);
    setNewPlantPotVolume('');
    setNewPlantWaterVolume('1');
    setNewPlantNotes('');
    setActiveModal(null);
    showToast('Растение добавлено');
  };
  const openEditPlantModal = (plant: Plant) => {
    setEditName(plant.name);
    setEditSpecies(plant.species || '');
    setEditLocation(plant.location || '');
    setEditPhoto(plant.photo_url || '');
    setEditCuttings(Boolean(plant.has_cuttings));
    setEditWaterInterval(plant.watering_interval ?? 7);
    setEditPotVolume(plant.pot_volume ? String(plant.pot_volume) : '');
    setEditWaterVolume(plant.water_volume ? String(plant.water_volume) : '1');
    setEditNotes(plant.notes || '');
    setActiveModal('edit-plant');
  };

  const handleSavePlantEdit = async () => {
    if (!selectedPlant || !editName.trim() || !me) return;
    const potVol = editPotVolume
      ? parseFloat(editPotVolume.replace(',', '.'))
      : null;
    const waterVol = parseFloat(editWaterVolume.replace(',', '.')) || 1;
    const nextPhoto = editPhoto.trim() || DEFAULT_PLANT_PHOTO;
    const photoChanged = nextPhoto !== selectedPlant.photo_url && editPhoto.trim() !== '';

    const updates: Partial<Plant> = {
      name: editName.trim(),
      species: editSpecies.trim() || 'Цитрус',
      location: editLocation.trim(),
      photo_url: nextPhoto,
      has_cuttings: editCuttings,
      watering_interval: Number(editWaterInterval),
      pot_volume: potVol,
      water_volume: waterVol,
      notes: editNotes.trim(),
    };

    const { error } = await supabase
      .from('plants')
      .update(updates)
      .eq('id', selectedPlant.id);

    if (error) {
      showToast('Ошибка сохранения изменений');
      return;
    }

    if (photoChanged) {
      const { data: photoLog } = await supabase
        .from('care_logs')
        .insert({
          plant_id: selectedPlant.id,
          user_id: me.vk_id,
          type: 'photo',
          text: 'Обновлено фото растения',
          photo_url: nextPhoto,
          event_date: new Date().toISOString(),
        })
        .select()
        .single();
      if (photoLog) setPlantLogs((prev) => [photoLog, ...prev]);
    }

    const updatedPlant = { ...selectedPlant, ...updates };
    setSelectedPlant(updatedPlant);
    setMyPlants((prev) =>
      prev.map((p) => (p.id === selectedPlant.id ? updatedPlant : p))
    );
    setActiveModal(null);
    showToast('Карточка обновлена');
  };

  const handleToggleArchive = async (plant: Plant, archive: boolean) => {
    const confirmMsg = archive
      ? `Убрать «${plant.name}» в личный архив? Его сможете видеть только вы.`
      : `Восстановить «${plant.name}» в основной список?`;
    if (!window.confirm(confirmMsg)) return;

    const { error } = await supabase
      .from('plants')
      .update({ is_archived: archive })
      .eq('id', plant.id);

    if (error) {
      showToast('Не удалось обновить статус архива');
      return;
    }

    setMyPlants((prev) =>
      prev.map((p) => (p.id === plant.id ? { ...p, is_archived: archive } : p))
    );
    setSelectedPlant(null);
    setActivePanel('list');
    showToast(archive ? 'Убрано в личный архив' : 'Восстановлено из архива');
  };

  // Быстрая загрузка нового фото прямо из карточки растения
  const handleQuickPhotoUpload = async (file: File) => {
    if (!selectedPlant || !me) return;
    const url = await uploadFileToPersonalVkAlbum(file, selectedPlant.name);
    if (!url) return;

    const now = new Date().toISOString();
    await supabase
      .from('plants')
      .update({ photo_url: url })
      .eq('id', selectedPlant.id);

    const { data: inserted } = await supabase
      .from('care_logs')
      .insert({
        plant_id: selectedPlant.id,
        user_id: me.vk_id,
        type: 'photo',
        text: 'Новое фото',
        photo_url: url,
        event_date: now,
      })
      .select()
      .single();

    const updated = { ...selectedPlant, photo_url: url };
    setSelectedPlant(updated);
    setMyPlants((prev) =>
      prev.map((p) => (p.id === selectedPlant.id ? updated : p))
    );
    if (inserted) setPlantLogs((prev) => [inserted, ...prev]);
    showToast('Фото сохранено в ваш альбом ВК и карточку');
  };

  const handleAddLog = async () => {
    if (!selectedPlant || !me) return;
    const defaultTitles: Record<EventType, string> = {
      watering: 'Полив',
      fertilizing: 'Удобрение / подкормка',
      spraying: 'Обработка / опрыскивание',
      repotting: 'Пересадка',
      blooming: 'Начало цветения',
      photo: 'Фотография',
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
        photo_url: newLogPhoto.trim() || null,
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
    if (newLogPhoto.trim()) updates.photo_url = newLogPhoto.trim();

    if (Object.keys(updates).length > 0) {
      await supabase.from('plants').update(updates).eq('id', selectedPlant.id);
      setSelectedPlant((prev) => (prev ? { ...prev, ...updates } : null));
      setMyPlants((prev) =>
        prev.map((p) => (p.id === selectedPlant.id ? { ...p, ...updates } : p))
      );
    }

    setNewLogText('');
    setNewLogPhoto('');
    setActiveModal(null);
    showToast('Запись добавлена в журнал');
  };

  const handleDeleteLog = async (logId: string) => {
    await supabase.from('care_logs').delete().eq('id', logId);
    setPlantLogs((prev) => prev.filter((l) => l.id !== logId));
    showToast('Запись удалена');
  };

  // Добавление напоминания (обработки, подкормки, полив)
  const handleAddReminder = async () => {
    if (!selectedPlant || !me) return;
    const interval = Math.max(1, parseInt(remInterval, 10) || 7);
    const runs = remCourseRuns ? Math.max(1, parseInt(remCourseRuns, 10)) : null;

    const defaultTitleMap: Record<ReminderType, string> = {
      spray: 'Обработка от вредителей',
      fertilize: 'Подкормка удобрением',
      water: 'Полив растения',
    };

    const title = remTitle.trim() || defaultTitleMap[remType];
    const nextDue = addDaysToToday(interval);

    const { data, error } = await supabase
      .from('plant_reminders')
      .insert({
        plant_id: selectedPlant.id,
        user_id: me.vk_id,
        type: remType,
        title,
        interval_days: interval,
        remaining_runs: runs,
        next_due_date: nextDue,
        is_active: true,
      })
      .select()
      .single();

    if (error) {
      showToast('Не удалось создать напоминание');
      return;
    }

    if (data) setPlantReminders((prev) => [...prev, data]);
    setRemTitle('');
    setActiveModal(null);

    if (!me.notifications_enabled) {
      showToast('Напоминание добавлено! Включите 🔔 в шапке для пушей на телефон');
    } else {
      showToast(`Напоминание через ${interval} дн. создано`);
    }
  };

  // Отметка выполнения напоминания (с авто-сдвигом даты или завершением курса обработок)
  const handleCompleteReminder = async (rem: PlantReminder) => {
    if (!selectedPlant || !me) return;
    const now = new Date().toISOString();
    const logTypeMap: Record<ReminderType, EventType> = {
      spray: 'spraying',
      fertilize: 'fertilizing',
      water: 'watering',
    };

    const { data: logRow } = await supabase
      .from('care_logs')
      .insert({
        plant_id: selectedPlant.id,
        user_id: me.vk_id,
        type: logTypeMap[rem.type],
        text: `${rem.title} (по напоминанию)`,
        event_date: now,
      })
      .select()
      .single();

    if (logRow) setPlantLogs((prev) => [logRow, ...prev]);

    if (rem.type === 'water') {
      await supabase
        .from('plants')
        .update({ last_watered_at: now })
        .eq('id', selectedPlant.id);
      setSelectedPlant({ ...selectedPlant, last_watered_at: now });
      setMyPlants((prev) =>
        prev.map((p) =>
          p.id === selectedPlant.id ? { ...p, last_watered_at: now } : p
        )
      );
    }

    if (rem.remaining_runs !== null && rem.remaining_runs <= 1) {
      await supabase
        .from('plant_reminders')
        .update({ is_active: false, remaining_runs: 0 })
        .eq('id', rem.id);
      setPlantReminders((prev) => prev.filter((r) => r.id !== rem.id));
      showToast('Курс обработок завершён и записан в журнал!');
    } else {
      const nextDate = addDaysToToday(rem.interval_days);
      const nextRuns =
        rem.remaining_runs !== null ? rem.remaining_runs - 1 : null;
      await supabase
        .from('plant_reminders')
        .update({ next_due_date: nextDate, remaining_runs: nextRuns })
        .eq('id', rem.id);
      setPlantReminders((prev) =>
        prev.map((r) =>
          r.id === rem.id
            ? { ...r, next_due_date: nextDate, remaining_runs: nextRuns }
            : r
        )
      );
      showToast(`Выполнено! Следующее напоминание: ${nextDate}`);
    }
  };

  const handleDeleteReminder = async (remId: number) => {
    await supabase.from('plant_reminders').delete().eq('id', remId);
    setPlantReminders((prev) => prev.filter((r) => r.id !== remId));
    showToast('Напоминание удалено');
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

  // Открытие калькулятора напрямую из карточки растения
  const openCalculatorForPlant = (plant: Plant) => {
    const vol = plant.water_volume && plant.water_volume > 0 ? plant.water_volume : 1;
    if (vol < 1) {
      setMyWaterAmount(String(Math.round(vol * 1000)));
      setMyWaterUnit('мл');
    } else {
      setMyWaterAmount(String(vol));
      setMyWaterUnit('л');
    }
    setSelectedPlantsForCalc([plant.id]);
    setActiveStory('calculator');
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
    const text = `Удобрение: ${prepTitle} (${calcResult} ${packUnit} на ${myWaterAmount} ${myWaterUnit})`;

    const rows = selectedPlantsForCalc.map((pid) => ({
      plant_id: pid,
      user_id: me.vk_id,
      type: 'fertilizing' as EventType,
      text,
      event_date: now,
    }));

    const { data: inserted } = await supabase
      .from('care_logs')
      .insert(rows)
      .select();

    if (inserted && selectedPlant) {
      const forCurrent = inserted.filter((r) => r.plant_id === selectedPlant.id);
      if (forCurrent.length > 0) {
        setPlantLogs((prev) => [...forCurrent, ...prev]);
      }
    }

    setSelectedPlantsForCalc([]);
    setActiveModal(null);
    showToast(`Записано в журнал (${rows.length} раст.)`);
  };

  const activeNonArchivedPlants = useMemo(
    () => myPlants.filter((p) => !p.is_archived),
    [myPlants]
  );

  const archivedPlants = useMemo(
    () => myPlants.filter((p) => Boolean(p.is_archived)),
    [myPlants]
  );

  const dryPlantsCount = useMemo(() => {
    return activeNonArchivedPlants.filter((p) => {
      const interval = p.watering_interval ?? 7;
      if (interval <= 0) return false;
      if (!p.last_watered_at) return true;
      return (Date.now() - new Date(p.last_watered_at).getTime()) / 86400000 >= interval;
    }).length;
  }, [activeNonArchivedPlants]);

  const filteredPlants = useMemo(() => {
    return myPlants.filter((p) => {
      const isArchived = Boolean(p.is_archived);
      if (plantFilter === 'archived') {
        if (!isArchived) return false;
      } else {
        if (isArchived) return false;
      }

      const matchesSearch =
        p.name.toLowerCase().includes(plantSearch.toLowerCase()) ||
        p.location.toLowerCase().includes(plantSearch.toLowerCase()) ||
        p.species.toLowerCase().includes(plantSearch.toLowerCase());
      if (!matchesSearch) return false;

      if (plantFilter === 'blooming') return p.is_blooming;
      if (plantFilter === 'dry') {
        const interval = p.watering_interval ?? 7;
        if (interval <= 0) return false;
        if (!p.last_watered_at) return true;
        return (Date.now() - new Date(p.last_watered_at).getTime()) / 86400000 >= interval;
      }
      return true;
    });
  }, [myPlants, plantSearch, plantFilter]);

  const filteredLogs = useMemo(() => {
    return plantLogs
      .filter((l) => (logTypeFilter === 'all' ? true : l.type === logTypeFilter))
      .filter((l) => l.text.toLowerCase().includes(logSearch.toLowerCase()));
  }, [plantLogs, logTypeFilter, logSearch]);

  const allPlantPhotos = useMemo(() => {
    const urls: string[] = [];
    if (selectedPlant?.photo_url && selectedPlant.photo_url !== DEFAULT_PLANT_PHOTO) {
      urls.push(selectedPlant.photo_url);
    }
    for (const l of plantLogs) {
      if (l.photo_url && !urls.includes(l.photo_url)) {
        urls.push(l.photo_url);
      }
    }
    if (urls.length === 0 && selectedPlant?.photo_url) {
      urls.push(selectedPlant.photo_url);
    }
    return urls;
  }, [selectedPlant, plantLogs]);

  const openFullScreenPhoto = (startIndex = 0) => {
    if (allPlantPhotos.length === 0) return;
    bridge
      .send('VKWebAppShowImages', {
        images: allPlantPhotos,
        start_index: startIndex,
      })
      .catch(() => {
        window.open(allPlantPhotos[startIndex], '_blank');
      });
  };

  const filteredClubUsers = useMemo(() => {
    return clubUsers.filter((u) =>
      `${u.first_name} ${u.last_name}`.toLowerCase().includes(clubSearch.toLowerCase())
    );
  }, [clubUsers, clubSearch]);

  const renderLogIcon = (type: EventType) => {
    const map: Record<EventType, { bg: string; icon: React.ReactNode }> = {
      watering: { bg: '#E8F4FD', icon: <Droplets size={20} color="#2D81E0" /> },
      fertilizing: { bg: '#FEF3C7', icon: <Sprout size={20} color="#D97706" /> },
      spraying: { bg: '#F3E8FD', icon: <SprayCan size={20} color="#8B5CF6" /> },
      repotting: { bg: '#ECFDF5', icon: <Archive size={20} color="#059669" /> },
      blooming: { bg: '#FCE7F3', icon: <Flower2 size={20} color="#EC4899" /> },
      photo: { bg: '#E0F2FE', icon: <Camera size={20} color="#0284C7" /> },
      note: { bg: '#F3F4F6', icon: <FileText size={20} color="#4B5563" /> },
    };
    const item = map[type] || map.note;
    return (
      <div
        style={{
          width: 42,
          height: 42,
          borderRadius: '50%',
          backgroundColor: item.bg,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {item.icon}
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
      {/* Добавление растения */}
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
              placeholder="Например: Кумкват Обовато"
              value={newPlantName}
              onChange={(e) => setNewPlantName(e.target.value)}
            />
          </FormItem>
          <FormItem top="Вид / Подвой">
            <Input
              placeholder="Лимон, Кумкват на цитранже..."
              value={newPlantSpecies}
              onChange={(e) => setNewPlantSpecies(e.target.value)}
            />
          </FormItem>
          <FormItem top="Местоположение">
            <Input
              placeholder="Спальня, Лоджия, Подоконник"
              value={newPlantLocation}
              onChange={(e) => setNewPlantLocation(e.target.value)}
            />
          </FormItem>
          <FormItem top="Фото из галереи (сохранится в ваш закрытый альбом ВК)">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button
                mode="secondary"
                before={<Camera size={16} />}
                loading={uploadingPhoto}
                onClick={() => addPlantFileRef.current?.click()}
              >
                {newPlantPhoto ? 'Заменить фото' : 'Выбрать из галереи'}
              </Button>
              {newPlantPhoto && (
                <img
                  src={newPlantPhoto}
                  alt="preview"
                  style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover' }}
                />
              )}
            </div>
          </FormItem>
          <FormItem top="Интервал полива (дней)">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {[
                { label: 'По просушке', val: 0 },
                { label: '3 дн.', val: 3 },
                { label: '5 дн.', val: 5 },
                { label: '7 дн.', val: 7 },
                { label: '10 дн.', val: 10 },
                { label: '14 дн.', val: 14 },
              ].map((opt) => (
                <Button
                  key={opt.val}
                  size="s"
                  mode={newPlantWaterInterval === opt.val ? 'primary' : 'secondary'}
                  onClick={() => setNewPlantWaterInterval(opt.val)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            {newPlantWaterInterval > 0 && (
              <Input
                type="number"
                value={String(newPlantWaterInterval)}
                onChange={(e) =>
                  setNewPlantWaterInterval(Math.max(1, parseInt(e.target.value, 10) || 1))
                }
              />
            )}
          </FormItem>
          <Div style={{ display: 'flex', gap: 10, paddingTop: 0 }}>
            <div style={{ flex: 1 }}>
              <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                Горшок (л)
              </Caption>
              <Input
                type="number"
                placeholder="8"
                value={newPlantPotVolume}
                onChange={(e) => setNewPlantPotVolume(e.target.value)}
              />
            </div>
            <div style={{ flex: 1 }}>
              <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                Воды на полив (л)
              </Caption>
              <Input
                type="number"
                placeholder="1.5"
                value={newPlantWaterVolume}
                onChange={(e) => setNewPlantWaterVolume(e.target.value)}
              />
            </div>
          </Div>
          <FormItem top="Заметки об уходе">
            <Textarea
              placeholder="Подвой, грунт, особенности полива..."
              value={newPlantNotes}
              onChange={(e) => setNewPlantNotes(e.target.value)}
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

      {/* Редактирование карточки растения */}
      <ModalPage
        id="edit-plant"
        onClose={() => setActiveModal(null)}
        header={
          <ModalPageHeader
            before={<PanelHeaderClose onClick={() => setActiveModal(null)} />}
            after={<PanelHeaderSubmit onClick={handleSavePlantEdit} />}
          >
            Редактировать
          </ModalPageHeader>
        }
      >
        <Group>
          <FormItem top="Название / Сорт *">
            <Input
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
            />
          </FormItem>
          <FormItem top="Вид / Подвой">
            <Input
              value={editSpecies}
              onChange={(e) => setEditSpecies(e.target.value)}
            />
          </FormItem>
          <FormItem top="Местоположение">
            <Input
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
            />
          </FormItem>
          <FormItem top="Обновить главное фото">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button
                mode="secondary"
                before={<Camera size={16} />}
                loading={uploadingPhoto}
                onClick={() => editPlantFileRef.current?.click()}
              >
                Выбрать новое фото
              </Button>
              {editPhoto && (
                <img
                  src={editPhoto}
                  alt="preview"
                  style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover' }}
                />
              )}
            </div>
          </FormItem>
          <FormItem top="Интервал полива (дней)">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {[
                { label: 'По просушке', val: 0 },
                { label: '3 дн.', val: 3 },
                { label: '5 дн.', val: 5 },
                { label: '7 дн.', val: 7 },
                { label: '10 дн.', val: 10 },
                { label: '14 дн.', val: 14 },
              ].map((opt) => (
                <Button
                  key={opt.val}
                  size="s"
                  mode={editWaterInterval === opt.val ? 'primary' : 'secondary'}
                  onClick={() => setEditWaterInterval(opt.val)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
            {editWaterInterval > 0 && (
              <Input
                type="number"
                value={String(editWaterInterval)}
                onChange={(e) =>
                  setEditWaterInterval(Math.max(1, parseInt(e.target.value, 10) || 1))
                }
              />
            )}
          </FormItem>
          <Div style={{ display: 'flex', gap: 10, paddingTop: 0 }}>
            <div style={{ flex: 1 }}>
              <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                Горшок (л)
              </Caption>
              <Input
                type="number"
                value={editPotVolume}
                onChange={(e) => setEditPotVolume(e.target.value)}
              />
            </div>
            <div style={{ flex: 1 }}>
              <Caption level="1" style={{ marginBottom: 6, color: '#6D7885' }}>
                Воды на полив (л)
              </Caption>
              <Input
                type="number"
                value={editWaterVolume}
                onChange={(e) => setEditWaterVolume(e.target.value)}
              />
            </div>
          </Div>
          <FormItem top="Заметки">
            <Textarea
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
            />
          </FormItem>
          <Checkbox
            checked={editCuttings}
            onChange={(e) => setEditCuttings(e.target.checked)}
          >
            Есть черенки на обмен / продажу
          </Checkbox>
        </Group>
      </ModalPage>

      {/* Запись в журнал */}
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
                { label: '🧪 Удобрение / подкормка', value: 'fertilizing' },
                { label: '🧴 Обработка / опрыскивание', value: 'spraying' },
                { label: '🪴 Пересадка', value: 'repotting' },
                { label: '🌸 Начало цветения', value: 'blooming' },
                { label: '📷 Фотография', value: 'photo' },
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
              placeholder="Например: Фитоверм 2 мл/л или Плантафол 5.15.45"
              value={newLogText}
              onChange={(e) => setNewLogText(e.target.value)}
            />
          </FormItem>
          <FormItem top="Прикрепить фото (необязательно)">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Button
                mode="secondary"
                before={<Camera size={16} />}
                loading={uploadingPhoto}
                onClick={() => logPhotoFileRef.current?.click()}
              >
                {newLogPhoto ? 'Фото прикреплено' : 'Добавить фото'}
              </Button>
              {newLogPhoto && (
                <img
                  src={newLogPhoto}
                  alt="log"
                  style={{ width: 40, height: 40, borderRadius: 8, objectFit: 'cover' }}
                />
              )}
            </div>
          </FormItem>
        </Group>
      </ModalPage>

      {/* Создание напоминания (обработки, подкормки, полив) */}
      <ModalPage
        id="add-reminder"
        onClose={() => setActiveModal(null)}
        header={
          <ModalPageHeader
            before={<PanelHeaderClose onClick={() => setActiveModal(null)} />}
            after={<PanelHeaderSubmit onClick={handleAddReminder} />}
          >
            Новое напоминание
          </ModalPageHeader>
        }
      >
        <Group>
          <FormItem top="Категория">
            <Select
              value={remType}
              onChange={(e) => setRemType(e.target.value as ReminderType)}
              options={[
                { label: '🧴 Обработка от вредителей / болезней', value: 'spray' },
                { label: '🧪 Подкормка удобрением', value: 'fertilize' },
                { label: '💧 Полив', value: 'water' },
              ]}
            />
          </FormItem>
          <FormItem top="Препарат или название">
            <Input
              placeholder="Например: Обработка Фитовермом или Осмокот"
              value={remTitle}
              onChange={(e) => setRemTitle(e.target.value)}
            />
          </FormItem>
          <FormItem top="Повторять каждые (дней)">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {['3', '5', '7', '10', '14'].map((d) => (
                <Button
                  key={d}
                  size="s"
                  mode={remInterval === d ? 'primary' : 'secondary'}
                  onClick={() => setRemInterval(d)}
                >
                  {d} дн.
                </Button>
              ))}
            </div>
            <Input
              type="number"
              value={remInterval}
              onChange={(e) => setRemInterval(e.target.value)}
            />
          </FormItem>
          <FormItem top="Режим повтора">
            <Select
              value={remCourseRuns}
              onChange={(e) => setRemCourseRuns(e.target.value)}
              options={[
                { label: 'Курс из 2 обработок', value: '2' },
                { label: 'Курс из 3 обработок', value: '3' },
                { label: 'Курс из 4 обработок', value: '4' },
                { label: 'Повторять постоянно', value: '' },
              ]}
            />
          </FormItem>
        </Group>
      </ModalPage>

      {/* Выбор растений для записи расчёта из калькулятора */}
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
          {activeNonArchivedPlants.map((plant) => (
            <Checkbox
              key={plant.id}
              checked={selectedPlantsForCalc.includes(plant.id)}
              onChange={(e) => {
                if (e.target.checked) {
                  setSelectedPlantsForCalc((prev) => [...prev, plant.id]);
                } else {
                  setSelectedPlantsForCalc((prev) =>
                    prev.filter((id) => id !== plant.id)
                  );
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

  const renderPlantDetailPanel = (onBack: () => void) => {
    const lastFert = plantLogs.find((l) => l.type === 'fertilizing');
    const lastSpray = plantLogs.find((l) => l.type === 'spraying');
    const lastRepot = plantLogs.find((l) => l.type === 'repotting');
    const lastPhotoLog = plantLogs.find((l) => l.type === 'photo');

    return (
      <Panel id="detail">
        <PanelHeader
          before={<PanelHeaderBack onClick={onBack} />}
          after={
            !isReadOnlyView &&
            selectedPlant && (
              <Button
                size="s"
                mode="tertiary"
                before={<PenLine size={18} />}
                onClick={() => openEditPlantModal(selectedPlant)}
              />
            )
          }
        >
          {selectedPlant?.name || 'Растение'}
        </PanelHeader>

        {selectedPlant && (
          <>
            <Group>
              {/* Большое кликабельное фото на всю ширину карточки */}
              <Div style={{ paddingBottom: 8 }}>
                <div
                  onClick={() => openFullScreenPhoto(0)}
                  style={{
                    position: 'relative',
                    width: '100%',
                    height: 220,
                    borderRadius: 14,
                    overflow: 'hidden',
                    cursor: 'pointer',
                    backgroundColor: '#F2F3F5',
                  }}
                >
                  <img
                    src={selectedPlant.photo_url || DEFAULT_PLANT_PHOTO}
                    alt={selectedPlant.name}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                  {!isReadOnlyView && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        quickPhotoFileRef.current?.click();
                      }}
                      style={{
                        position: 'absolute',
                        right: 12,
                        bottom: 12,
                        backgroundColor: 'rgba(0, 0, 0, 0.65)',
                        color: '#fff',
                        padding: '6px 12px',
                        borderRadius: 20,
                        fontSize: 13,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                      }}
                    >
                      <Camera size={15} />
                      {uploadingPhoto ? 'Загрузка...' : 'Обновить фото'}
                    </div>
                  )}
                </div>

                <div style={{ marginTop: 12 }}>
                  <Title level="2" weight="2">
                    {selectedPlant.name}
                  </Title>
                  <Text style={{ color: '#818C99', marginTop: 2 }}>
                    {selectedPlant.species}
                    {selectedPlant.location ? ` • ${selectedPlant.location}` : ''}
                    {selectedPlant.pot_volume ? ` • Горшок ${selectedPlant.pot_volume} л` : ''}
                  </Text>
                  <Caption level="1" style={{ color: '#6D7885', marginTop: 4 }}>
                    {(selectedPlant.watering_interval ?? 7) > 0
                      ? `График полива: раз в ${selectedPlant.watering_interval ?? 7} дн.`
                      : 'График полива: по просушке грунта'}
                    {selectedPlant.water_volume ? ` • ~${selectedPlant.water_volume} л на полив` : ''}
                  </Caption>
                  {selectedPlant.has_cuttings && (
                    <div style={{ marginTop: 6 }}>
                      <Badge mode="prominent">Есть черенки</Badge>
                    </div>
                  )}

                  {!isReadOnlyView && (
                    <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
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
                  selected={detailTab === 'care'}
                  onClick={() => setDetailTab('care')}
                >
                  Забота
                </TabsItem>
                <TabsItem
                  selected={detailTab === 'journal'}
                  onClick={() => setDetailTab('journal')}
                >
                  Журнал
                </TabsItem>
                <TabsItem
                  selected={detailTab === 'photos'}
                  onClick={() => setDetailTab('photos')}
                >
                  Фото ({allPlantPhotos.length})
                </TabsItem>
              </Tabs>
            </Group>

            {/* ВКЛАДКА 1: ЗАБОТА */}
            {detailTab === 'care' && (
              <>
                <Group>
                  <Div>
                    <Card mode="tint" style={{ padding: 14 }}>
                      <Text style={{ marginBottom: 4 }}>
                        <b>Полив:</b> {formatDaysAgo(selectedPlant.last_watered_at, '')}
                      </Text>
                      <Text style={{ marginBottom: 4 }}>
                        <b>Удобрение:</b> {formatDaysAgo(lastFert?.event_date, '')}
                      </Text>
                      <Text style={{ marginBottom: 4 }}>
                        <b>Обработка:</b> {formatDaysAgo(lastSpray?.event_date, '')}
                      </Text>
                      <Text style={{ marginBottom: 4 }}>
                        <b>Пересадка:</b> {formatDaysAgo(lastRepot?.event_date, '')}
                      </Text>
                      <Text>
                        <b>Фото:</b> {formatDaysAgo(lastPhotoLog?.event_date, '')}
                      </Text>
                    </Card>
                  </Div>

                  {!isReadOnlyView && (
                    <>
                      <Header>Добавление записи</Header>
                      <Div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(4, 1fr)',
                          gap: 8,
                          textAlign: 'center',
                          paddingTop: 4,
                        }}
                      >
                        <div
                          onClick={() => handleQuickWater(null, selectedPlant)}
                          style={{ cursor: 'pointer' }}
                        >
                          <div
                            style={{
                              width: 56,
                              height: 56,
                              borderRadius: '50%',
                              backgroundColor: '#E8F4FD',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              margin: '0 auto 6px',
                            }}
                          >
                            <Droplets size={26} color="#2D81E0" />
                          </div>
                          <Caption level="1">Полив</Caption>
                        </div>

                        <div
                          onClick={() => {
                            setNewLogType('spraying');
                            setNewLogDate(new Date().toISOString().slice(0, 16));
                            setActiveModal('add-log');
                          }}
                          style={{ cursor: 'pointer' }}
                        >
                          <div
                            style={{
                              width: 56,
                              height: 56,
                              borderRadius: '50%',
                              backgroundColor: '#F3E8FD',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              margin: '0 auto 6px',
                            }}
                          >
                            <SprayCan size={26} color="#8B5CF6" />
                          </div>
                          <Caption level="1">Обработка</Caption>
                        </div>

                        <div
                          onClick={() => openCalculatorForPlant(selectedPlant)}
                          style={{ cursor: 'pointer' }}
                        >
                          <div
                            style={{
                              width: 56,
                              height: 56,
                              borderRadius: '50%',
                              backgroundColor: '#FEF3C7',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              margin: '0 auto 6px',
                            }}
                          >
                            <Calculator size={26} color="#D97706" />
                          </div>
                          <Caption level="1">Удобрение</Caption>
                        </div>

                        <div
                          onClick={() => quickPhotoFileRef.current?.click()}
                          style={{ cursor: 'pointer' }}
                        >
                          <div
                            style={{
                              width: 56,
                              height: 56,
                              borderRadius: '50%',
                              backgroundColor: '#ECFDF5',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              margin: '0 auto 6px',
                            }}
                          >
                            <Camera size={26} color="#10B981" />
                          </div>
                          <Caption level="1">Новое фото</Caption>
                        </div>
                      </Div>
                    </>
                  )}
                </Group>

                {/* Блок Напоминания (обработки от вредителей, подкормки, полив) */}
                {!isReadOnlyView && (
                  <Group
                    header={
                      <Header
                        aside={
                          <Button
                            size="s"
                            mode="primary"
                            onClick={() => {
                              setRemType('spray');
                              setRemInterval('5');
                              setRemCourseRuns('3');
                              setActiveModal('add-reminder');
                            }}
                          >
                            Добавить
                          </Button>
                        }
                      >
                        Напоминания
                      </Header>
                    }
                  >
                    {plantReminders.length === 0 ? (
                      <Div style={{ color: '#818C99', paddingTop: 4 }}>
                        Нет активных напоминаний. Можно задать курс обработок от вредителей или график подкормок.
                      </Div>
                    ) : (
                      plantReminders.map((rem) => (
                        <SimpleCell
                          key={rem.id}
                          before={<Clock size={20} color="#2D81E0" />}
                          subtitle={`Следующее: ${rem.next_due_date} (раз в ${rem.interval_days} дн.)${
                            rem.remaining_runs ? ` • осталось: ${rem.remaining_runs}` : ''
                          }`}
                          after={
                            <div style={{ display: 'flex', gap: 6 }}>
                              <Button
                                size="s"
                                mode="primary"
                                onClick={() => handleCompleteReminder(rem)}
                              >
                                <Check size={16} />
                              </Button>
                              <Button
                                size="s"
                                mode="tertiary"
                                onClick={() => handleDeleteReminder(rem.id)}
                              >
                                <Trash2 size={16} color="#99A2AD" />
                              </Button>
                            </div>
                          }
                        >
                          {rem.title}
                        </SimpleCell>
                      ))
                    )}
                  </Group>
                )}

                {/* Блок Заметки */}
                <Group
                  header={
                    <Header
                      aside={
                        !isReadOnlyView && (
                          <Button
                            size="s"
                            mode="tertiary"
                            onClick={() => openEditPlantModal(selectedPlant)}
                          >
                            Редактировать
                          </Button>
                        )
                      }
                    >
                      Заметки
                    </Header>
                  }
                >
                  <Div style={{ paddingTop: 4 }}>
                    <Text style={{ color: selectedPlant.notes ? 'inherit' : '#818C99' }}>
                      {selectedPlant.notes || 'Заметок пока нет. Укажите здесь подвой, грунт или особенности полива.'}
                    </Text>
                  </Div>
                </Group>

                {/* Архивация / восстановление */}
                {!isReadOnlyView && (
                  <Group>
                    <Div>
                      {selectedPlant.is_archived ? (
                        <Button
                          size="l"
                          stretched
                          mode="primary"
                          before={<RotateCcw size={18} />}
                          onClick={() => handleToggleArchive(selectedPlant, false)}
                        >
                          Восстановить из архива
                        </Button>
                      ) : (
                        <Button
                          size="l"
                          stretched
                          mode="secondary"
                          appearance="negative"
                          before={<Archive size={18} />}
                          onClick={() => handleToggleArchive(selectedPlant, true)}
                        >
                          Убрать в личный архив
                        </Button>
                      )}
                    </Div>
                  </Group>
                )}
              </>
            )}

            {/* ВКЛАДКА 2: ЖУРНАЛ */}
            {detailTab === 'journal' && (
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
                        setNewLogType('note');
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
                    Удобрение
                  </SubnavigationButton>
                  <SubnavigationButton
                    selected={logTypeFilter === 'spraying'}
                    onClick={() => setLogTypeFilter('spraying')}
                  >
                    Обработка
                  </SubnavigationButton>
                  <SubnavigationButton
                    selected={logTypeFilter === 'repotting'}
                    onClick={() => setLogTypeFilter('repotting')}
                  >
                    Пересадка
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
                        subtitle={
                          <div>
                            <div>{`${log.text} в ${timeStr}`}</div>
                            {log.photo_url && (
                              <img
                                src={log.photo_url}
                                alt="log"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  const idx = allPlantPhotos.indexOf(log.photo_url!);
                                  openFullScreenPhoto(idx >= 0 ? idx : 0);
                                }}
                                style={{
                                  marginTop: 6,
                                  width: 72,
                                  height: 72,
                                  borderRadius: 8,
                                  objectFit: 'cover',
                                }}
                              />
                            )}
                          </div>
                        }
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
            )}

            {/* ВКЛАДКА 3: ФОТО */}
            {detailTab === 'photos' && (
              <Group>
                <Div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                  }}
                >
                  <Title level="3" weight="2">
                    {allPlantPhotos.length} фото
                  </Title>
                  {!isReadOnlyView && (
                    <Button
                      mode="outline"
                      before={<ImageIcon size={16} />}
                      loading={uploadingPhoto}
                      onClick={() => quickPhotoFileRef.current?.click()}
                    >
                      Добавить фото
                    </Button>
                  )}
                </Div>

                <Div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(3, 1fr)',
                    gap: 8,
                    paddingTop: 0,
                  }}
                >
                  {allPlantPhotos.map((url, idx) => (
                    <img
                      key={url + idx}
                      src={url}
                      alt={`photo-${idx}`}
                      onClick={() => openFullScreenPhoto(idx)}
                      style={{
                        width: '100%',
                        aspectRatio: '1 / 1',
                        borderRadius: 10,
                        objectFit: 'cover',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </Div>
              </Group>
            )}
          </>
        )}
        <div style={{ height: 60 }} />
      </Panel>
    );
  };

  return (
    <ConfigProvider>
      <AdaptivityProvider>
        <AppRoot>
          {/* Скрытые input для выбора фото из галереи телефона */}
          <input
            ref={addPlantFileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const url = await uploadFileToPersonalVkAlbum(f, newPlantName);
                if (url) setNewPlantPhoto(url);
              }
              e.target.value = '';
            }}
          />
          <input
            ref={editPlantFileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const url = await uploadFileToPersonalVkAlbum(f, editName);
                if (url) setEditPhoto(url);
              }
              e.target.value = '';
            }}
          />
          <input
            ref={quickPhotoFileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) await handleQuickPhotoUpload(f);
              e.target.value = '';
            }}
          />
          <input
            ref={logPhotoFileRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                const url = await uploadFileToPersonalVkAlbum(
                  f,
                  selectedPlant?.name || ''
                );
                if (url) setNewLogPhoto(url);
              }
              e.target.value = '';
            }}
          />

          <SplitLayout modal={modal} popout={snackbar}>
            <SplitCol>
              {activeStory === 'plants' && (
                <View activePanel={activePanel}>
                  <Panel id="list">
                    <PanelHeader
                      before={
                        <Button
                          size="s"
                          mode="primary"
                          before={<Plus size={16} />}
                          onClick={() => setActiveModal('add-plant')}
                        >
                          Добавить
                        </Button>
                      }
                      after={
                        <Button
                          size="s"
                          mode={me?.notifications_enabled ? 'primary' : 'secondary'}
                          onClick={handleTogglePushNotifications}
                        >
                          <Bell size={16} />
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
                          Все ({activeNonArchivedPlants.length})
                        </SubnavigationButton>
                        <SubnavigationButton
                          selected={plantFilter === 'dry'}
                          onClick={() => setPlantFilter('dry')}
                        >
                          Пора полить ({dryPlantsCount})
                        </SubnavigationButton>
                        <SubnavigationButton
                          selected={plantFilter === 'blooming'}
                          onClick={() => setPlantFilter('blooming')}
                        >
                          Цветут 🌸
                        </SubnavigationButton>
                        <SubnavigationButton
                          selected={plantFilter === 'archived'}
                          onClick={() => setPlantFilter('archived')}
                        >
                          Архив ({archivedPlants.length})
                        </SubnavigationButton>
                      </SubnavigationBar>
                    </Group>

                    <Group>
                      {filteredPlants.length === 0 ? (
                        <Div style={{ textAlign: 'center', color: '#818C99', padding: 32 }}>
                          {plantFilter === 'archived'
                            ? 'В личном архиве пока пусто'
                            : activeNonArchivedPlants.length === 0
                            ? 'Нажмите «Добавить», чтобы завести первое растение'
                            : plantFilter === 'dry'
                            ? 'Все растения политы 💧'
                            : plantFilter === 'blooming'
                            ? 'Сейчас ни одно растение не цветёт'
                            : 'По вашему запросу ничего не найдено'}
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
                              !plant.is_archived && (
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
                              )
                            }
                            onClick={async () => {
                              setSelectedPlant(plant);
                              setIsReadOnlyView(false);
                              setDetailTab('care');
                              setLogSearch('');
                              setLogTypeFilter('all');
                              await loadLogsAndRemindersForPlant(plant.id);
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
                                setDetailTab('care');
                                setLogSearch('');
                                setLogTypeFilter('all');
                                await loadLogsAndRemindersForPlant(plant.id);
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