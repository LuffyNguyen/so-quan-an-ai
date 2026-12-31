/* Sổ Quán Ăn AI — WebApp PWA (iPhone & iPad)
 * - Lưu cục bộ offline trong localStorage (tương thích schema JSON v1 với Android APK v1.8+)
 * - Hỗ trợ Chi phí cố định & Phân bổ trả trước (6-12 tháng) + Điểm hòa vốn
 * - 4 Biểu đồ Fintech hiện đại + Xuất ảnh PNG, PDF, Excel CSV
 * - Sao lưu & Đồng bộ file JSON + Google Drive API v3 (drive.file scope, 0đ)
 */

const STORAGE_KEY = 'so_quan_an_web_state_v1';
const IDB_NAME = 'so_quan_an_idb_v1';
const PREPAID_TAG = '[PREPAID_AMORTIZED]';
const DRIVE_FILE_NAME = 'so_quan_an_backup.json';
// Kết nối sẵn Supabase Cloud (public URL + public anon key được bảo vệ bởi RLS auth.uid() = user_id)
const DEFAULT_SUPABASE_URL = 'https://hpwlsghzneeisytlwahm.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imhwd2xzZ2h6bmVlaXN5dGx3YWhtIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg1MDU0NDQsImV4cCI6MjEwNDA4MTQ0NH0.nrnHEjzW0YL0HaviBlnERHrYLUYqayEOxgXehY5mh7s';
const SUPABASE_SCHEMA_SQL = `CREATE TABLE IF NOT EXISTS public.user_ledgers (
  user_id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  business_name TEXT NOT NULL DEFAULT 'Quán Ăn & Homestay',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE public.user_ledgers ENABLE ROW LEVEL SECURITY;
CREATE POLICY "read_own" ON public.user_ledgers FOR SELECT USING (auth.uid() = user_id);
CREATE POLICY "insert_own" ON public.user_ledgers FOR INSERT WITH CHECK (auth.uid() = user_id);
CREATE POLICY "update_own" ON public.user_ledgers FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);`;

const CATEGORIES = {
  INCOME: [
    { code: 'REV_DINE_IN', label: 'Đồ ăn / Nước tại quán' },
    { code: 'REV_TAKEAWAY', label: 'Bán mang về' },
    { code: 'REV_DELIVERY', label: 'App giao đồ (Grab/Shopee)' },
    { code: 'REV_ROOM', label: 'Tiền phòng / Homestay' },
    { code: 'REV_OTHER', label: 'Thu khác' },
  ],
  EXPENSE: [
    { code: 'EXP_INGREDIENTS', label: 'Đi chợ / Nguyên liệu' },
    { code: 'EXP_LABOR', label: 'Lương nhân viên' },
    { code: 'EXP_UTILITIES', label: 'Điện / Nước / Gas / Đá' },
    { code: 'EXP_RENT', label: 'Thuê mặt bằng / Dịch vụ' },
    { code: 'EXP_OTHER', label: 'Chi khác / Đồ dùng quán' },
  ],
};

const INGREDIENT_GROUPS = [
  { code: 'COFFEE_TEA', label: 'Cà phê & Trà', color: '#184A5E' },
  { code: 'DAIRY', label: 'Sữa & Kem', color: '#4B8FA8' },
  { code: 'OIL_SPICE', label: 'Dầu ăn & Gia vị', color: '#D97757' },
  { code: 'MEAT_EGG', label: 'Thịt, Cá & Trứng', color: '#A63826' },
  { code: 'PRODUCE', label: 'Rau củ & Trái cây', color: '#2F855A' },
  { code: 'BAKERY_DRY', label: 'Bột, Bánh & Đồ khô', color: '#C58B32' },
  { code: 'BEVERAGE', label: 'Đồ uống đóng chai', color: '#7EC4E6' },
  { code: 'OTHER_ING', label: 'Nguyên liệu khác', color: '#8A9BA5' },
];

function guessIngredientGroup(title, explicitGroup) {
  if (explicitGroup && INGREDIENT_GROUPS.some((g) => g.code === explicitGroup)) return explicitGroup;
  const s = String(title || '').toLowerCase();
  if (/(cà phê|coffee|matcha|trà|tea|cacao|choco)/.test(s)) return 'COFFEE_TEA';
  if (/(sữa|milk|kem|cream|bơ|butter|phô mai|cheese|oat)/.test(s)) return 'DAIRY';
  if (/(dầu|olive|gia vị|muối|đường|mắm|xì dầu|sốt|sauce|tiêu|mật ong)/.test(s)) return 'OIL_SPICE';
  if (/(thịt|bò|heo|gà|bacon|trứng|egg|cá|tôm|hải sản|xúc xích)/.test(s)) return 'MEAT_EGG';
  if (/(rau|củ|quả|chuối|chanh|cà rốt|hành|tỏi|ngò|cà chua|trái cây|xoài|cam)/.test(s)) return 'PRODUCE';
  if (/(bột|bánh|mì|gạo|bagel|noodle|pasta|quế|cinnamon)/.test(s)) return 'BAKERY_DRY';
  if (/(bia|beer|nước lọc|water|soda|coca|rượu|wine)/.test(s)) return 'BEVERAGE';
  return 'OTHER_ING';
}

function ingredientGroupLabel(code) {
  const g = INGREDIENT_GROUPS.find((x) => x.code === code);
  return g ? g.label : 'Nguyên liệu';
}

function syncIngredientBoxVisibility() {
  const box = document.getElementById('ingredientDetailBox');
  if (!box) return;
  const cat = document.getElementById('txCategory').value;
  const show = modalTxType === 'EXPENSE' && cat === 'EXP_INGREDIENTS';
  box.classList.toggle('hidden', !show);
}

const DEFAULT_MENU = [
  { name: 'Coconut Coffee', unit_price: 70000 },
  { name: 'Salt Coffee', unit_price: 60000 },
  { name: 'Egg Coffee', unit_price: 60000 },
  { name: 'Hot Chocolate', unit_price: 50000 },
  { name: 'Matcha Latte', unit_price: 60000 },
  { name: 'Matcha Oat Milk', unit_price: 60000 },
  { name: 'Americano', unit_price: 40000 },
  { name: 'Black Coffee', unit_price: 35000 },
  { name: 'Bạc xỉu', unit_price: 50000 },
  { name: 'Banana Cake', unit_price: 50000 },
  { name: 'Cinnamon Rolls', unit_price: 50000 },
  { name: 'Lemon Cake', unit_price: 50000 },
  { name: 'Salted Egg', unit_price: 60000 },
  { name: 'SD 10', unit_price: 90000 },
  { name: 'SD 6', unit_price: 100000 },
  { name: 'Bagel 3', unit_price: 90000 },
  { name: 'Noodles Mix', unit_price: 80000 },
  { name: 'Beef Noodles Soup', unit_price: 90000 },
  { name: 'Waffle', unit_price: 100000 },
  { name: 'Big Water', unit_price: 20000 },
  { name: 'Beer', unit_price: 25000 },
];

let state = loadState();
let activeTab = 'ledger';
let accountingMode = 'amortized'; // 'amortized' | 'cash'
let breakEvenPeriod = 'month'; // 'week' | 'month'
let filterAllDays = false;
let selectedDateIso = toIsoDate(new Date());
let selectedHeatmapDay = new Date().getDate();
let modalTxType = 'INCOME';
let editingTxId = null;
let editingDraftIndex = null; // null = editing real ledger tx; >= 0 or -1 = editing/adding Scan Draft in the SAME txModal!
let modalFixedKind = 'PREPAID_AMORTIZED';
let editingFixedId = null;
let editingMenuId = null;
let menuModalMode = 'single';
let lastDeletedTx = null;
let lastDeletedDraft = null;
let driveAccessToken = null;
let supabaseClient = null;
let cloudUser = null;
let cloudSyncTimer = null;
let driveSyncTimer = null;

function uuid() {
  return (crypto.randomUUID && crypto.randomUUID()) ||
    'id-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9);
}

function toIsoDate(d) {
  const dt = new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const day = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatShortDate(msOrIso) {
  const d = new Date(msOrIso);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function formatVnd(num) {
  const n = Math.round(Number(num) || 0);
  return n.toLocaleString('vi-VN') + ' ₫';
}

function formatVndHtml(num, prefix = '') {
  const n = Math.round(Number(num) || 0);
  return `${prefix}${n.toLocaleString('vi-VN')}<span class="vnd-unit">₫</span>`;
}

function animateCurrencyHtml(el, targetVal, showSign = false) {
  const prev = Number(el.dataset.val || 0);
  el.dataset.val = String(targetVal);
  const start = performance.now();
  const duration = 380;
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = Math.round(prev + (targetVal - prev) * eased);
    const sign = showSign ? (cur >= 0 ? '+' : '-') : '';
    el.innerHTML = formatVndHtml(Math.abs(cur), sign);
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function shortVnd(num) {
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(1)}tr`;
  if (abs >= 1e3) return `${sign}${Math.round(abs / 1e3)}k`;
  return `${sign}${abs}`;
}

function normalizeAmount(val) {
  const digits = String(val ?? '').replace(/[^\d]/g, '');
  const n = Math.round(Number(digits) || 0);
  if (n > 0 && n < 1000) return n * 1000;
  return n;
}

function formatMoneyInputString(val) {
  const digits = String(val ?? '').replace(/[^\d]/g, '');
  if (!digits) return '';
  return Number(digits).toLocaleString('vi-VN');
}

function setMoneyInputValue(id, numVal) {
  const el = document.getElementById(id);
  if (!el) return;
  const n = Math.round(Number(numVal) || 0);
  el.value = n > 0 ? n.toLocaleString('vi-VN') : '';
}

function categoryLabel(code) {
  for (const list of Object.values(CATEGORIES)) {
    const found = list.find((c) => c.code === code);
    if (found) return found.label;
  }
  return code || 'Khác';
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        business_name: parsed.business_name || 'Quán Ăn & Homestay',
        google_client_id: parsed.google_client_id || '',
        drive_auto_backup: Boolean(parsed.drive_auto_backup),
        supabase_url: parsed.supabase_url || DEFAULT_SUPABASE_URL,
        supabase_anon_key: parsed.supabase_anon_key || DEFAULT_SUPABASE_ANON_KEY,
        gemini_api_key: parsed.gemini_api_key || '',
        has_seen_intro: Boolean(parsed.has_seen_intro),
        account_name: parsed.account_name || '',
        account_provider: parsed.account_provider || 'GUEST', // GUEST | LOCAL | SUPABASE | GOOGLE
        local_updated_at: parsed.local_updated_at || null,
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        fixed_expenses: Array.isArray(parsed.fixed_expenses) ? parsed.fixed_expenses : [],
        menu_items: Array.isArray(parsed.menu_items) ? parsed.menu_items : [],
      };
    }
  } catch (_) {}
  return {
    business_name: 'Quán Ăn & Homestay',
    google_client_id: '',
    drive_auto_backup: false,
    supabase_url: DEFAULT_SUPABASE_URL,
    supabase_anon_key: DEFAULT_SUPABASE_ANON_KEY,
    gemini_api_key: '',
    has_seen_intro: false,
    account_name: '',
    account_provider: 'GUEST',
    transactions: [],
    fixed_expenses: [],
    menu_items: [],
  };
}

// Lưu song song localStorage + IndexedDB + tự động đồng bộ Cloud (Supabase) & Auto-Sync Drive
function mirrorToIndexedDb(jsonStr) {
  try {
    if (!window.indexedDB) return;
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(jsonStr, STORAGE_KEY);
    };
  } catch (_) {}
}

function recoverFromIndexedDbIfEmpty() {
  try {
    if (!window.indexedDB || state.transactions.length > 0 || state.fixed_expenses.length > 0) return;
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv');
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('kv', 'readonly');
      const getReq = tx.objectStore('kv').get(STORAGE_KEY);
      getReq.onsuccess = () => {
        if (getReq.result) {
          try {
            const recovered = JSON.parse(getReq.result);
            if (Array.isArray(recovered.transactions) && recovered.transactions.length > 0) {
              localStorage.setItem(STORAGE_KEY, getReq.result);
              state = loadState();
              renderAll();
              showToast('Đã tự khôi phục dữ liệu từ bộ nhớ dự phòng IndexedDB!');
            }
          } catch (_) {}
        }
      };
    };
  } catch (_) {}
}

function setCloudSyncDot(status) {
  const dot = document.getElementById('cloudSyncDot');
  if (!dot) return;
  dot.classList.remove('synced', 'syncing');
  if (status === 'synced') dot.classList.add('synced');
  else if (status === 'syncing') dot.classList.add('syncing');
}

function saveState(skipCloud = false) {
  if (!skipCloud) state.local_updated_at = new Date().toISOString();
  const serialized = JSON.stringify(state);
  localStorage.setItem(STORAGE_KEY, serialized);
  mirrorToIndexedDb(serialized);

  // Hướng A: Tự động đẩy lên Supabase Cloud sau 800ms nếu đã đăng nhập
  if (!skipCloud && supabaseClient && cloudUser) {
    setCloudSyncDot('syncing');
    clearTimeout(cloudSyncTimer);
    cloudSyncTimer = setTimeout(() => pushStateToSupabase(true), 800);
  }

  // Hướng B: Tự động sao lưu ngầm lên Google Drive sau 3s nếu đã bật Auto-Sync & có token
  if (!skipCloud && state.drive_auto_backup && driveAccessToken) {
    clearTimeout(driveSyncTimer);
    driveSyncTimer = setTimeout(() => syncUploadGoogleDrive(true), 3000);
  }
}

/* ==================== HƯỚNG A: SUPABASE CLOUD ENGINE ==================== */
function initSupabaseClient() {
  const url = (state.supabase_url || '').trim();
  const key = (state.supabase_anon_key || '').trim();
  const badge = document.getElementById('cloudStatusBadge');
  if (!url.startsWith('http') || !key || !window.supabase) {
    supabaseClient = null;
    if (badge) { badge.textContent = 'Chưa cấu hình'; badge.className = 'badge coral'; }
    return false;
  }
  supabaseClient = window.supabase.createClient(url, key);
  if (badge) { badge.textContent = cloudUser ? 'Đang đồng bộ' : 'Sẵn sàng'; badge.className = 'badge cyan'; }
  return true;
}

async function restoreSupabaseSession() {
  if (!initSupabaseClient()) return;
  try {
    const { data } = await supabaseClient.auth.getSession();
    if (data && data.session && data.session.user) {
      cloudUser = data.session.user;
      state.account_provider = 'SUPABASE';
      if (!state.account_name) state.account_name = cloudUser.email || 'Chủ quán';
      saveState(true);
      await pullStateFromSupabase(true);
      renderAll();
    }
  } catch (_) {}
}

async function pushStateToSupabase(silent = false) {
  if (!supabaseClient || !cloudUser) return;
  try {
    setCloudSyncDot('syncing');
    const payload = buildBackupPayload();
    const { error } = await supabaseClient
      .from('user_ledgers')
      .upsert({
        user_id: cloudUser.id,
        business_name: state.business_name,
        payload,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'user_id' });
    if (error) throw error;
    setCloudSyncDot('synced');
    if (!silent) showToast('Đã đồng bộ dữ liệu lên Supabase Cloud!');
  } catch (e) {
    setCloudSyncDot('');
    if (!silent) showToast('Lỗi đồng bộ Cloud: ' + e.message);
  }
}

async function pullStateFromSupabase(silent = false) {
  if (!supabaseClient || !cloudUser) return;
  try {
    setCloudSyncDot('syncing');
    const { data, error } = await supabaseClient
      .from('user_ledgers')
      .select('payload, updated_at')
      .eq('user_id', cloudUser.id)
      .maybeSingle();
    if (error) throw error;
    if (data && data.payload && Array.isArray(data.payload.transactions)) {
      const cloudCount = data.payload.transactions.length + (data.payload.fixed_expenses?.length || 0);
      const localCount = state.transactions.length + state.fixed_expenses.length;
      const cloudTime = data.updated_at ? new Date(data.updated_at).getTime() : 0;
      const localTime = state.local_updated_at ? new Date(state.local_updated_at).getTime() : 0;
      if (cloudCount > 0 && (localCount === 0 || !silent || cloudTime > localTime)) {
        state.local_updated_at = data.updated_at || new Date().toISOString();
        applyImportedPayload(data.payload, true);
      } else if (localCount > 0 && cloudCount === 0) {
        await pushStateToSupabase(true);
      }
    } else if (state.transactions.length > 0 || state.fixed_expenses.length > 0) {
      await pushStateToSupabase(true);
    }
    setCloudSyncDot('synced');
    if (!silent) showToast('Đã đồng bộ xong với Cloud!');
  } catch (e) {
    setCloudSyncDot('');
    if (!silent) showToast('Chưa tải được từ Cloud: ' + e.message);
  }
}

function showToast(msg, undoCallback = null) {
  const el = document.getElementById('toast');
  if (undoCallback) {
    el.innerHTML = `<span>${escapeHtml(msg)}</span><button class="toast-undo" id="btnToastUndo">Hoàn tác</button>`;
    document.getElementById('btnToastUndo').onclick = () => {
      undoCallback();
      el.classList.add('hidden');
    };
  } else {
    el.textContent = msg;
  }
  el.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add('hidden'), undoCallback ? 4200 : 2600);
}

function roundThousand(num) {
  const n = Number(num) || 0;
  if (Math.abs(n) < 1000) return Math.round(n);
  return Math.round(n / 1000) * 1000;
}

/* ==================== ACCOUNTING ENGINE (FIXED + PREPAID + CAPEX) ==================== */
function monthlyAllocated(f) {
  if (f.kind === 'MONTHLY_FIXED') return roundThousand(Number(f.total_amount) || 0);
  const months = Math.max(1, Number(f.duration_months) || 1);
  const salvage = f.kind === 'CAPEX_DEPRECIATION' ? Math.max(0, Number(f.salvage_value) || 0) : 0;
  const depreciable = Math.max(0, (Number(f.total_amount) || 0) - salvage);
  return roundThousand(depreciable / months);
}

function isFixedActiveInMonth(f, year, month) {
  if (f.is_active === 0 || f.is_active === false) return false;
  const sd = new Date(f.start_date);
  const diff = (year - sd.getFullYear()) * 12 + (month - (sd.getMonth() + 1));
  if (diff < 0) return false;
  if (f.kind === 'MONTHLY_FIXED') {
    if (f.end_date) {
      const ed = new Date(f.end_date);
      const endDiff = (ed.getFullYear() - year) * 12 + ((ed.getMonth() + 1) - month);
      if (endDiff < 0) return false;
    }
    return true;
  }
  return diff < Math.max(1, Number(f.duration_months) || 1);
}

function elapsedMonthsAt(f, refDate) {
  if (f.kind === 'MONTHLY_FIXED') return 0;
  const sd = new Date(f.start_date);
  const dur = Math.max(1, Number(f.duration_months) || 1);
  const elapsed = (refDate.getFullYear() - sd.getFullYear()) * 12 + (refDate.getMonth() - sd.getMonth()) + 1;
  return Math.max(0, Math.min(dur, elapsed));
}

function remainingPrepaidMonths(f, refDate) {
  if (f.kind === 'MONTHLY_FIXED') return 0;
  const dur = Math.max(1, Number(f.duration_months) || 1);
  return Math.max(0, dur - elapsedMonthsAt(f, refDate));
}

function formatPeriodRange(startDateMsOrIso, durationMonths) {
  const sd = new Date(startDateMsOrIso);
  const dur = Math.max(1, Number(durationMonths) || 1);
  const ed = new Date(sd.getFullYear(), sd.getMonth() + dur - 1, 1);
  const sStr = `T${sd.getMonth() + 1}/${sd.getFullYear()}`;
  const eStr = `T${ed.getMonth() + 1}/${ed.getFullYear()}`;
  return dur === 1 ? `Từ ${sStr}` : `${sStr} → ${eStr}`;
}

function remainingBookValue(f, refDate) {
  if (f.kind === 'MONTHLY_FIXED' || f.is_active === 0 || f.is_active === false) return 0;
  const dur = Math.max(1, Number(f.duration_months) || 1);
  const rem = remainingPrepaidMonths(f, refDate);
  const total = Math.max(0, Number(f.total_amount) || 0);
  const salvage = f.kind === 'CAPEX_DEPRECIATION' ? Math.max(0, Number(f.salvage_value) || 0) : 0;
  const depreciable = Math.max(0, total - salvage);
  return roundThousand((depreciable * (rem / dur)) + salvage);
}

function summarizeMonth(refDate) {
  const y = refDate.getFullYear();
  const m = refDate.getMonth() + 1;
  let income = 0, cashExp = 0, opsExp = 0, ingExp = 0, otherOpsExp = 0;

  for (const tx of state.transactions) {
    if (tx.payment_status === 'COMP_OR_VOID') continue;
    const d = new Date(tx.transaction_date);
    if (d.getFullYear() !== y || d.getMonth() + 1 !== m) continue;
    const amt = Number(tx.total_amount) || 0;
    if (tx.type === 'INCOME') {
      if (tx.payment_status !== 'UNPAID') income += amt;
    } else {
      cashExp += amt;
      if (!(tx.notes || '').includes(PREPAID_TAG)) {
        opsExp += amt;
        if (tx.category_code === 'EXP_INGREDIENTS') ingExp += amt;
        else otherOpsExp += amt;
      }
    }
  }

  let monthlyFixedAlloc = 0;
  let prepaidAlloc = 0;
  let capexAlloc = 0;
  let prepaidLeft = 0;
  for (const f of state.fixed_expenses) {
    if (isFixedActiveInMonth(f, y, m)) {
      const a = monthlyAllocated(f);
      if (f.kind === 'CAPEX_DEPRECIATION') capexAlloc += a;
      else if (f.kind === 'PREPAID_AMORTIZED') prepaidAlloc += a;
      else monthlyFixedAlloc += a;
    }
    prepaidLeft += remainingBookValue(f, refDate);
  }
  const operatingFixedAlloc = roundThousand(monthlyFixedAlloc + prepaidAlloc);
  const fixedAlloc = roundThousand(operatingFixedAlloc + capexAlloc);

  return {
    year: y,
    month: m,
    income,
    cashExp,
    opsExp,
    ingExp,
    otherOpsExp,
    monthlyFixedAlloc: roundThousand(monthlyFixedAlloc),
    prepaidAlloc: roundThousand(prepaidAlloc),
    capexAlloc: roundThousand(capexAlloc),
    operatingFixedAlloc,
    fixedAlloc,
    weeklyOperatingBE: roundThousand(operatingFixedAlloc / 4.33),
    monthlyOperatingBE: operatingFixedAlloc,
    weeklyBreakEven: roundThousand(fixedAlloc / 4.33),
    monthlyBreakEven: fixedAlloc,
    dailyBreakEven: roundThousand(fixedAlloc / 30),
    prepaidLeft: roundThousand(prepaidLeft),
    cashProfit: income - cashExp,
    amortizedExp: opsExp + fixedAlloc,
    amortizedProfit: income - (opsExp + fixedAlloc),
  };
}

function prepareCanvas(canvas, defaultHeight) {
  if (!canvas) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect || rect.width < 20) return null;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.round(rect.width);
  const h = Math.round(rect.height || Number(canvas.getAttribute('height')) || defaultHeight || 190);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function draw12MonthForecast(canvasId, startDate) {
  const canvas = document.getElementById(canvasId);
  const prepared = prepareCanvas(canvas, 195);
  if (!prepared) return;
  const { ctx, w, h } = prepared;

  const base = startDate instanceof Date ? startDate : new Date();
  const baseYear = base.getFullYear();
  const baseMonth = base.getMonth() + 1;

  // Dự phóng 12 tháng TỚI tính từ tháng hiện tại (thay vì T1..T12 năm cũ)
  const months = [];
  for (let offset = 0; offset < 12; offset++) {
    const d = new Date(baseYear, baseMonth - 1 + offset, 1);
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    let mFixed = 0, mPrepaid = 0, mCapex = 0;
    for (const f of state.fixed_expenses) {
      if (!isFixedActiveInMonth(f, y, m)) continue;
      const a = monthlyAllocated(f);
      if (f.kind === 'CAPEX_DEPRECIATION') mCapex += a;
      else if (f.kind === 'PREPAID_AMORTIZED') mPrepaid += a;
      else mFixed += a;
    }
    months.push({
      offset,
      y,
      m,
      mFixed,
      mPrepaid,
      mCapex,
      total: mFixed + mPrepaid + mCapex,
    });
  }

  const maxV = Math.max(1, ...months.map((x) => x.total * 1.2));
  const padL = 42, padR = 12, padT = 24, padB = 30;
  const cw = w - padL - padR, ch = h - padT - padB;
  const slotW = cw / 12;
  const barW = Math.min(22, Math.max(8, slotW * 0.56));
  const compact = w < 380;

  ctx.font = `600 ${compact ? 9.5 : 10}px "Be Vietnam Pro", sans-serif`;
  for (let g = 0; g <= 2; g++) {
    const gy = padT + (ch * g) / 2;
    ctx.strokeStyle = 'rgba(24, 74, 94, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
    ctx.fillStyle = '#687B86';
    ctx.textAlign = 'left';
    ctx.fillText(shortVnd(Math.round(maxV * (1 - g / 2))), 2, gy + 3.5);
  }

  let lastLabeledIdx = -99;
  months.forEach((item, i) => {
    const cx = padL + slotW * i + slotW / 2;
    const x = cx - barW / 2;
    const baseY = h - padB;

    const layers = [
      { val: item.mFixed, color: '#184A5E' },
      { val: item.mPrepaid, color: '#7EC4E6' },
      { val: item.mCapex, color: '#F0A28C' },
    ].filter((l) => l.val > 0);

    let topY = baseY;
    if (layers.length > 0) {
      const totalH = Math.max(4, (item.total / maxV) * ch);
      topY = baseY - totalH;
      // Clip to clean rounded bar silhouette so stacked segments join smoothly
      ctx.save();
      roundRect(ctx, x, topY, barW, totalH, Math.min(5, barW / 2));
      ctx.clip();
      let curY = baseY;
      layers.forEach((layer, li) => {
        const segH = li === layers.length - 1 ? (curY - topY) : Math.max(2, (layer.val / item.total) * totalH);
        curY -= segH;
        ctx.fillStyle = layer.color;
        ctx.fillRect(x, curY, barW, segH + 0.5);
        if (li > 0) {
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          ctx.fillRect(x, curY + segH - 0.8, barW, 1);
        }
      });
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(24, 74, 94, 0.1)';
      roundRect(ctx, x, baseY - 2, barW, 2, 1);
      ctx.fill();
    }

    // Gắn nhãn giá trị ở tháng đầu, các tháng có thay đổi định phí (hết kỳ trả trước/CAPEX), hoặc tháng cuối
    const prevTotal = i > 0 ? months[i - 1].total : null;
    const changed = i > 0 && item.total !== prevTotal;
    const minGap = compact ? 2 : 1;
    const shouldLabel = item.total > 0 && (
      i === 0 ||
      (changed && (i - lastLabeledIdx) >= minGap) ||
      (i === 11 && (i - lastLabeledIdx) >= 3)
    );
    if (shouldLabel) {
      lastLabeledIdx = i;
      const lbl = shortVnd(item.total);
      ctx.fillStyle = i === 0 ? '#184A5E' : '#4E636F';
      ctx.font = `${i === 0 ? 800 : 700} ${compact ? 8.5 : 9.5}px "Be Vietnam Pro", sans-serif`;
      ctx.textAlign = 'center';
      const tx = Math.min(w - padR - 14, Math.max(padL + 14, cx));
      ctx.fillText(lbl, tx, Math.max(11, topY - 6));
    }

    // Nhãn trục X: tháng hiện tại nổi bật; tháng 1 năm mới gắn thêm '27 nhỏ phía dưới
    if (i === 0) {
      ctx.fillStyle = '#E1F3FC';
      roundRect(ctx, cx - 12, h - 24, 24, 15, 7.5);
      ctx.fill();
      ctx.fillStyle = '#184A5E';
      ctx.font = `800 ${compact ? 8.5 : 9.5}px "Be Vietnam Pro", sans-serif`;
    } else {
      ctx.fillStyle = '#687B86';
      ctx.font = `600 ${compact ? 8.5 : 9.5}px "Be Vietnam Pro", sans-serif`;
    }
    ctx.textAlign = 'center';
    ctx.fillText(`T${item.m}`, cx, h - 13);
    if (item.m === 1 || i === 0) {
      ctx.fillStyle = '#8FA0AB';
      ctx.font = '600 8px "Be Vietnam Pro", sans-serif';
      ctx.fillText(`'${String(item.y).slice(-2)}`, cx, h - 3);
    }
    ctx.textAlign = 'left';
  });
}

function getCurrentWeekRevenue(refDate) {
  const d = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate());
  const day = (d.getDay() + 6) % 7; // Monday = 0
  const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() - day);
  const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6, 23, 59, 59);
  return state.transactions
    .filter((t) => t.type === 'INCOME' && t.payment_status !== 'COMP_OR_VOID' && t.transaction_date >= mon.getTime() && t.transaction_date <= sun.getTime())
    .reduce((s, t) => s + (Number(t.total_amount) || 0), 0);
}

/* ==================== RENDERING ==================== */
function renderAll() {
  document.getElementById('businessEyebrow').textContent = state.business_name;
  document.getElementById('businessNameInput').value = state.business_name;
  document.getElementById('googleClientIdInput').value = state.google_client_id;
  const autoDriveEl = document.getElementById('driveAutoBackupToggle');
  if (autoDriveEl) autoDriveEl.checked = Boolean(state.drive_auto_backup);
  const sbUrlEl = document.getElementById('sbUrlInput');
  if (sbUrlEl) sbUrlEl.value = state.supabase_url || '';
  const sbKeyEl = document.getElementById('sbKeyInput');
  if (sbKeyEl) sbKeyEl.value = state.supabase_anon_key || '';
  document.getElementById('datePicker').value = selectedDateIso;

  renderLedger();
  renderCharts();
  renderFixed();
  renderMenuChips();
  renderAccountUi();
}

function renderAccountUi() {
  const name = (state.account_name || '').trim();
  const initial = (name || state.business_name || 'Q').trim().charAt(0).toUpperCase();
  const label = name ? name : 'Đăng nhập';
  const avatarEl = document.getElementById('accountAvatar');
  const labelEl = document.getElementById('accountLabel');
  if (avatarEl) avatarEl.textContent = initial;
  if (labelEl) labelEl.textContent = label.length > 14 ? label.slice(0, 14) + '…' : label;

  const mAvatar = document.getElementById('modalAvatar');
  const mName = document.getElementById('modalAccountName');
  const mSub = document.getElementById('modalAccountSub');
  if (mAvatar) mAvatar.textContent = initial;
  if (mName) mName.textContent = name || 'Chế độ dùng trên máy (Guest)';
  if (mSub) {
    mSub.textContent = cloudUser
      ? `Cloud Supabase (${cloudUser.email}) • Tự động lưu mây`
      : (state.account_provider === 'GOOGLE'
        ? 'Đã kết nối Google Drive • Backup cá nhân'
        : 'Chỉ lưu trên máy • Bật Cloud để không mất dữ liệu');
  }
  const cloudPill = document.getElementById('cloudAuthLoggedIn');
  const cloudEmailLbl = document.getElementById('cloudUserEmailLabel');
  const cloudBadge = document.getElementById('cloudStatusBadge');
  if (cloudPill && cloudEmailLbl) {
    cloudPill.classList.toggle('hidden', !cloudUser);
    if (cloudUser) cloudEmailLbl.textContent = `Cloud: ${cloudUser.email}`;
  }
  if (cloudBadge && cloudUser) {
    cloudBadge.textContent = 'Đã đồng bộ ✓';
    cloudBadge.className = 'badge cyan';
  }
  setCloudSyncDot(cloudUser ? 'synced' : '');
}

function renderLedger() {
  const now = new Date();
  const acc = summarizeMonth(now);
  const isAmort = accountingMode === 'amortized';
  const profit = isAmort ? acc.amortizedProfit : acc.cashProfit;
  const exp = isAmort ? acc.amortizedExp : acc.cashExp;

  document.getElementById('heroPeriodLabel').textContent =
    `${isAmort ? 'Lãi thực chất' : 'Dòng tiền thực'} tháng ${acc.month}/${acc.year}`;
  const profitEl = document.getElementById('heroProfit');
  animateCurrencyHtml(profitEl, profit, true);
  profitEl.style.color = profit >= 0 ? 'var(--cyan)' : 'var(--coral)';

  document.getElementById('kpiIncome').innerHTML = formatVndHtml(acc.income);
  document.getElementById('kpiExpense').innerHTML = formatVndHtml(exp);

  const isWeek = breakEvenPeriod === 'week';
  const beTarget = isWeek ? acc.weeklyBreakEven : acc.monthlyBreakEven;
  const beOpsTarget = isWeek ? acc.weeklyOperatingBE : acc.monthlyOperatingBE;
  const beCapexPart = isWeek ? roundThousand(acc.capexAlloc / 4.33) : acc.capexAlloc;
  const beActual = isWeek ? getCurrentWeekRevenue(now) : acc.income;
  const bePct = beTarget > 0 ? Math.min(100, Math.round((beActual / beTarget) * 100)) : (beActual > 0 ? 100 : 0);
  const beLbl = document.getElementById('breakEvenStripLabel');
  if (beLbl) beLbl.textContent = isWeek ? 'TIẾN ĐỘ HÒA VỐN TUẦN NÀY' : `TIẾN ĐỘ HÒA VỐN THÁNG ${acc.month}/${acc.year}`;
  document.getElementById('kpiBreakEven').innerHTML =
    `${formatVndHtml(beTarget)}<span class="vnd-unit">${isWeek ? '/tuần' : '/tháng'}</span>`;
  const tierEl = document.getElementById('beTierBreakdown');
  if (tierEl) {
    tierEl.textContent = beCapexPart > 0
      ? `Vận hành (Nhà & Lương): ${formatVnd(beOpsTarget)} • Khấu hao CAPEX: ${formatVnd(beCapexPart)}`
      : (beTarget > 0 ? 'Gồm toàn bộ tiền nhà & lương cố định' : '');
  }
  const fillEl = document.getElementById('beProgressFill');
  if (fillEl) fillEl.style.width = `${bePct}%`;
  const metaEl = document.getElementById('beProgressMeta');
  if (metaEl) metaEl.textContent = `Đã thu ${formatVnd(beActual)} • ${bePct}% mốc hòa vốn`;

  document.getElementById('btnToggleAllDays').textContent = filterAllDays ? 'Theo ngày' : 'Tất cả';
  document.getElementById('ledgerListHeading').textContent =
    filterAllDays ? 'TẤT CẢ GIAO DỊCH' : `NGÀY ${formatShortDate(selectedDateIso)}`;

  const list = state.transactions
    .filter((t) => filterAllDays || toIsoDate(t.transaction_date) === selectedDateIso)
    .sort((a, b) => Number(b.transaction_date) - Number(a.transaction_date));

  const countBadge = document.getElementById('ledgerCountBadge');
  if (countBadge) countBadge.textContent = `${list.length} dòng`;

  const container = document.getElementById('ledgerList');
  if (!list.length) {
    const isBrandNewEmpty = state.transactions.length === 0 && state.fixed_expenses.length === 0;
    container.innerHTML = `
      <div class="empty-state">
        <div class="empty-art">
          <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
            <path d="M14 2v6h6M9 13h6M9 17h4"/>
          </svg>
        </div>
        <p class="empty-title">${isBrandNewEmpty ? 'Chưa có giao dịch nào' : `Chưa có giao dịch ngày ${formatShortDate(selectedDateIso)}`}</p>
        <p class="empty-sub">${isBrandNewEmpty ? 'Bấm Ghi Thu, Ghi Chi ở trên hoặc nạp thử dữ liệu mẫu để xem trước biểu đồ.' : 'Bấm Ghi Thu / Ghi Chi ở trên, hoặc bấm "Tất cả" để xem các ngày trước.'}</p>
        ${isBrandNewEmpty ? '<button class="pill-btn soft sm" onclick="seedDemoData()">Xem thử dữ liệu mẫu 5 ngày</button>' : ''}
      </div>`;
    return;
  }

  let html = '';
  let lastDate = '';
  list.forEach((tx, idx) => {
    const dKey = formatShortDate(tx.transaction_date);
    if (filterAllDays && dKey !== lastDate) {
      lastDate = dKey;
      html += `<div class="date-divider num">Ngày ${dKey}</div>`;
    }
    const isInc = tx.type === 'INCOME';
    const icSvg = isInc
      ? `<svg class="ic-fill sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.2"/><path d="M12 16a1 1 0 0 1-1-1V9.41l-2.3 2.3a1 1 0 0 1-1.4-1.42l4-4a1 1 0 0 1 1.4 0l4 4a1 1 0 0 1-1.4 1.42L13 9.41V15a1 1 0 0 1-1 1z" fill="currentColor"/></svg>`
      : `<svg class="ic-fill sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.2"/><path d="M12 8a1 1 0 0 1 1 1v5.59l2.3-2.3a1 1 0 0 1 1.4 1.42l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 1.4-1.42l2.3 2.3V9a1 1 0 0 1 1-1z" fill="currentColor"/></svg>`;
    const qtyStr = tx.ing_qty ? ` • ${tx.ing_qty} ${tx.ing_unit || ''}`.trim() : '';
    const ingLabel = tx.type === 'EXPENSE' && tx.category_code === 'EXP_INGREDIENTS' && tx.ing_group
      ? ingredientGroupLabel(tx.ing_group)
      : categoryLabel(tx.category_code);
    html += `
      <div class="tx-card" id="tx-row-${tx.id}" style="--i:${Math.min(idx, 10)}" onclick="editTx('${tx.id}')">
        <div class="tx-icon ${isInc ? 'income' : 'expense'}">${icSvg}</div>
        <div class="tx-body">
          <div class="tx-title">${escapeHtml(tx.title)}</div>
          <div class="tx-meta">${ingLabel}${qtyStr} • ${tx.payment_method === 'BANK_TRANSFER' ? 'Chuyển khoản' : (tx.payment_method === 'EWALLET' ? 'Ví ĐT' : 'Tiền mặt')}</div>
        </div>
        <div class="tx-right">
          <div class="tx-amount num ${isInc ? 'income' : 'expense'}">${formatVndHtml(tx.total_amount, isInc ? '+' : '-')}</div>
          <button class="del-btn" onclick="event.stopPropagation(); deleteTx('${tx.id}')">Xóa</button>
        </div>
      </div>`;
  });
  container.innerHTML = html;
}

function renderCharts() {
  const now = new Date();
  const acc = summarizeMonth(now);
  document.getElementById('wfBadge').textContent = `T${acc.month}/${acc.year}`;

  // 1. Waterfall
  const steps = [
    { label: 'Doanh thu', val: acc.income, color: '#22576D', bg: '#DDF1FB' },
    { label: 'Nguyên liệu', val: -acc.ingExp, color: '#A63826', bg: '#FCE4DC' },
    { label: 'Nhà & Lương', val: -acc.fixedAlloc, color: '#A63826', bg: '#FCE4DC' },
    { label: 'Chi khác', val: -acc.otherOpsExp, color: '#A63826', bg: '#FCE4DC' },
    { label: 'Lãi ròng', val: acc.amortizedProfit, color: acc.amortizedProfit >= 0 ? '#22576D' : '#A63826', bg: acc.amortizedProfit >= 0 ? '#22576D' : '#A63826', solid: true },
  ];
  const maxWf = Math.max(1, ...steps.map((s) => Math.abs(s.val)));
  document.getElementById('waterfallChart').innerHTML = steps.map((s, idx) => {
    const h = Math.max(10, Math.round((Math.abs(s.val) / maxWf) * 105));
    return `
      <div class="wf-col">
        <div class="wf-val" style="color:${s.color}">${shortVnd(s.val)}</div>
        <div class="wf-bar" style="--i:${idx};height:${h}px;background:${s.bg};${s.solid ? '' : `border:1.5px solid ${s.color}55`}"></div>
        <div class="wf-label">${s.label}</div>
      </div>`;
  }).join('');

  // 1. Lũy kế Doanh thu vs Mốc Hòa vốn (Tuần hoặc Tháng — Smooth Editorial Area Spline)
  const areaPrep = prepareCanvas(document.getElementById('areaCanvas'), 215);
  const isWeek = breakEvenPeriod === 'week';
  const beTarget = isWeek ? acc.weeklyBreakEven : acc.monthlyBreakEven;
  const series = [];
  let running = 0;

  if (isWeek) {
    const d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = (d0.getDay() + 6) % 7;
    const monday = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() - dow);
    const wdLabels = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
    for (let i = 0; i < 7; i++) {
      const cur = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i);
      const iso = toIsoDate(cur);
      const rev = state.transactions
        .filter((t) => t.type === 'INCOME' && t.payment_status !== 'COMP_OR_VOID' && toIsoDate(t.transaction_date) === iso)
        .reduce((s, t) => s + (Number(t.total_amount) || 0), 0);
      running += rev;
      series.push({ label: wdLabels[i], val: running });
    }
  } else {
    const limit = Math.max(now.getDate(), 7);
    for (let day = 1; day <= limit; day++) {
      const iso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const rev = state.transactions
        .filter((t) => t.type === 'INCOME' && t.payment_status !== 'COMP_OR_VOID' && toIsoDate(t.transaction_date) === iso)
        .reduce((s, t) => s + (Number(t.total_amount) || 0), 0);
      running += rev;
      series.push({ label: day === 1 || day === limit || day % 5 === 0 ? `${day}/${acc.month}` : '', val: running });
    }
  }

  const pctBe = beTarget > 0 ? Math.round((running / beTarget) * 100) : (running > 0 ? 100 : 0);
  const badgeEl = document.getElementById('beBadge');
  badgeEl.textContent = `${pctBe}% hòa vốn ${isWeek ? 'tuần' : 'tháng'}`;
  badgeEl.className = `badge ${pctBe >= 100 ? 'cyan' : 'coral'}`;

  if (areaPrep) {
    const { ctx, w, h } = areaPrep;
    const maxArea = Math.max(1, beTarget * 1.15, ...series.map((s) => s.val * 1.12));
    const padL = 44, padR = 14, padT = 20, padB = 28;
    const cw = w - padL - padR, ch = h - padT - padB;

    // Subtle horizontal gridlines + Y-axis labels
    ctx.font = '600 10px "Be Vietnam Pro", sans-serif';
    for (let g = 0; g <= 3; g++) {
      const gy = padT + (ch * g) / 3;
      const gVal = Math.round(maxArea * (1 - g / 3));
      ctx.strokeStyle = 'rgba(24, 74, 94, 0.08)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, gy);
      ctx.lineTo(w - padR, gy);
      ctx.stroke();
      ctx.fillStyle = '#687B86';
      ctx.fillText(shortVnd(gVal), 2, gy + 4);
    }

    const stepX = series.length > 1 ? cw / (series.length - 1) : cw;
    const pts = series.map((s, i) => ({ x: padL + i * stepX, y: padT + ch * (1 - s.val / maxArea) }));

    // Smooth cubic Bezier path + 3-stop luxury gradient fill
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 0; i < pts.length - 1; i++) {
      const cx = (pts[i].x + pts[i + 1].x) / 2;
      ctx.bezierCurveTo(cx, pts[i].y, cx, pts[i + 1].y, pts[i + 1].x, pts[i + 1].y);
    }
    const grad = ctx.createLinearGradient(0, padT, 0, h - padB);
    grad.addColorStop(0, 'rgba(24, 74, 94, 0.24)');
    grad.addColorStop(0.55, 'rgba(168, 218, 242, 0.14)');
    grad.addColorStop(1, 'rgba(225, 243, 252, 0.0)');
    ctx.save();
    ctx.lineTo(pts[pts.length - 1].x, h - padB);
    ctx.lineTo(pts[0].x, h - padB);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.restore();

    ctx.strokeStyle = '#184A5E';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.stroke();

    // 2-Tier Break-even dashed target lines (Vận hành + Toàn phần CAPEX)
    const beOpsLine = isWeek ? acc.weeklyOperatingBE : acc.monthlyOperatingBE;
    const by = beTarget > 0 ? padT + ch * (1 - beTarget / maxArea) : -99;
    if (beOpsLine > 0 && beOpsLine < beTarget) {
      const oy = padT + ch * (1 - beOpsLine / maxArea);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#3A83A1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(padL, oy);
      ctx.lineTo(w - padR, oy);
      ctx.stroke();
      ctx.restore();

      const opsTag = `Vận hành: ${shortVnd(beOpsLine)}`;
      ctx.font = '700 9.5px "Be Vietnam Pro", sans-serif';
      const otw = ctx.measureText(opsTag).width + 14;
      const opsPillY = Math.min(h - padB - 22, oy + (Math.abs(oy - by) < 16 ? 8 : 4));
      ctx.fillStyle = '#E1F3FC';
      roundRect(ctx, padL + 4, opsPillY, otw, 19, 9);
      ctx.fill();
      ctx.fillStyle = '#184A5E';
      ctx.fillText(opsTag, padL + 11, opsPillY + 13);
    }

    if (beTarget > 0) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#A63826';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(padL, by);
      ctx.lineTo(w - padR, by);
      ctx.stroke();
      ctx.restore();

      const tagText = `${beOpsLine < beTarget ? 'Toàn phần (+CAPEX)' : `Hòa vốn ${isWeek ? 'tuần' : 'tháng'}`}: ${shortVnd(beTarget)}`;
      ctx.font = '700 10px "Be Vietnam Pro", sans-serif';
      const tw = ctx.measureText(tagText).width + 16;
      const pillY = Math.max(2, by - 23);
      ctx.fillStyle = '#FDE7E0';
      roundRect(ctx, Math.max(padL, w - padR - tw), pillY, tw, 19, 9.5);
      ctx.fill();
      ctx.fillStyle = '#A63826';
      ctx.fillText(tagText, Math.max(padL, w - padR - tw) + 8, pillY + 13);
    }

    // Glowing end dot + X labels
    const lastPt = pts[pts.length - 1];
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 7, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(24, 74, 94, 0.18)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(lastPt.x, lastPt.y, 4.2, 0, Math.PI * 2);
    ctx.fillStyle = '#184A5E';
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#687B86';
    ctx.font = '600 10px "Be Vietnam Pro", sans-serif';
    ctx.textAlign = 'center';
    series.forEach((s, i) => {
      if (s.label) ctx.fillText(s.label, Math.min(w - 18, Math.max(padL + 10, pts[i].x)), h - 6);
    });
    ctx.textAlign = 'left';
  }

  // 2. Biểu đồ Thu vs Chi 4 Tuần gần nhất (Grouped Pill Columns)
  const wPrep = prepareCanvas(document.getElementById('weeklyCanvas'), 190);
  if (wPrep) {
    const { ctx: wctx, w: ww, h: wh } = wPrep;

    const weeks = [];
    const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const dow = (today0.getDay() + 6) % 7;
    const thisMon = new Date(today0.getFullYear(), today0.getMonth(), today0.getDate() - dow);
    for (let wi = 3; wi >= 0; wi--) {
      const start = new Date(thisMon.getFullYear(), thisMon.getMonth(), thisMon.getDate() - wi * 7);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 6, 23, 59, 59);
      let wIn = 0, wOut = 0;
      for (const t of state.transactions) {
        if (t.payment_status === 'COMP_OR_VOID') continue;
        if (t.transaction_date >= start.getTime() && t.transaction_date <= end.getTime()) {
          if (t.type === 'INCOME') wIn += Number(t.total_amount) || 0;
          else if (!(t.notes || '').includes(PREPAID_TAG)) wOut += Number(t.total_amount) || 0;
        }
      }
      wOut += acc.weeklyBreakEven;
      weeks.push({ label: wi === 0 ? 'Tuần này' : (wi === 1 ? 'Tuần trước' : `T-${wi}`), wIn, wOut });
    }
    const maxW = Math.max(1, acc.weeklyBreakEven * 1.15, ...weeks.flatMap((x) => [x.wIn, x.wOut]));
    const wpL = 40, wpR = 12, wpT = 16, wpB = 26;
    const wch = wh - wpT - wpB, wcw = ww - wpL - wpR;
    const groupW = wcw / 4;
    const barW = Math.min(24, groupW * 0.3);

    wctx.font = '600 10px "Be Vietnam Pro", sans-serif';
    for (let g = 0; g <= 2; g++) {
      const gy = wpT + (wch * g) / 2;
      wctx.strokeStyle = 'rgba(24, 74, 94, 0.08)';
      wctx.beginPath(); wctx.moveTo(wpL, gy); wctx.lineTo(ww - wpR, gy); wctx.stroke();
      wctx.fillStyle = '#687B86';
      wctx.fillText(shortVnd(Math.round(maxW * (1 - g / 2))), 2, gy + 4);
    }

    weeks.forEach((wk, i) => {
      const cx = wpL + groupW * i + groupW / 2;
      const inH = Math.max(4, (wk.wIn / maxW) * wch);
      const outH = Math.max(4, (wk.wOut / maxW) * wch);

      const inGrad = wctx.createLinearGradient(0, wh - wpB - inH, 0, wh - wpB);
      inGrad.addColorStop(0, '#184A5E');
      inGrad.addColorStop(1, '#589AB6');
      wctx.fillStyle = inGrad;
      roundRect(wctx, cx - barW - 3, wh - wpB - inH, barW, inH, 8);
      wctx.fill();

      wctx.fillStyle = '#F0A28C';
      roundRect(wctx, cx + 3, wh - wpB - outH, barW, outH, 8);
      wctx.fill();

      wctx.fillStyle = '#687B86';
      wctx.textAlign = 'center';
      wctx.fillText(wk.label, cx, wh - 7);
      wctx.textAlign = 'left';
    });

    if (acc.weeklyBreakEven > 0) {
      const wby = wpT + wch * (1 - acc.weeklyBreakEven / maxW);
      wctx.save();
      wctx.setLineDash([5, 4]);
      wctx.strokeStyle = '#A63826';
      wctx.lineWidth = 1.6;
      wctx.beginPath(); wctx.moveTo(wpL, wby); wctx.lineTo(ww - wpR, wby); wctx.stroke();
      wctx.restore();
    }
  }

  // 4. Cơ cấu dòng tiền Donut SVG mượt
  const donutEl = document.getElementById('donutChartWrap');
  if (donutEl) {
    const slices = [
      { label: 'Doanh thu quán', val: acc.income, color: '#184A5E' },
      { label: 'Nguyên liệu', val: acc.ingExp, color: '#A63826' },
      { label: 'Cố định & CAPEX', val: acc.fixedAlloc, color: '#F0A28C' },
      { label: 'Chi vận hành khác', val: acc.otherOpsExp, color: '#A8DAF2' },
    ].filter((s) => s.val > 0);
    const totalS = slices.reduce((s, x) => s + x.val, 0) || 1;
    const r = 52, circ = 2 * Math.PI * r;
    let offset = 0;
    const arcs = slices.map((s) => {
      const len = (s.val / totalS) * circ;
      const seg = `<circle cx="74" cy="74" r="${r}" fill="none" stroke="${s.color}" stroke-width="18" stroke-dasharray="${Math.max(2, len - 3)} ${circ}" stroke-dashoffset="${-offset}" stroke-linecap="round" transform="rotate(-90 74 74)"/>`;
      offset += len;
      return seg;
    }).join('');
    donutEl.innerHTML = `
      <svg class="donut-svg" viewBox="0 0 148 148">
        <circle cx="74" cy="74" r="${r}" fill="none" stroke="#E8F0F4" stroke-width="18"/>
        ${arcs}
        <text x="74" y="70" text-anchor="middle" fill="#687B86" font-size="10.5" font-weight="700">Lãi ròng</text>
        <text x="74" y="88" text-anchor="middle" fill="${acc.amortizedProfit >= 0 ? '#184A5E' : '#A63826'}" font-size="14" font-weight="800">${shortVnd(acc.amortizedProfit)}</text>
      </svg>
      <div class="donut-legend">
        ${slices.length ? slices.map((s) => `
          <div class="dl-row">
            <span class="dl-left"><span class="dl-dot" style="background:${s.color}"></span>${s.label}</span>
            <strong class="num" style="color:var(--ink)">${shortVnd(s.val)} (${Math.round((s.val / totalS) * 100)}%)</strong>
          </div>
        `).join('') : '<span class="muted small">Chưa có dữ liệu tháng này.</span>'}
      </div>`;
  }

  // 3. Calendar Heatmap
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  document.getElementById('heatmapTitle').textContent = `Bản đồ nhiệt tháng ${acc.month}/${acc.year}`;
  const dayRev = {}, dayExp = {};
  let maxDayRev = 1;
  for (const tx of state.transactions) {
    if (tx.payment_status === 'COMP_OR_VOID') continue;
    const d = new Date(tx.transaction_date);
    if (d.getFullYear() !== acc.year || d.getMonth() + 1 !== acc.month) continue;
    const day = d.getDate();
    if (tx.type === 'INCOME') {
      dayRev[day] = (dayRev[day] || 0) + (Number(tx.total_amount) || 0);
      if (dayRev[day] > maxDayRev) maxDayRev = dayRev[day];
    } else {
      dayExp[day] = (dayExp[day] || 0) + (Number(tx.total_amount) || 0);
    }
  }
  let hmHtml = '';
  const firstDow = (new Date(acc.year, acc.month - 1, 1).getDay() + 6) % 7; // T2 = 0 .. CN = 6
  for (let pad = 0; pad < firstDow; pad++) {
    hmHtml += '<div class="hm-cell hm-pad" aria-hidden="true"></div>';
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const r = dayRev[day] || 0, e = dayExp[day] || 0;
    let bg = '#E7F0F5', color = '#5A6B75';
    if (r === 0 && e === 0) { /* default */ }
    else if (r < e) { bg = '#FCE4DC'; color = '#A63826'; }
    else {
      const ratio = r / maxDayRev;
      if (ratio > 0.7) { bg = '#22576D'; color = '#fff'; }
      else if (ratio > 0.35) { bg = '#A8DAF2'; color = '#18242B'; }
      else { bg = '#DDF1FB'; color = '#22576D'; }
    }
    hmHtml += `<div class="hm-cell ${day === selectedHeatmapDay ? 'selected' : ''}" style="background:${bg};color:${color}" onclick="selectHeatmapDay(${day})">${day}</div>`;
  }
  document.getElementById('heatmapGrid').innerHTML = hmHtml;
  document.getElementById('heatmapDetail').textContent =
    `Ngày ${selectedHeatmapDay}/${acc.month}: Thu +${formatVnd(dayRev[selectedHeatmapDay] || 0)} • Chi -${formatVnd(dayExp[selectedHeatmapDay] || 0)}`;

  // 4B. Pie Chart Cơ cấu Chi Nguyên liệu theo loại
  const ingPieEl = document.getElementById('ingredientPieWrap');
  const ingBadge = document.getElementById('ingPieTotalBadge');
  if (ingPieEl) {
    const byGroup = {};
    let ingTotal = 0;
    for (const tx of state.transactions) {
      if (tx.type !== 'EXPENSE' || tx.category_code !== 'EXP_INGREDIENTS' || tx.payment_status === 'COMP_OR_VOID') continue;
      const amt = Number(tx.total_amount) || 0;
      if (amt <= 0) continue;
      const grp = guessIngredientGroup(tx.title, tx.ing_group);
      byGroup[grp] = (byGroup[grp] || 0) + amt;
      ingTotal += amt;
    }
    if (ingBadge) ingBadge.textContent = formatVnd(ingTotal);
    const slices = INGREDIENT_GROUPS
      .map((g) => ({ ...g, val: byGroup[g.code] || 0 }))
      .filter((s) => s.val > 0)
      .sort((a, b) => b.val - a.val);

    const totalS = ingTotal || 1;
    const r = 52, circ = 2 * Math.PI * r;
    let offset = 0;
    const arcs = slices.map((s) => {
      const len = (s.val / totalS) * circ;
      const seg = `<circle cx="74" cy="74" r="${r}" fill="none" stroke="${s.color}" stroke-width="20" stroke-dasharray="${Math.max(2, len - 2)} ${circ}" stroke-dashoffset="${-offset}" stroke-linecap="butt" transform="rotate(-90 74 74)"/>`;
      offset += len;
      return seg;
    }).join('');

    ingPieEl.innerHTML = `
      <svg class="donut-svg" viewBox="0 0 148 148">
        <circle cx="74" cy="74" r="${r}" fill="none" stroke="#E8F0F4" stroke-width="20"/>
        ${arcs}
        <text x="74" y="70" text-anchor="middle" fill="#687B86" font-size="10" font-weight="700">Nguyên liệu</text>
        <text x="74" y="88" text-anchor="middle" fill="#A63826" font-size="13.5" font-weight="800">${shortVnd(ingTotal)}</text>
      </svg>
      <div class="donut-legend">
        ${slices.length ? slices.map((s) => `
          <div class="dl-row">
            <span class="dl-left"><span class="dl-dot" style="background:${s.color}"></span>${s.label}</span>
            <strong class="num" style="color:var(--ink)">${shortVnd(s.val)} (${Math.round((s.val / totalS) * 100)}%)</strong>
          </div>
        `).join('') : '<span class="muted small">Chưa có khoản chi nguyên liệu nào. Bấm <strong>+ Nhập nguyên liệu</strong> bên dưới để bắt đầu!</span>'}
      </div>`;
  }

  // 4C. Theo dõi Chu kỳ Refill Nguyên liệu
  renderRefillTracker();

  // 6. Dự phóng định phí 12 tháng tới trong tab Biểu đồ
  const endD = new Date(now.getFullYear(), now.getMonth() + 11, 1);
  const fcChartTitle = document.getElementById('forecastChartTabTitle');
  if (fcChartTitle) {
    fcChartTitle.textContent = `Dự phóng Định phí 12 tháng (T${now.getMonth() + 1}/${String(now.getFullYear()).slice(-2)} – T${endD.getMonth() + 1}/${String(endD.getFullYear()).slice(-2)})`;
  }
  draw12MonthForecast('forecastChartTabCanvas', now);

  // 7. Top Selling Items
  const byTitle = {};
  let grand = 0;
  for (const tx of state.transactions) {
    if (tx.type !== 'INCOME' || tx.payment_status === 'COMP_OR_VOID') continue;
    const amt = Number(tx.total_amount) || 0;
    if (amt <= 0) continue;
    byTitle[tx.title] = (byTitle[tx.title] || 0) + amt;
    grand += amt;
  }
  const top = Object.entries(byTitle).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const maxTop = top.length ? top[0][1] : 1;
  document.getElementById('topItemsChart').innerHTML = top.length
    ? top.map(([name, val], idx) => {
        const pct = grand ? ((val / grand) * 100).toFixed(1) : '0';
        const wPct = Math.max(8, Math.round((val / maxTop) * 100));
        return `
          <div>
            <div class="top-row-head">
              <span>${escapeHtml(name)}</span>
              <span style="color:var(--cyan)">${formatVnd(val)} (${pct}%)</span>
            </div>
            <div class="top-track"><div class="top-fill" style="--i:${idx};width:${wPct}%"></div></div>
          </div>`;
      }).join('')
    : `<div class="muted small">Chưa có dữ liệu doanh thu để xếp hạng.</div>`;
}

function renderRefillTracker() {
  const el = document.getElementById('refillTrackerList');
  if (!el) return;

  const byItem = {};
  for (const tx of state.transactions) {
    if (tx.type !== 'EXPENSE' || tx.category_code !== 'EXP_INGREDIENTS' || tx.payment_status === 'COMP_OR_VOID') continue;
    const rawName = (tx.title || '').trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase().replace(/\s+/g, ' ');
    if (!byItem[key]) byItem[key] = { name: rawName, group: guessIngredientGroup(rawName, tx.ing_group), entries: [] };
    byItem[key].entries.push(tx);
  }

  const nowMs = Date.now();
  const dayMs = 86400000;
  const items = Object.values(byItem).map((bucket) => {
    bucket.entries.sort((a, b) => Number(a.transaction_date) - Number(b.transaction_date));
    const latest = bucket.entries[bucket.entries.length - 1];
    const daysSince = Math.max(0, Math.floor((nowMs - Number(latest.transaction_date)) / dayMs));
    const lastQty = Number(latest.ing_qty) || 0;
    const lastUnit = latest.ing_unit || '';

    let avgCycleDays = null;
    let daysPerUnit = null;
    let expectedDays = null;

    if (bucket.entries.length >= 2) {
      let gapSum = 0, gapCount = 0, unitGapSum = 0, unitQtySum = 0;
      for (let i = 1; i < bucket.entries.length; i++) {
        const prev = bucket.entries[i - 1];
        const curr = bucket.entries[i];
        const gap = Math.max(1, Math.round((Number(curr.transaction_date) - Number(prev.transaction_date)) / dayMs));
        gapSum += gap;
        gapCount++;
        const pq = Number(prev.ing_qty) || 0;
        if (pq > 0) {
          unitGapSum += gap;
          unitQtySum += pq;
        }
      }
      if (gapCount > 0) avgCycleDays = Math.max(1, Math.round(gapSum / gapCount));
      if (unitQtySum > 0) daysPerUnit = +(unitGapSum / unitQtySum).toFixed(1);
      expectedDays = (daysPerUnit && lastQty > 0) ? Math.max(1, Math.round(daysPerUnit * lastQty)) : avgCycleDays;
    }

    const daysLeft = expectedDays !== null ? (expectedDays - daysSince) : null;
    const pctUsed = expectedDays ? Math.min(100, Math.round((daysSince / expectedDays) * 100)) : 0;

    return {
      name: latest.title,
      group: guessIngredientGroup(latest.title, latest.ing_group),
      count: bucket.entries.length,
      lastDate: latest.transaction_date,
      lastAmount: latest.total_amount,
      lastQty,
      lastUnit,
      daysSince,
      avgCycleDays,
      daysPerUnit,
      expectedDays,
      daysLeft,
      pctUsed,
    };
  });

  // Ưu tiên đưa món sắp hết lên đầu
  items.sort((a, b) => {
    const sa = a.daysLeft === null ? 9999 : a.daysLeft;
    const sb = b.daysLeft === null ? 9999 : b.daysLeft;
    return sa - sb;
  });

  if (!items.length) {
    el.innerHTML = `<div class="muted small" style="grid-column:1/-1;">Chưa có dữ liệu nhập nguyên liệu. Khi bấm <strong>Ghi Chi → Đi chợ / Nguyên liệu</strong>, hãy nhập thêm <strong>Số lượng (VD: 2 chai dầu olive)</strong> để app tự đoán chu kỳ refill!</div>`;
    return;
  }

  el.innerHTML = items.slice(0, 8).map((it) => {
    let badgeHtml = `<span class="badge cyan">Mới nhập 1 lần</span>`;
    if (it.daysLeft !== null) {
      if (it.daysLeft <= 2) badgeHtml = `<span class="badge coral">${it.daysLeft <= 0 ? 'Cần refill ngay' : `Sắp hết (${it.daysLeft} ngày)`}</span>`;
      else if (it.daysLeft <= 5) badgeHtml = `<span class="badge amber">Còn ~${it.daysLeft} ngày</span>`;
      else badgeHtml = `<span class="badge cyan">Đủ dùng (~${it.daysLeft} ngày)</span>`;
    }
    const qtyInfo = it.lastQty > 0 ? `${it.lastQty} ${it.lastUnit}` : '1 đợt';
    const rateInfo = it.daysPerUnit
      ? `TB ~${it.daysPerUnit} ngày / 1 ${it.lastUnit} • Đợt này (${qtyInfo}) dùng ~${it.expectedDays} ngày`
      : (it.avgCycleDays ? `Chu kỳ TB: ~${it.avgCycleDays} ngày / đợt (${it.count} lần nhập)` : `Nhập gần nhất: ${qtyInfo} (${formatShortDate(it.lastDate)}) — nhập thêm lần 2 để tính chu kỳ`);

    return `
      <div class="refill-card">
        <div class="refill-top">
          <div>
            <div class="refill-name">${escapeHtml(it.name)}</div>
            <div class="refill-sub">${ingredientGroupLabel(it.group)} • Cách đây ${it.daysSince} ngày</div>
          </div>
          ${badgeHtml}
        </div>
        ${it.expectedDays ? `<div class="progress-track" style="margin:2px 0;"><div class="progress-fill" style="width:${it.pctUsed}%;background:${it.daysLeft <= 2 ? 'var(--coral)' : 'var(--cyan)'}"></div></div>` : ''}
        <div class="refill-foot">
          <span class="small muted">${rateInfo}</span>
          <button type="button" class="pill-btn soft sm" onclick="quickRefillItem('${escapeAttr(it.name)}', '${it.group}', ${it.lastQty || 1}, '${escapeAttr(it.lastUnit || 'chai')}', ${it.lastAmount || 0})">Refill</button>
        </div>
      </div>`;
  }).join('');
}

window.quickRefillItem = function (name, group, qty, unit, amount) {
  editingDraftIndex = null;
  editingTxId = null;
  modalTxType = 'EXPENSE';
  document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b.dataset.txType === 'EXPENSE'));
  populateCategories();
  document.getElementById('txModalTitle').textContent = `Nhập lại (Refill): ${name}`;
  document.getElementById('txTitle').value = name;
  setMoneyInputValue('txAmount', amount);
  document.getElementById('txDate').value = toIsoDate(new Date());
  document.getElementById('txCategory').value = 'EXP_INGREDIENTS';
  document.getElementById('txIngGroup').value = group || 'OTHER_ING';
  document.getElementById('txIngQty').value = qty || '';
  document.getElementById('txIngUnit').value = unit || 'chai';
  document.getElementById('quickMenuPick').classList.add('hidden');
  document.getElementById('btnDeleteTxInModal').classList.add('hidden');
  document.getElementById('btnSaveTx').textContent = 'Lưu đợt refill này';
  syncIngredientBoxVisibility();
  openModal('txModal');
};

function renderFixed() {
  const now = new Date();
  const acc = summarizeMonth(now);
  document.getElementById('fixedMonthlyTotal').innerHTML = `${formatVndHtml(acc.fixedAlloc)}<span class="vnd-unit">/tháng</span>`;
  const ftSub = document.getElementById('fixedTierSub');
  if (ftSub) {
    ftSub.textContent = acc.capexAlloc > 0
      ? `Hòa vốn vận hành (Nhà & Lương): ${formatVnd(acc.operatingFixedAlloc)} • Khấu hao CAPEX: ${formatVnd(acc.capexAlloc)}`
      : 'Gồm tiền nhà, lương & định phí đang áp dụng tháng này';
  }
  document.getElementById('fixedDailyBreakEven').innerHTML = `${formatVndHtml(acc.weeklyBreakEven)}<span class="vnd-unit">/tuần</span>`;
  document.getElementById('fixedPrepaidLeft').innerHTML = formatVndHtml(acc.prepaidLeft);
  const fTitle = document.getElementById('forecastFixedTitle');
  const endD = new Date(now.getFullYear(), now.getMonth() + 11, 1);
  if (fTitle) fTitle.textContent = `Lộ trình định phí 12 tháng (T${now.getMonth() + 1}/${String(now.getFullYear()).slice(-2)} – T${endD.getMonth() + 1}/${String(endD.getFullYear()).slice(-2)})`;
  draw12MonthForecast('forecastFixedCanvas', now);

  const container = document.getElementById('fixedList');
  if (!state.fixed_expenses.length) {
    container.innerHTML = `<div class="empty-state">Chưa có khoản chi cố định nào.<br/>Chọn mẫu <strong>Tiền nhà 6–12 tháng</strong> hoặc <strong>Lương nhân viên</strong> ở trên!</div>`;
    return;
  }

  container.innerHTML = state.fixed_expenses.map((f) => {
    const monthly = monthlyAllocated(f);
    const isCapex = f.kind === 'CAPEX_DEPRECIATION';
    const isMulti = f.kind === 'PREPAID_AMORTIZED' || isCapex;
    const rem = remainingPrepaidMonths(f, now);
    const dur = Math.max(1, Number(f.duration_months) || 1);
    const elapsed = Math.max(0, dur - rem);
    const pct = Math.min(100, Math.round((elapsed / dur) * 100));
    const badgeHtml = isCapex
      ? `<span class="badge coral">CAPEX • Khấu hao ${dur}T</span>`
      : (isMulti ? `<span class="badge cyan">Trả trước ${dur}T</span>` : `<span class="badge cyan">Cố định tháng</span>`);
    const endStr = f.end_date ? ` → T${new Date(f.end_date).getMonth() + 1}/${new Date(f.end_date).getFullYear()}` : ' (quanh năm)';
    const periodText = isMulti
      ? `Kỳ ${formatPeriodRange(f.start_date, dur)} (${dur} tháng) • Tổng ${formatVnd(f.total_amount)}`
      : `Hàng tháng từ T${new Date(f.start_date).getMonth() + 1}/${new Date(f.start_date).getFullYear()}${endStr}`;
    return `
      <div class="card fixed-clickable" style="margin-bottom:0;padding:18px;" onclick="editFixed('${f.id}')">
        <div class="card-head" style="margin-bottom:6px;">
          <div>
            <div style="margin-bottom:6px;">${badgeHtml}</div>
            <h2>${escapeHtml(f.title)}</h2>
            <p>${periodText}</p>
          </div>
          <div style="text-align:right;">
            <strong class="num" style="color:var(--coral)">${formatVnd(monthly)}/T</strong><br/>
            <button class="del-btn" onclick="event.stopPropagation(); deleteFixed('${f.id}')">Xóa</button>
          </div>
        </div>
        ${isMulti ? `
          <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          <div class="small" style="color:var(--cyan);font-weight:700;">${isCapex ? 'Đã khấu hao' : 'Đã phân bổ'} ${elapsed}/${dur} tháng • Còn lại ${rem} tháng (${formatVnd(remainingBookValue(f, now))})</div>
        ` : ''}
      </div>`;
  }).join('');
}

function renderMenuChips() {
  const html = state.menu_items.map((m) =>
    `<button class="menu-chip" onclick="editMenuItem('${m.id}')" title="Chạm để sửa hoặc xóa">${escapeHtml(m.name)} • ${shortVnd(m.unit_price)}</button>`
  ).join('');
  document.getElementById('menuChips').innerHTML = html || `<span class="muted small">Chưa có món nào — bấm Nạp 25 món mẫu hoặc + Thêm món.</span>`;

  document.getElementById('quickMenuPick').innerHTML = state.menu_items.slice(0, 14).map((m) =>
    `<button class="menu-chip" type="button" onclick="pickMenuForTx('${escapeAttr(m.name)}', ${m.unit_price})">${escapeHtml(m.name)} (${shortVnd(m.unit_price)})</button>`
  ).join('');
}

/* ==================== ACTIONS ==================== */
window.seedDemoData = function () {
  // Chặn tuyệt đối không nạp dữ liệu mẫu khi tài khoản đã có dữ liệu thật!
  if (state.transactions.length > 0 || state.fixed_expenses.length > 0) {
    showToast('Sổ đã có dữ liệu thật — không nạp dữ liệu mẫu.');
    return;
  }
  const now = new Date();
  const sampleDays = [0, 1, 2, 3, 4];
  const demoTxs = [
    { d: 0, type: 'INCOME', title: 'Coconut Coffee, Banana Cake (+2 món)', cat: 'REV_DINE_IN', pm: 'CASH', amt: 260000 },
    { d: 0, type: 'INCOME', title: 'Phòng Homestay & Cà phê sáng', cat: 'REV_ROOM', pm: 'BANK_TRANSFER', amt: 950000 },
    { d: 0, type: 'EXPENSE', title: 'Đi chợ nguyên liệu sáng', cat: 'EXP_INGREDIENTS', pm: 'CASH', amt: 420000 },
    { d: 1, type: 'INCOME', title: 'Cinnamon Rolls, Salt Coffee (+4 món)', cat: 'REV_DINE_IN', pm: 'BANK_TRANSFER', amt: 540000 },
    { d: 2, type: 'INCOME', title: 'Bán hàng tại quán (Cả ngày)', cat: 'REV_DINE_IN', pm: 'CASH', amt: 1350000 },
    { d: 2, type: 'EXPENSE', title: 'Mua sữa tươi & hạt cà phê', cat: 'EXP_INGREDIENTS', pm: 'BANK_TRANSFER', amt: 580000 },
    { d: 3, type: 'INCOME', title: 'Matcha Oat Milk, SD 10 (+3 món)', cat: 'REV_DINE_IN', pm: 'CASH', amt: 680000 },
    { d: 4, type: 'INCOME', title: 'Phòng Homestay cuối tuần', cat: 'REV_ROOM', pm: 'BANK_TRANSFER', amt: 1700000 },
  ];
  for (const s of demoTxs) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - s.d, 12, 0, 0);
    state.transactions.push({
      id: uuid(),
      type: s.type,
      payment_status: 'PAID',
      transaction_date: dt.getTime(),
      title: s.title,
      category_code: s.cat,
      payment_method: s.pm,
      has_red_invoice: 0,
      total_amount: s.amt,
      source: 'DEMO_SEED',
      notes: null,
      created_at: Date.now(),
      updated_at: Date.now(),
    });
  }
  if (!state.fixed_expenses.length) {
    const startMs = new Date(now.getFullYear(), now.getMonth(), 1, 12, 0, 0).getTime();
    state.fixed_expenses.push(
      { id: uuid(), title: 'Tiền thuê nhà 1 năm', category_code: 'EXP_RENT', kind: 'PREPAID_AMORTIZED', total_amount: 120000000, duration_months: 12, start_date: startMs, is_active: 1, notes: null },
      { id: uuid(), title: 'Lương nhân viên', category_code: 'EXP_LABOR', kind: 'MONTHLY_FIXED', total_amount: 7000000, duration_months: 1, start_date: startMs, is_active: 1, notes: null }
    );
  }
  saveState();
  renderAll();
  showToast('Đã nạp dữ liệu mẫu — mở tab Biểu đồ để xem ngay!');
};

window.selectHeatmapDay = function (day) {
  selectedHeatmapDay = day;
  renderCharts();
};

window.deleteTx = function (id) {
  const found = state.transactions.find((t) => t.id === id);
  if (!found) return;
  const doRemove = () => {
    lastDeletedTx = found;
    state.transactions = state.transactions.filter((t) => t.id !== id);
    saveState();
    renderAll();
    showToast(`Đã xóa "${found.title}"`, () => {
      if (lastDeletedTx) {
        state.transactions.push(lastDeletedTx);
        lastDeletedTx = null;
        saveState();
        renderAll();
        showToast('Đã hoàn tác!');
      }
    });
  };
  const rowEl = document.getElementById(`tx-row-${id}`);
  if (rowEl) {
    rowEl.classList.add('removing');
    setTimeout(doRemove, 220);
  } else {
    doRemove();
  }
};

window.editTx = function (id) {
  const tx = state.transactions.find((t) => t.id === id);
  if (!tx) return;
  editingDraftIndex = null;
  editingTxId = tx.id;
  modalTxType = tx.type;
  document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b.dataset.txType === tx.type));
  populateCategories();
  document.getElementById('txModalTitle').textContent = 'Chỉnh sửa giao dịch';
  document.getElementById('txTitle').value = tx.title || '';
  setMoneyInputValue('txAmount', tx.total_amount);
  document.getElementById('txDate').value = toIsoDate(tx.transaction_date);
  document.getElementById('txMethod').value = tx.payment_method || 'CASH';
  document.getElementById('txCategory').value = tx.category_code || CATEGORIES[tx.type][0].code;
  document.getElementById('txIngGroup').value = tx.ing_group || guessIngredientGroup(tx.title);
  document.getElementById('txIngQty').value = tx.ing_qty || '';
  document.getElementById('txIngUnit').value = tx.ing_unit || 'chai';
  document.getElementById('quickMenuPick').classList.toggle('hidden', tx.type !== 'INCOME');
  document.getElementById('btnDeleteTxInModal').classList.remove('hidden');
  document.getElementById('btnSaveTx').textContent = 'Cập nhật giao dịch';
  syncIngredientBoxVisibility();
  openModal('txModal');
};

window.editFixed = function (id) {
  const f = state.fixed_expenses.find((x) => x.id === id);
  if (!f) return;
  editingFixedId = f.id;
  modalFixedKind = f.kind;
  syncFixedKindUi();
  document.getElementById('fixedModalTitle').textContent = 'Chỉnh sửa khoản cố định / CAPEX';
  document.getElementById('fixedTitle').value = f.title || '';
  setMoneyInputValue('fixedAmount', f.total_amount);
  setMoneyInputValue('fixedSalvage', f.salvage_value);
  document.getElementById('fixedMonths').value = f.duration_months || 1;
  document.getElementById('fixedStartDate').value = toIsoDate(f.start_date);
  document.getElementById('fixedEndDate').value = f.end_date ? toIsoDate(f.end_date) : '';
  document.getElementById('fixedAlsoCash').checked = false;
  updateFixedPreview();
  openModal('fixedModal');
};

window.deleteFixed = function (id) {
  state.fixed_expenses = state.fixed_expenses.filter((f) => f.id !== id);
  saveState();
  renderAll();
  showToast('Đã xóa khoản cố định');
};

window.editMenuItem = function (id) {
  const m = state.menu_items.find((x) => x.id === id);
  if (!m) return;
  editingMenuId = m.id;
  menuModalMode = 'single';
  document.getElementById('menuModalTitle').textContent = 'Chỉnh sửa món trong thực đơn';
  document.getElementById('menuModeToggle').classList.add('hidden');
  document.getElementById('menuSingleForm').classList.remove('hidden');
  document.getElementById('menuBulkForm').classList.add('hidden');
  document.getElementById('menuItemName').value = m.name || '';
  setMoneyInputValue('menuItemPrice', m.unit_price);
  document.getElementById('menuItemCategory').value = m.category_code || 'REV_DINE_IN';
  document.getElementById('btnDeleteMenuItem').classList.remove('hidden');
  openModal('menuModal');
};

window.pickMenuForTx = function (name, price) {
  document.getElementById('txTitle').value = name;
  setMoneyInputValue('txAmount', price);
};

function populateCategories() {
  const sel = document.getElementById('txCategory');
  sel.innerHTML = CATEGORIES[modalTxType]
    .map((c) => `<option value="${c.code}">${c.label}</option>`)
    .join('');
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

function updateFixedPreview() {
  const amt = normalizeAmount(document.getElementById('fixedAmount').value);
  const salvage = modalFixedKind === 'CAPEX_DEPRECIATION'
    ? normalizeAmount(document.getElementById('fixedSalvage').value)
    : 0;
  const months = modalFixedKind !== 'MONTHLY_FIXED'
    ? Math.max(1, Number(document.getElementById('fixedMonths').value) || 1)
    : 1;
  const startIso = document.getElementById('fixedStartDate').value || toIsoDate(new Date());
  const startMs = new Date(startIso + 'T12:00:00').getTime();
  const depreciable = Math.max(0, amt - salvage);
  const monthly = roundThousand(depreciable / months);
  const weekly = roundThousand(monthly / 4.33);

  const lbl = document.getElementById('fixedMonthsLabel');
  if (lbl) lbl.textContent = `${months} tháng`;
  const slider = document.getElementById('fixedMonthsSlider');
  if (slider) slider.value = Math.min(60, Math.max(1, months));
  document.querySelectorAll('.qm-btn[data-qm]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.qm) === months);
  });

  const prefix = modalFixedKind === 'CAPEX_DEPRECIATION' ? 'Khấu hao CAPEX' : 'Phân bổ';
  if (modalFixedKind === 'MONTHLY_FIXED') {
    document.getElementById('fixedPreview').innerHTML =
      `${prefix}: <strong>${formatVnd(monthly)} / tháng</strong> (~${formatVnd(weekly)} / tuần)`;
    return;
  }

  const fakeItem = { kind: modalFixedKind, total_amount: amt, salvage_value: salvage, duration_months: months, start_date: startMs, is_active: 1 };
  const now = new Date();
  const elapsed = elapsedMonthsAt(fakeItem, now);
  const rem = remainingPrepaidMonths(fakeItem, now);
  const remVal = remainingBookValue(fakeItem, now);
  const rangeStr = formatPeriodRange(startMs, months);

  document.getElementById('fixedPreview').innerHTML =
    `<div>Kỳ áp dụng: <strong>${rangeStr}</strong> (${months} tháng)</div>` +
    `<div>${prefix}: <strong>${formatVnd(monthly)} / tháng</strong> (~${formatVnd(weekly)} / tuần)</div>` +
    `<div style="font-size:12px;opacity:0.85;margin-top:2px;">Tính đến T${now.getMonth() + 1}/${now.getFullYear()}: Đã qua ${elapsed}/${months} tháng • Còn lại ${rem} tháng (${formatVnd(remVal)})</div>`;
}

/* ==================== EXPORTS & GOOGLE DRIVE BACKUP ==================== */
function buildBackupPayload() {
  return {
    schema_version: 1,
    exported_at: new Date().toISOString(),
    business_name: state.business_name,
    transactions: state.transactions,
    fixed_expenses: state.fixed_expenses,
    menu_items: state.menu_items,
  };
}

function applyImportedPayload(data, skipCloud = false) {
  if (!data || !Array.isArray(data.transactions)) {
    throw new Error('File JSON không đúng cấu trúc Sổ Quán Ăn AI.');
  }
  if (data.business_name) state.business_name = data.business_name;
  state.transactions = data.transactions;
  if (Array.isArray(data.fixed_expenses)) state.fixed_expenses = data.fixed_expenses;
  if (Array.isArray(data.menu_items)) state.menu_items = data.menu_items;
  saveState(skipCloud);
  renderAll();
  if (!skipCloud) showToast(`Đã khôi phục ${state.transactions.length} giao dịch!`);
}

function exportCsv() {
  const rows = [['Ngay', 'Loai', 'Dien giai', 'Danh muc', 'Thanh toan', 'So tien (VND)']];
  const sorted = [...state.transactions].sort((a, b) => Number(a.transaction_date) - Number(b.transaction_date));
  let lastDay = '';
  for (const t of sorted) {
    const day = formatShortDate(t.transaction_date);
    if (day !== lastDay) {
      if (lastDay) rows.push(['', '', '', '', '', '']);
      rows.push([`=== NGAY ${day} ===`, '', '', '', '', '']);
      lastDay = day;
    }
    rows.push([
      day,
      t.type === 'INCOME' ? 'Thu' : 'Chi',
      `"${(t.title || '').replace(/"/g, '""')}"`,
      categoryLabel(t.category_code),
      t.payment_method,
      t.total_amount,
    ]);
  }
  const csv = '\uFEFF' + rows.map((r) => r.join(',')).join('\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `So_Thu_Chi_${toIsoDate(new Date())}.csv`);
  showToast('Đã xuất file Excel (.csv) tách theo ngày!');
}

function exportChartsPng() {
  // Xuất ảnh PNG tổng kết tháng độ phân giải cao (gửi Zalo cực nét)
  const now = new Date();
  const acc = summarizeMonth(now);
  const c = document.createElement('canvas');
  c.width = 1080;
  c.height = 680;
  const ctx = c.getContext('2d');

  // Nền gradient pastel Ocean Cyan -> Mist -> Coral-Peach
  const bg = ctx.createLinearGradient(0, 0, 1080, 680);
  bg.addColorStop(0, '#DDF1FB');
  bg.addColorStop(0.55, '#F5F8FA');
  bg.addColorStop(1, '#FCE4DC');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1080, 680);

  ctx.fillStyle = '#22576D';
  ctx.font = '800 26px -apple-system, sans-serif';
  ctx.fillText(`BÁO CÁO TÀI CHÍNH THÁNG ${acc.month}/${acc.year}`, 56, 78);

  ctx.fillStyle = '#18242B';
  ctx.font = '800 44px -apple-system, sans-serif';
  ctx.fillText(state.business_name, 56, 134);

  const cards = [
    { label: 'DOANH THU THÁNG', val: formatVnd(acc.income), color: '#22576D' },
    { label: 'CHI PHÍ (ĐÃ PHÂN BỔ)', val: formatVnd(acc.amortizedExp), color: '#A63826' },
    { label: 'LÃI / LỖ THỰC CHẤT', val: `${acc.amortizedProfit >= 0 ? '+' : '-'}${formatVnd(Math.abs(acc.amortizedProfit))}`, color: acc.amortizedProfit >= 0 ? '#22576D' : '#A63826' },
    { label: 'ĐIỂM HÒA VỐN / NGÀY', val: formatVnd(acc.dailyBreakEven), color: '#18242B' },
  ];
  cards.forEach((card, i) => {
    const x = 56 + (i % 2) * 496;
    const y = 180 + Math.floor(i / 2) * 185;
    ctx.fillStyle = '#FFFFFF';
    roundRect(ctx, x, y, 470, 158, 30);
    ctx.fill();
    ctx.fillStyle = '#5A6B75';
    ctx.font = '700 20px -apple-system, sans-serif';
    ctx.fillText(card.label, x + 28, y + 52);
    ctx.fillStyle = card.color;
    ctx.font = '800 38px -apple-system, sans-serif';
    ctx.fillText(card.val, x + 28, y + 114);
  });

  ctx.fillStyle = '#5A6B75';
  ctx.font = '600 20px -apple-system, sans-serif';
  ctx.fillText(`Xuất từ Sổ Quán Ăn AI • Ngày ${formatShortDate(now)}`, 56, 616);

  c.toBlob((blob) => {
    downloadBlob(blob, `Bao_Cao_Thang_${acc.month}_${acc.year}.png`);
    showToast('Đã xuất ảnh báo cáo PNG sắc nét!');
  });
}

function roundRect(ctx, x, y, w, h, r) {
  const safeW = Math.max(0, w);
  const safeH = Math.max(0, h);
  const rad = Math.max(0, Math.min(r, safeW / 2, safeH / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + safeW, y, x + safeW, y + safeH, rad);
  ctx.arcTo(x + safeW, y + safeH, x, y + safeH, rad);
  ctx.arcTo(x, y + safeH, x, y, rad);
  ctx.arcTo(x, y, x + safeW, y, rad);
  ctx.closePath();
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function validateGoogleClientId(raw) {
  const cleaned = String(raw || '').trim().replace(/^["']|["']$/g, '');
  if (!cleaned) {
    return { ok: false, cleaned, error: 'Chưa nhập Google OAuth Client ID. Mở hướng dẫn 4 bước bên dưới hoặc dùng nút Tải file Backup (.json) miễn phí không cần cấu hình.' };
  }
  if (cleaned.startsWith('AIza')) {
    return { ok: false, cleaned, error: 'Bạn đang dán nhầm API Key (AIza...). Cần dán OAuth Client ID có dạng 123456789-xxxx.apps.googleusercontent.com.' };
  }
  if (!/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(cleaned)) {
    return { ok: false, cleaned, error: 'Client ID chưa đúng chuẩn Google OAuth (thiếu mã số Project ID ở đầu hoặc đuôi .apps.googleusercontent.com). VD đúng: 123456789012-abcxyz.apps.googleusercontent.com' };
  }
  return { ok: true, cleaned, error: null };
}

async function ensureGoogleDriveToken() {
  if (driveAccessToken) return driveAccessToken;
  const check = validateGoogleClientId(state.google_client_id);
  if (!check.ok) throw new Error(check.error);
  if (!window.google || !google.accounts || !google.accounts.oauth2) {
    throw new Error('Chưa tải được Google Identity Services (kiểm tra kết nối mạng).');
  }
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: check.cleaned,
      scope: 'https://www.googleapis.com/auth/drive.file',
      callback: (resp) => {
        if (resp.error) reject(new Error(resp.error));
        else {
          driveAccessToken = resp.access_token;
          resolve(driveAccessToken);
        }
      },
    });
    client.requestAccessToken({ prompt: 'consent' });
  });
}

async function findDriveBackupFileId(token) {
  const q = encodeURIComponent(`name='${DRIVE_FILE_NAME}' and trashed=false`);
  const resp = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,modifiedTime)`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = await resp.json();
  return data.files && data.files.length ? data.files[0].id : null;
}

async function syncUploadGoogleDrive(silent = false) {
  const statusEl = document.getElementById('driveStatus');
  try {
    if (!silent && statusEl) statusEl.textContent = 'Đang kết nối Google Drive...';
    const token = await ensureGoogleDriveToken();
    const existingId = await findDriveBackupFileId(token);
    const jsonText = JSON.stringify(buildBackupPayload(), null, 2);

    const metadata = { name: DRIVE_FILE_NAME, mimeType: 'application/json' };
    const form = new FormData();
    form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
    form.append('file', new Blob([jsonText], { type: 'application/json' }));

    const url = existingId
      ? `https://www.googleapis.com/upload/drive/v3/files/${existingId}?uploadType=multipart`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart';
    const method = existingId ? 'PATCH' : 'POST';

    const resp = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    if (statusEl) {
      statusEl.textContent = `${silent ? 'Auto-Sync' : 'Đã đồng bộ'} Google Drive lúc ${new Date().toLocaleTimeString('vi-VN')}!`;
    }
    if (!silent) showToast('Đã đẩy dữ liệu lên Google Drive!');
  } catch (e) {
    if (statusEl) statusEl.textContent = `Lỗi: ${e.message}`;
    if (!silent) showToast('Chưa đồng bộ được Google Drive');
  }
}

async function syncDownloadGoogleDrive() {
  const statusEl = document.getElementById('driveStatus');
  try {
    statusEl.textContent = 'Đang tìm file backup trên Google Drive...';
    const token = await ensureGoogleDriveToken();
    const fileId = await findDriveBackupFileId(token);
    if (!fileId) throw new Error(`Chưa có file ${DRIVE_FILE_NAME} trên Google Drive.`);

    const resp = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const data = await resp.json();
    applyImportedPayload(data);
    statusEl.textContent = `Đã tải & khôi phục từ Google Drive lúc ${new Date().toLocaleTimeString('vi-VN')}!`;
  } catch (e) {
    statusEl.textContent = `Lỗi: ${e.message}`;
    showToast('Chưa tải được từ Google Drive');
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function escapeAttr(s) { return String(s || '').replace(/'/g, "\\'"); }

/* ==================== INIT EVENTS ==================== */
function init() {
  const titles = {
    ledger: 'Sổ thu chi',
    charts: 'Biểu đồ',
    fixed: 'Chi cố định',
    backup: 'Sao lưu & Drive',
  };

  // Bộ giải thích công thức cho nút (i)
  const INFO_EXPLAINERS = {
    profit_mode: {
      title: 'Lãi thực chất (Phân bổ) vs Dòng tiền thực',
      desc: 'Hai góc nhìn kế toán quan trọng nhất cho chủ quán ăn & homestay:',
      formula: '• Lãi thực chất = Doanh thu tháng − (Chi vận hành + Tiền nhà/Lương/CAPEX chia đều tháng)\n• Dòng tiền thực = Tiền thực thu − Tiền thực chi ra khỏi két/ngân hàng',
      why: 'Ví dụ: Tháng 1 bạn đóng 120 triệu tiền nhà cho cả năm. Ở góc nhìn Dòng tiền, tháng 1 âm 120 triệu (để khớp số dư ngân hàng). Ở góc nhìn Phân bổ, tháng 1 chỉ tính 10 triệu tiền nhà → bạn biết chính xác tháng đó quán làm ăn có lời thật hay không.',
    },
    breakeven: {
      title: '2 tầng Điểm hòa vốn (Vận hành vs Toàn phần)',
      desc: 'Định phí giữa các tháng thay đổi khi hết kỳ trả trước, hết khấu hao máy hoặc tăng/giảm nhân sự theo mùa:',
      formula: '• Tầng 1 — Hòa vốn vận hành = Tiền nhà + Lương tháng (mốc sống còn không chảy máu tiền mặt)\n• Tầng 2 — Hòa vốn toàn phần = Vận hành + Khấu hao CAPEX máy móc (mốc hoàn vốn đầu tư)',
      why: 'Đo theo Tuần (÷ 4,33) hoặc Tháng giúp tránh lo lắng giả tạo ở những ngày thường vắng khách vì cuối tuần thường bù lại.',
    },
    fixed_monthly: {
      title: 'Chi cố định & Phân bổ tháng này',
      desc: 'Tổng số tiền bạn "mất chắc" mỗi tháng ngay cả khi chưa bán được ly cà phê nào.',
      formula: '= Lương & chi cố định tháng + (Tiền nhà trả trước ÷ n tháng) + (CAPEX máy móc − Thanh lý) ÷ n tháng',
      why: 'Giúp bạn nắm chắc định phí hàng tháng để định giá bán và đặt mục tiêu doanh thu.',
    },
    prepaid_left: {
      title: 'Giá trị chưa phân bổ (Trả trước & CAPEX)',
      desc: 'KHÔNG phải tiền mặt trong túi! Đây là phần giá trị của tiền nhà bạn đã đóng trước cho các tháng tương lai + giá trị sổ sách còn lại của máy móc/decor chưa khấu hao hết.',
      formula: '= Tổng [(Tổng tiền − Thanh lý) × (Số tháng còn lại ÷ Tổng kỳ hạn) + Thanh lý]',
      why: 'Ví dụ: Đóng 120tr tiền nhà 12 tháng, dùng xong tháng 1 (10tr) thì giá trị chưa phân bổ còn 110tr (11 tháng sắp tới). Con số này giảm dần đều mỗi tháng về 0.',
    },
    waterfall: {
      title: 'Biểu đồ Thác nước Lãi / Lỗ (Waterfall)',
      desc: 'Cho thấy trực quan 100% doanh thu tháng bị trừ dần vào những nhóm chi phí nào trước khi còn lại Lãi ròng.',
      formula: 'Doanh thu − Nguyên liệu − (Nhà, Lương & CAPEX) − Chi vận hành khác = Lãi ròng',
      why: 'Chỉ cần nhìn 2 giây là biết nguyên nhân lãi ít do nguyên liệu cao hay do định phí quá lớn.',
    },
    refill_cycle: {
      title: 'Dự đoán Chu kỳ Refill nguyên liệu',
      desc: 'Tự học tốc độ tiêu thụ của từng nguyên liệu dựa trên lịch sử các đợt nhập hàng và số lượng (chai / kg / hộp).',
      formula: '• Tốc độ tiêu thụ = Số ngày giữa các đợt nhập ÷ Số lượng đợt trước\n• Dự đoán đợt này = Số lượng vừa mua × Số ngày dùng / 1 đơn vị',
      why: 'Ví dụ: Lần trước mua 1 chai dầu olive dùng được 7 ngày → lần này mua 2 chai, app tự đoán sẽ dùng được ~14 ngày và báo cam khi còn dưới 2 ngày!',
    },
  };

  document.querySelectorAll('[data-info]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const info = INFO_EXPLAINERS[btn.dataset.info];
      if (!info) return;
      document.getElementById('infoModalTitle').textContent = info.title;
      document.getElementById('infoModalDesc').textContent = info.desc;
      document.getElementById('infoModalFormula').textContent = info.formula;
      document.getElementById('infoModalWhy').textContent = info.why;
      openModal('infoModal');
    });
  });

  const switchTab = (tabName) => {
    activeTab = tabName;
    document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-view').forEach((v) => v.classList.toggle('active', v.id === `tab-${tabName}`));
    document.getElementById('pageTitle').textContent = titles[tabName];
    requestAnimationFrame(() => {
      if (tabName === 'charts') renderCharts();
      if (tabName === 'fixed') renderFixed();
    });
  };

  let resizeTimer = null;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      if (activeTab === 'charts') renderCharts();
      else if (activeTab === 'fixed') renderFixed();
    }, 120);
  });

  document.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.getElementById('btnAccountPill').addEventListener('click', () => {
    document.getElementById('modalUserInput').value = state.account_name || '';
    renderAccountUi();
    openModal('accountModal');
  });

  // Intro & Onboarding 3-step controller
  let introStep = 0;
  const renderIntroStep = () => {
    document.querySelectorAll('.intro-step').forEach((el) => {
      el.classList.toggle('active', Number(el.dataset.introStep) === introStep);
    });
    document.querySelectorAll('#introDots .idot').forEach((el, idx) => {
      el.classList.toggle('active', idx === introStep);
    });
    document.getElementById('btnIntroPrev').style.visibility = introStep === 0 ? 'hidden' : 'visible';
    document.getElementById('btnIntroNext').style.display = introStep === 2 ? 'none' : 'inline-flex';
  };

  const openIntro = () => {
    introStep = 0;
    document.getElementById('introBusinessName').value = state.business_name || '';
    document.getElementById('introUserName').value = state.account_name || '';
    renderIntroStep();
    document.getElementById('introOverlay').classList.remove('hidden');
  };

  const finishIntro = (provider = 'LOCAL') => {
    const bName = document.getElementById('introBusinessName').value.trim();
    const uName = document.getElementById('introUserName').value.trim();
    if (bName) state.business_name = bName;
    if (uName) state.account_name = uName;
    state.account_provider = uName ? provider : state.account_provider;
    state.has_seen_intro = true;
    saveState();
    document.getElementById('introOverlay').classList.add('hidden');
    renderAll();
  };

  document.getElementById('btnIntroNext').addEventListener('click', () => {
    if (introStep < 2) {
      introStep++;
      renderIntroStep();
    }
  });
  document.getElementById('btnIntroPrev').addEventListener('click', () => {
    if (introStep > 0) {
      introStep--;
      renderIntroStep();
    }
  });
  document.getElementById('btnSkipIntro').addEventListener('click', () => finishIntro('GUEST'));
  document.getElementById('btnIntroCompleteLocal').addEventListener('click', () => {
    finishIntro('LOCAL');
    showToast('Chào mừng bạn đến với Sổ Quán Ăn AI!');
  });
  document.getElementById('btnIntroGoogleLogin').addEventListener('click', async () => {
    finishIntro('GOOGLE');
    if (state.google_client_id.trim()) {
      await syncDownloadGoogleDrive();
    } else {
      switchTab('backup');
      showToast('Dán Google Client ID ở đây để bật đồng bộ Drive 1 chạm!');
    }
  });

  document.getElementById('btnReplayIntro').addEventListener('click', openIntro);
  document.getElementById('btnModalReplayIntro').addEventListener('click', () => {
    closeModal('accountModal');
    openIntro();
  });

  document.getElementById('btnSaveAccountProfile').addEventListener('click', () => {
    const val = document.getElementById('modalUserInput').value.trim();
    state.account_name = val;
    if (!cloudUser) state.account_provider = val ? 'LOCAL' : 'GUEST';
    saveState();
    renderAccountUi();
    closeModal('accountModal');
    showToast('Đã cập nhật tên hiển thị!');
  });

  // Supabase Cloud Email + Password Sign In / Sign Up
  const handleCloudAuth = async (isSignUp) => {
    const msgEl = document.getElementById('cloudAuthMsg');
    const email = document.getElementById('cloudEmailInput').value.trim();
    const password = document.getElementById('cloudPasswordInput').value;
    if (!initSupabaseClient()) {
      msgEl.style.color = 'var(--coral)';
      msgEl.textContent = 'Chưa cấu hình Supabase URL & Anon Key. Vào tab Drive để dán 1 lần (2 phút, miễn phí 0đ).';
      return;
    }
    if (!email || password.length < 6) {
      msgEl.style.color = 'var(--coral)';
      msgEl.textContent = 'Nhập Email hợp lệ và mật khẩu từ 6 ký tự trở lên.';
      return;
    }
    msgEl.style.color = 'var(--cyan)';
    msgEl.textContent = isSignUp ? 'Đang tạo tài khoản Cloud...' : 'Đang đăng nhập Cloud...';
    try {
      const res = isSignUp
        ? await supabaseClient.auth.signUp({ email, password })
        : await supabaseClient.auth.signInWithPassword({ email, password });
      if (res.error) throw res.error;
      if (res.data && res.data.user) {
        cloudUser = res.data.user;
        state.account_provider = 'SUPABASE';
        if (!state.account_name) state.account_name = email.split('@')[0];
        saveState(true);
        await pullStateFromSupabase(true);
        await pushStateToSupabase(true);
        renderAll();
        closeModal('accountModal');
        showToast(isSignUp ? 'Đã tạo tài khoản & bật đồng bộ Cloud!' : 'Đã đăng nhập & khôi phục sổ từ Cloud!');
      } else {
        msgEl.textContent = 'Kiểm tra hộp thư Email để xác nhận đăng ký (nếu dự án bật Confirm Email).';
      }
    } catch (e) {
      msgEl.style.color = 'var(--coral)';
      msgEl.textContent = `Lỗi: ${e.message}`;
    }
  };

  document.getElementById('btnCloudSignIn').addEventListener('click', () => handleCloudAuth(false));
  document.getElementById('btnCloudSignUp').addEventListener('click', () => handleCloudAuth(true));

  document.getElementById('btnSaveSupabaseConfig').addEventListener('click', async () => {
    const url = document.getElementById('sbUrlInput').value.trim();
    const key = document.getElementById('sbKeyInput').value.trim();
    if (!url.startsWith('http') || !key) return showToast('Nhập đủ Project URL và Anon Key!');
    state.supabase_url = url;
    state.supabase_anon_key = key;
    saveState(true);
    initSupabaseClient();
    await restoreSupabaseSession();
    showToast('Đã lưu cấu hình Supabase Cloud! Bấm Đăng nhập để bắt đầu.');
  });

  document.getElementById('btnCopySupabaseSql').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      showToast('Đã copy SQL! Dán vào Supabase → SQL Editor → Run.');
    } catch (_) {
      showToast('Xem file supabase/migrations/002_webapp_cloud_state.sql');
    }
  });

  document.getElementById('btnCloudSyncNow').addEventListener('click', () => pushStateToSupabase(false));

  document.getElementById('driveAutoBackupToggle').addEventListener('change', (e) => {
    state.drive_auto_backup = e.target.checked;
    saveState(true);
    showToast(state.drive_auto_backup ? 'Đã bật tự động sao lưu ngầm lên Google Drive!' : 'Đã tắt Auto-Sync Drive');
  });

  document.getElementById('btnSignOutAccount').addEventListener('click', async () => {
    if (supabaseClient && cloudUser) {
      try { await supabaseClient.auth.signOut(); } catch (_) {}
    }
    cloudUser = null;
    state.account_name = '';
    state.account_provider = 'GUEST';
    driveAccessToken = null;
    saveState(true);
    renderAccountUi();
    closeModal('accountModal');
    showToast('Đã đăng xuất về chế độ dùng trên máy (Guest)');
  });

  // Phát hiện trình duyệt nhúng trong Zalo / Facebook / Messenger để cảnh báo sớm
  const ua = navigator.userAgent || '';
  if (/Zalo|FBAN|FBAV|Messenger|Instagram|Line\//i.test(ua)) {
    const banner = document.getElementById('inAppBanner');
    if (banner) banner.classList.remove('hidden');
  }
  const closeBannerBtn = document.getElementById('btnCloseInAppBanner');
  if (closeBannerBtn) {
    closeBannerBtn.addEventListener('click', () => document.getElementById('inAppBanner').classList.add('hidden'));
  }

  // Khôi phục IndexedDB dự phòng + khôi phục phiên Supabase Cloud
  recoverFromIndexedDbIfEmpty();
  setTimeout(restoreSupabaseSession, 400);

  if (!state.has_seen_intro) {
    openIntro();
  }

  document.querySelectorAll('[data-acc-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      accountingMode = btn.dataset.accMode;
      document.querySelectorAll('[data-acc-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      renderLedger();
    });
  });

  document.getElementById('datePicker').addEventListener('change', (e) => {
    selectedDateIso = e.target.value;
    filterAllDays = false;
    renderLedger();
  });
  document.getElementById('btnPrevDay').addEventListener('click', () => {
    const d = new Date(selectedDateIso);
    d.setDate(d.getDate() - 1);
    selectedDateIso = toIsoDate(d);
    filterAllDays = false;
    renderLedger();
  });
  document.getElementById('btnNextDay').addEventListener('click', () => {
    const d = new Date(selectedDateIso);
    d.setDate(d.getDate() + 1);
    selectedDateIso = toIsoDate(d);
    filterAllDays = false;
    renderLedger();
  });
  document.getElementById('btnToggleAllDays').addEventListener('click', () => {
    filterAllDays = !filterAllDays;
    renderLedger();
  });

  // Add Tx modal (Wise/Monzo 1-tap Ghi Thu / Ghi Chi — unified with Scan Draft edit)
  const openTxModalWithType = (type) => {
    editingDraftIndex = null;
    editingTxId = null;
    modalTxType = type;
    document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b.dataset.txType === type));
    populateCategories();
    document.getElementById('txModalTitle').textContent = type === 'INCOME' ? 'Ghi khoản Thu mới' : 'Ghi khoản Chi mới';
    document.getElementById('txTitle').value = '';
    document.getElementById('txAmount').value = '';
    document.getElementById('txDate').value = selectedDateIso;
    document.getElementById('txIngQty').value = '';
    document.getElementById('txIngUnit').value = 'chai';
    document.getElementById('quickMenuPick').classList.toggle('hidden', type !== 'INCOME');
    document.getElementById('btnDeleteTxInModal').classList.add('hidden');
    document.getElementById('btnSaveTx').textContent = 'Lưu vào sổ';
    syncIngredientBoxVisibility();
    openModal('txModal');
  };

  document.getElementById('btnQuickIncome').addEventListener('click', () => openTxModalWithType('INCOME'));
  document.getElementById('btnQuickExpense').addEventListener('click', () => openTxModalWithType('EXPENSE'));
  const quickIngBtn = document.getElementById('btnQuickAddIngredient');
  if (quickIngBtn) {
    quickIngBtn.addEventListener('click', () => openTxModalWithType('EXPENSE'));
  }

  document.getElementById('txCategory').addEventListener('change', syncIngredientBoxVisibility);
  document.getElementById('txTitle').addEventListener('input', () => {
    if (modalTxType === 'EXPENSE' && document.getElementById('txCategory').value === 'EXP_INGREDIENTS') {
      document.getElementById('txIngGroup').value = guessIngredientGroup(document.getElementById('txTitle').value);
    }
  });

  document.querySelectorAll('[data-tx-type]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalTxType = btn.dataset.txType;
      document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('quickMenuPick').classList.toggle('hidden', modalTxType !== 'INCOME');
      populateCategories();
      syncIngredientBoxVisibility();
    });
  });

  document.getElementById('btnDeleteTxInModal').addEventListener('click', () => {
    if (editingDraftIndex !== null && editingDraftIndex >= 0) {
      const idx = editingDraftIndex;
      editingDraftIndex = null;
      closeModal('txModal');
      window.removeScanDraft(idx);
      return;
    }
    if (editingTxId) {
      const id = editingTxId;
      editingTxId = null;
      closeModal('txModal');
      window.deleteTx(id);
    }
  });

  document.getElementById('btnSaveTx').addEventListener('click', () => {
    const title = document.getElementById('txTitle').value.trim();
    const amount = normalizeAmount(document.getElementById('txAmount').value);
    const dateIso = document.getElementById('txDate').value || selectedDateIso;
    const cat = document.getElementById('txCategory').value;
    const pm = document.getElementById('txMethod').value;
    if (!title || amount <= 0) return showToast('Vui lòng nhập tên món và số tiền!');

    // Chế độ chỉnh sửa / thêm dòng nháp ngay trong luồng Quét sổ (Unified Editor)
    if (editingDraftIndex !== null) {
      const draftObj = { title, total_amount: amount, dateIso, type: modalTxType, category_code: cat, payment_method: pm };
      if (editingDraftIndex === -1) {
        scanDrafts.push(draftObj);
        showToast('Đã thêm dòng vào danh sách duyệt!');
      } else {
        scanDrafts[editingDraftIndex] = draftObj;
        showToast('Đã cập nhật dòng quét!');
      }
      editingDraftIndex = null;
      closeModal('txModal');
      renderScanDrafts();
      return;
    }

    const nowMs = Date.now();
    const txMs = new Date(dateIso + 'T12:00:00').getTime();
    const isIng = modalTxType === 'EXPENSE' && cat === 'EXP_INGREDIENTS';
    const ingGroup = isIng ? (document.getElementById('txIngGroup').value || guessIngredientGroup(title)) : null;
    const ingQtyRaw = isIng ? Number(document.getElementById('txIngQty').value) : 0;
    const ingQty = ingQtyRaw > 0 ? ingQtyRaw : null;
    const ingUnit = (isIng && ingQty) ? (document.getElementById('txIngUnit').value || 'chai') : null;

    if (editingTxId) {
      state.transactions = state.transactions.map((t) =>
        t.id === editingTxId
          ? {
              ...t,
              type: modalTxType,
              transaction_date: txMs,
              title,
              category_code: cat,
              payment_method: pm,
              total_amount: amount,
              ing_group: ingGroup,
              ing_qty: ingQty,
              ing_unit: ingUnit,
              updated_at: nowMs,
            }
          : t
      );
      editingTxId = null;
    } else {
      state.transactions.push({
        id: uuid(),
        type: modalTxType,
        payment_status: 'PAID',
        transaction_date: txMs,
        title,
        category_code: cat,
        payment_method: pm,
        has_red_invoice: 0,
        total_amount: amount,
        ing_group: ingGroup,
        ing_qty: ingQty,
        ing_unit: ingUnit,
        source: 'WEB_PWA',
        notes: null,
        created_at: nowMs,
        updated_at: nowMs,
      });
    }
    saveState();
    closeModal('txModal');
    renderAll();
    showToast('Đã lưu vào sổ!');
  });

  // Daily sheet modal
  document.getElementById('btnOpenDailySheet').addEventListener('click', () => {
    document.getElementById('dailyDate').value = selectedDateIso;
    ['dailyRevCash', 'dailyRevBank', 'dailyRevRoom', 'dailyExpIng', 'dailyExpOther'].forEach((id) => {
      document.getElementById(id).value = '';
    });
    openModal('dailyModal');
  });

  document.getElementById('btnSaveDaily').addEventListener('click', () => {
    const dateIso = document.getElementById('dailyDate').value || selectedDateIso;
    const ms = new Date(dateIso + 'T12:00:00').getTime();
    const rows = [
      { id: 'dailyRevCash', type: 'INCOME', title: 'Bán hàng tại quán (Tiền mặt)', cat: 'REV_DINE_IN', pm: 'CASH' },
      { id: 'dailyRevBank', type: 'INCOME', title: 'Bán hàng chuyển khoản / VietQR', cat: 'REV_DINE_IN', pm: 'BANK_TRANSFER' },
      { id: 'dailyRevRoom', type: 'INCOME', title: 'Thu tiền phòng / Homestay', cat: 'REV_ROOM', pm: 'BANK_TRANSFER' },
      { id: 'dailyExpIng', type: 'EXPENSE', title: 'Đi chợ / Nguyên liệu ngày', cat: 'EXP_INGREDIENTS', pm: 'CASH' },
      { id: 'dailyExpOther', type: 'EXPENSE', title: 'Chi điện nước / Đá / Khác', cat: 'EXP_UTILITIES', pm: 'CASH' },
    ];
    let added = 0;
    for (const r of rows) {
      const amt = normalizeAmount(document.getElementById(r.id).value);
      if (amt <= 0) continue;
      state.transactions.push({
        id: uuid(),
        type: r.type,
        payment_status: 'PAID',
        transaction_date: ms,
        title: r.title,
        category_code: r.cat,
        payment_method: r.pm,
        has_red_invoice: 0,
        total_amount: amt,
        source: 'WEB_DAILY_FORM',
        notes: null,
        created_at: Date.now(),
        updated_at: Date.now(),
      });
      added++;
    }
    if (!added) return showToast('Hãy nhập ít nhất 1 khoản thu hoặc chi!');
    saveState();
    closeModal('dailyModal');
    renderAll();
    showToast(`Đã chốt sổ ngày (${added} dòng)!`);
  });

  // Fixed & CAPEX modal with interactive 1-60m slider
  window.syncFixedKindUi = () => {
    document.querySelectorAll('[data-fixed-kind]').forEach((b) => {
      b.classList.toggle('active', b.dataset.fixedKind === modalFixedKind);
    });
    const isMulti = modalFixedKind !== 'MONTHLY_FIXED';
    const isCapex = modalFixedKind === 'CAPEX_DEPRECIATION';
    document.getElementById('fixedMonthsWrap').style.display = isMulti ? 'block' : 'none';
    document.getElementById('fixedEndDateWrap').classList.toggle('hidden', isMulti);
    document.getElementById('capexHintBox').classList.toggle('hidden', !isCapex);
    document.getElementById('capexSalvageWrap').classList.toggle('hidden', !isCapex);
    document.getElementById('fixedAmountLabel').textContent = isCapex
      ? 'Giá mua thiết bị / Tổng đầu tư CAPEX (VNĐ)'
      : (isMulti ? 'Tổng số tiền đóng trước (VNĐ)' : 'Số tiền mỗi tháng (VNĐ)');
  };

  const openFixedWith = (kind, title = '', months = 12, suggestedAmt = '') => {
    editingFixedId = null;
    modalFixedKind = kind;
    syncFixedKindUi();
    document.getElementById('fixedModalTitle').textContent =
      kind === 'CAPEX_DEPRECIATION' ? 'Thêm tài sản đầu tư (CAPEX)' : 'Thêm chi cố định / trả trước';
    document.getElementById('fixedTitle').value = title;
    setMoneyInputValue('fixedAmount', suggestedAmt);
    document.getElementById('fixedSalvage').value = '';
    document.getElementById('fixedMonths').value = months;
    document.getElementById('fixedStartDate').value = toIsoDate(new Date());
    document.getElementById('fixedEndDate').value = '';
    document.getElementById('fixedAlsoCash').checked = kind !== 'MONTHLY_FIXED';
    updateFixedPreview();
    openModal('fixedModal');
  };

  document.getElementById('btnAddFixed').addEventListener('click', () => openFixedWith('PREPAID_AMORTIZED'));
  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = btn.dataset.preset;
      if (p === 'rent3') openFixedWith('PREPAID_AMORTIZED', 'Tiền thuê nhà 3 tháng', 3);
      else if (p === 'rent6') openFixedWith('PREPAID_AMORTIZED', 'Tiền thuê nhà 6 tháng', 6);
      else if (p === 'rent12') openFixedWith('PREPAID_AMORTIZED', 'Tiền thuê nhà 1 năm', 12);
      else if (p === 'staff') openFixedWith('MONTHLY_FIXED', 'Lương nhân viên', 1);
      else if (p === 'espresso') openFixedWith('CAPEX_DEPRECIATION', 'Máy pha cà phê & Máy xay', 36, '65000000');
      else if (p === 'fridge') openFixedWith('CAPEX_DEPRECIATION', 'Tủ lạnh / Tủ đông & Thiết bị bếp', 36, '18000000');
      else if (p === 'decor') openFixedWith('CAPEX_DEPRECIATION', 'Sửa chữa & Nội thất decor quán', 24, '80000000');
    });
  });

  document.querySelectorAll('[data-fixed-kind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      modalFixedKind = btn.dataset.fixedKind;
      if (modalFixedKind === 'CAPEX_DEPRECIATION' && Number(document.getElementById('fixedMonths').value) < 12) {
        document.getElementById('fixedMonths').value = 36;
      } else if (modalFixedKind === 'PREPAID_AMORTIZED' && Number(document.getElementById('fixedMonths').value) <= 1) {
        document.getElementById('fixedMonths').value = 6;
      }
      syncFixedKindUi();
      updateFixedPreview();
    });
  });

  document.getElementById('fixedMonthsSlider').addEventListener('input', (e) => {
    document.getElementById('fixedMonths').value = e.target.value;
    updateFixedPreview();
  });
  document.querySelectorAll('.qm-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('fixedMonths').value = btn.dataset.qm;
      updateFixedPreview();
    });
  });
  document.getElementById('fixedAmount').addEventListener('input', updateFixedPreview);
  document.getElementById('fixedSalvage').addEventListener('input', updateFixedPreview);
  document.getElementById('fixedMonths').addEventListener('input', updateFixedPreview);
  document.getElementById('fixedStartDate').addEventListener('change', updateFixedPreview);

  document.querySelectorAll('[data-start-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const now = new Date();
      let d;
      if (btn.dataset.startPreset === 'jan') d = new Date(now.getFullYear(), 0, 1);
      else if (btn.dataset.startPreset === 'prev') d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      else d = new Date(now.getFullYear(), now.getMonth(), 1);
      document.getElementById('fixedStartDate').value = toIsoDate(d);
      updateFixedPreview();
    });
  });

  document.getElementById('btnSaveFixed').addEventListener('click', () => {
    const title = document.getElementById('fixedTitle').value.trim();
    const amount = normalizeAmount(document.getElementById('fixedAmount').value);
    const salvage = modalFixedKind === 'CAPEX_DEPRECIATION'
      ? normalizeAmount(document.getElementById('fixedSalvage').value)
      : 0;
    const months = modalFixedKind !== 'MONTHLY_FIXED'
      ? Math.max(1, Number(document.getElementById('fixedMonths').value) || 1)
      : 1;
    const startIso = document.getElementById('fixedStartDate').value || toIsoDate(new Date());
    const startMs = new Date(startIso + 'T12:00:00').getTime();
    const endIso = modalFixedKind === 'MONTHLY_FIXED' ? (document.getElementById('fixedEndDate').value || '') : '';
    const endMs = endIso ? new Date(endIso + 'T12:00:00').getTime() : null;
    if (!title || amount <= 0) return showToast('Nhập tên khoản và số tiền hợp lệ!');

    if (editingFixedId) {
      state.fixed_expenses = state.fixed_expenses.map((f) =>
        f.id === editingFixedId
          ? {
              ...f,
              title,
              category_code: modalFixedKind === 'CAPEX_DEPRECIATION'
                ? 'EXP_OTHER'
                : (title.toLowerCase().includes('lương') ? 'EXP_LABOR' : 'EXP_RENT'),
              kind: modalFixedKind,
              total_amount: amount,
              salvage_value: salvage,
              duration_months: months,
              start_date: startMs,
              end_date: endMs,
            }
          : f
      );
      editingFixedId = null;
    } else {
      state.fixed_expenses.push({
        id: uuid(),
        title,
        category_code: modalFixedKind === 'CAPEX_DEPRECIATION'
          ? 'EXP_OTHER'
          : (title.toLowerCase().includes('lương') ? 'EXP_LABOR' : 'EXP_RENT'),
        kind: modalFixedKind,
        total_amount: amount,
        salvage_value: salvage,
        duration_months: months,
        start_date: startMs,
        end_date: endMs,
        is_active: 1,
        notes: null,
      });

      if (document.getElementById('fixedAlsoCash').checked) {
        const tagLabel = modalFixedKind === 'CAPEX_DEPRECIATION' ? `CAPEX ${months}T` : `Trả trước ${months}T`;
        state.transactions.push({
          id: uuid(),
          type: 'EXPENSE',
          payment_status: 'PAID',
          transaction_date: startMs,
          title: modalFixedKind !== 'MONTHLY_FIXED' ? `${title} (${tagLabel})` : title,
          category_code: modalFixedKind === 'CAPEX_DEPRECIATION' ? 'EXP_OTHER' : 'EXP_RENT',
          payment_method: 'BANK_TRANSFER',
          has_red_invoice: 0,
          total_amount: amount,
          source: 'FIXED_EXPENSE',
          notes: `${PREPAID_TAG} Phân bổ ${formatVnd(Math.round(Math.max(0, amount - salvage) / months))}/tháng`,
          created_at: Date.now(),
          updated_at: Date.now(),
        });
      }
    }

    saveState();
    closeModal('fixedModal');
    renderAll();
    showToast('Đã lưu khoản cố định & cập nhật Điểm hòa vốn!');
  });

  // Close modals (buttons, backdrop click, Escape key)
  document.querySelectorAll('[data-close-modal]').forEach((b) => {
    b.addEventListener('click', () => closeModal(b.dataset.closeModal));
  });
  document.querySelectorAll('.modal').forEach((m) => {
    m.addEventListener('click', (e) => {
      if (e.target === m) m.classList.add('hidden');
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      document.querySelectorAll('.modal').forEach((m) => m.classList.add('hidden'));
    }
  });

  // Exports
  document.getElementById('btnExportPng').addEventListener('click', exportChartsPng);
  document.getElementById('btnExportPdf').addEventListener('click', () => window.print());
  document.getElementById('btnExportCsv').addEventListener('click', exportCsv);

  // Backup & Drive
  document.getElementById('btnExportJson').addEventListener('click', () => {
    const json = JSON.stringify(buildBackupPayload(), null, 2);
    downloadBlob(new Blob([json], { type: 'application/json' }), `so_quan_an_backup_${toIsoDate(new Date())}.json`);
    showToast('Đã tải file Backup (.json)!');
  });

  document.getElementById('importJsonInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      applyImportedPayload(JSON.parse(text));
    } catch (err) {
      showToast('Lỗi đọc file: ' + err.message);
    }
    e.target.value = '';
  });

  const originCodeEl = document.getElementById('currentOriginCode');
  if (originCodeEl && window.location.origin.startsWith('http')) {
    originCodeEl.textContent = window.location.origin;
  }
  const copyOriginBtn = document.getElementById('btnCopyOrigin');
  if (copyOriginBtn) {
    copyOriginBtn.addEventListener('click', async () => {
      const orig = (originCodeEl && originCodeEl.textContent) || 'https://luffynguyen.github.io';
      try {
        await navigator.clipboard.writeText(orig);
        showToast(`Đã copy Origin: ${orig}`);
      } catch (_) {
        showToast(`Origin: ${orig}`);
      }
    });
  }

  document.getElementById('btnSaveClientId').addEventListener('click', () => {
    const raw = document.getElementById('googleClientIdInput').value;
    const check = validateGoogleClientId(raw);
    if (!check.ok) {
      document.getElementById('driveStatus').textContent = check.error;
      return showToast('Client ID chưa đúng định dạng!');
    }
    state.google_client_id = check.cleaned;
    driveAccessToken = null;
    saveState();
    document.getElementById('driveStatus').textContent = 'Client ID hợp lệ! Bấm Đẩy lên Drive để kết nối.';
    showToast('Đã lưu Google Client ID hợp lệ!');
  });
  document.getElementById('btnDriveUpload').addEventListener('click', syncUploadGoogleDrive);
  document.getElementById('btnDriveDownload').addEventListener('click', syncDownloadGoogleDrive);

  document.getElementById('btnSaveBusiness').addEventListener('click', () => {
    state.business_name = document.getElementById('businessNameInput').value.trim() || 'Quán Ăn & Homestay';
    saveState();
    renderAll();
    showToast('Đã lưu tên quán!');
  });

  document.getElementById('btnSeedMenu').addEventListener('click', () => {
    const existing = new Set(state.menu_items.map((m) => m.name.toLowerCase()));
    for (const item of DEFAULT_MENU) {
      if (!existing.has(item.name.toLowerCase())) {
        state.menu_items.push({ id: uuid(), name: item.name, aliases: '', unit_price: item.unit_price, category_code: 'REV_DINE_IN' });
      }
    }
    saveState();
    renderMenuChips();
    showToast('Đã nạp 25 món mẫu!');
  });

  // Menu modal (thay hoàn toàn browser prompt, hỗ trợ thêm 1 món / sửa món / import nhiều món)
  document.querySelectorAll('[data-menu-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      menuModalMode = btn.dataset.menuMode;
      document.querySelectorAll('[data-menu-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('menuSingleForm').classList.toggle('hidden', menuModalMode !== 'single');
      document.getElementById('menuBulkForm').classList.toggle('hidden', menuModalMode !== 'bulk');
    });
  });

  document.getElementById('btnAddMenuPrompt').addEventListener('click', () => {
    editingMenuId = null;
    menuModalMode = 'single';
    document.getElementById('menuModalTitle').textContent = 'Thêm món vào thực đơn';
    document.getElementById('menuModeToggle').classList.remove('hidden');
    document.querySelectorAll('[data-menu-mode]').forEach((b) => b.classList.toggle('active', b.dataset.menuMode === 'single'));
    document.getElementById('menuSingleForm').classList.remove('hidden');
    document.getElementById('menuBulkForm').classList.add('hidden');
    document.getElementById('menuItemName').value = '';
    document.getElementById('menuItemPrice').value = '';
    document.getElementById('menuBulkText').value = '';
    document.getElementById('btnDeleteMenuItem').classList.add('hidden');
    openModal('menuModal');
  });

  document.getElementById('btnSaveMenuItem').addEventListener('click', () => {
    if (menuModalMode === 'bulk' && !editingMenuId) {
      const raw = document.getElementById('menuBulkText').value.trim();
      if (!raw) return showToast('Vui lòng dán danh sách món!');
      let count = 0;
      for (const line of raw.split('\n')) {
        const m = line.trim().match(/^(.+?)\s*[-,:|]\s*(\d+(?:[.,]\d+)?)\s*k?$/i) || line.trim().match(/^(.+?)\s+(\d{2,6})\s*k?$/i);
        if (!m) continue;
        const name = m[1].trim();
        const price = normalizeAmount(m[2].replace(/[.,]/g, ''));
        if (name && price > 0) {
          state.menu_items.push({ id: uuid(), name, aliases: '', unit_price: price, category_code: 'REV_DINE_IN' });
          count++;
        }
      }
      if (!count) return showToast('Không đọc được dòng món hợp lệ (VD: Coconut Coffee - 70)');
      saveState();
      renderMenuChips();
      closeModal('menuModal');
      showToast(`Đã import ${count} món vào thực đơn!`);
      return;
    }

    const name = document.getElementById('menuItemName').value.trim();
    const price = normalizeAmount(document.getElementById('menuItemPrice').value);
    const cat = document.getElementById('menuItemCategory').value;
    if (!name || price <= 0) return showToast('Vui lòng nhập đầy đủ Tên món và Giá bán!');

    if (editingMenuId) {
      state.menu_items = state.menu_items.map((m) =>
        m.id === editingMenuId ? { ...m, name, unit_price: price, category_code: cat } : m
      );
      editingMenuId = null;
      showToast(`Đã cập nhật "${name}"!`);
    } else {
      state.menu_items.push({ id: uuid(), name, aliases: '', unit_price: price, category_code: cat });
      showToast(`Đã thêm "${name}" (${formatVnd(price)})!`);
    }
    saveState();
    renderMenuChips();
    closeModal('menuModal');
  });

  document.getElementById('btnDeleteMenuItem').addEventListener('click', () => {
    if (!editingMenuId) return;
    state.menu_items = state.menu_items.filter((m) => m.id !== editingMenuId);
    editingMenuId = null;
    saveState();
    renderMenuChips();
    closeModal('menuModal');
    showToast('Đã xóa món khỏi thực đơn');
  });

  // Live 1.000 dot formatting for all money inputs
  document.querySelectorAll('.money-input').forEach((inp) => {
    inp.addEventListener('input', () => {
      const formatted = formatMoneyInputString(inp.value);
      if (inp.value !== formatted) inp.value = formatted;
    });
  });

  // ==================== BULK PAPER SCAN (CÁCH 1: GEMINI 2.5 FLASH + UNIFIED REVIEW) ====================
  let scanMode = 'vision';
  let scanHint = 'INCOME';
  let scanDrafts = [];

  const syncGeminiKeyUi = (forceEdit = false) => {
    const hasKey = Boolean((state.gemini_api_key || '').trim()) && !forceEdit;
    document.getElementById('geminiReadyPill').classList.toggle('hidden', !hasKey);
    document.getElementById('geminiKeySetupBox').classList.toggle('hidden', hasKey);
    document.getElementById('scanGeminiKey').value = state.gemini_api_key || '';
  };

  const renderScanDrafts = () => {
    const wrap = document.getElementById('scanReviewWrap');
    const listEl = document.getElementById('scanDraftList');
    const commitBtn = document.getElementById('btnCommitScanDrafts');
    const titleEl = document.getElementById('scanReviewTitle');
    if (!scanDrafts.length) {
      wrap.classList.add('hidden');
      commitBtn.classList.add('hidden');
      return;
    }
    wrap.classList.remove('hidden');
    commitBtn.classList.remove('hidden');

    // Sắp xếp tách nhóm theo ngày giống hệt Sổ Thu Chi
    scanDrafts.sort((a, b) => (a.dateIso || '').localeCompare(b.dateIso || ''));
    const sum = scanDrafts.reduce((s, d) => s + (d.type === 'INCOME' ? Number(d.total_amount) : -Number(d.total_amount)), 0);
    titleEl.textContent = `ĐÃ TÁCH ${scanDrafts.length} DÒNG • ${sum >= 0 ? '+' : '-'}${formatVnd(Math.abs(sum))}`;
    commitBtn.textContent = `Lưu ${scanDrafts.length} dòng vào sổ`;

    let html = '';
    let lastDay = '';
    scanDrafts.forEach((d, i) => {
      const dKey = formatShortDate(d.dateIso);
      if (dKey !== lastDay) {
        lastDay = dKey;
        html += `<div class="date-divider num">Ngày ${dKey}</div>`;
      }
      const isInc = d.type === 'INCOME';
      const icSvg = isInc
        ? `<svg class="ic-fill sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.2"/><path d="M12 16a1 1 0 0 1-1-1V9.41l-2.3 2.3a1 1 0 0 1-1.4-1.42l4-4a1 1 0 0 1 1.4 0l4 4a1 1 0 0 1-1.4 1.42L13 9.41V15a1 1 0 0 1-1 1z" fill="currentColor"/></svg>`
        : `<svg class="ic-fill sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.2"/><path d="M12 8a1 1 0 0 1 1 1v5.59l2.3-2.3a1 1 0 0 1 1.4 1.42l-4 4a1 1 0 0 1-1.4 0l-4-4a1 1 0 0 1 1.4-1.42l2.3 2.3V9a1 1 0 0 1 1-1z" fill="currentColor"/></svg>`;
      html += `
        <div class="tx-card" id="draft-row-${i}" style="--i:${Math.min(i, 8)}" onclick="editScanDraft(${i})">
          <div class="tx-icon ${isInc ? 'income' : 'expense'}">${icSvg}</div>
          <div class="tx-body">
            <div class="tx-title">${escapeHtml(d.title)}</div>
            <div class="tx-meta">${categoryLabel(d.category_code)} • ${d.payment_method === 'BANK_TRANSFER' ? 'Chuyển khoản' : 'Tiền mặt'}</div>
          </div>
          <div class="tx-right">
            <div class="tx-amount num ${isInc ? 'income' : 'expense'}">${formatVndHtml(d.total_amount, isInc ? '+' : '-')}</div>
            <button type="button" class="del-btn" onclick="event.stopPropagation(); removeScanDraft(${i})">Xóa</button>
          </div>
        </div>`;
    });
    listEl.innerHTML = html;
  };

  window.editScanDraft = (idx) => {
    const d = scanDrafts[idx];
    if (!d) return;
    editingTxId = null;
    editingDraftIndex = idx;
    modalTxType = d.type;
    document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b.dataset.txType === d.type));
    populateCategories();
    document.getElementById('txModalTitle').textContent = 'Chỉnh sửa dòng quét';
    document.getElementById('txTitle').value = d.title || '';
    setMoneyInputValue('txAmount', d.total_amount);
    document.getElementById('txDate').value = d.dateIso || selectedDateIso;
    document.getElementById('txMethod').value = d.payment_method || 'CASH';
    document.getElementById('txCategory').value = d.category_code || CATEGORIES[d.type][0].code;
    document.getElementById('quickMenuPick').classList.toggle('hidden', d.type !== 'INCOME');
    document.getElementById('btnDeleteTxInModal').classList.remove('hidden');
    document.getElementById('btnSaveTx').textContent = 'Cập nhật dòng quét';
    openModal('txModal');
  };

  window.removeScanDraft = (idx) => {
    const item = scanDrafts[idx];
    if (!item) return;
    const doRemove = () => {
      lastDeletedDraft = { item, idx };
      scanDrafts.splice(idx, 1);
      renderScanDrafts();
      showToast(`Đã xóa "${item.title}"`, () => {
        if (lastDeletedDraft) {
          scanDrafts.splice(lastDeletedDraft.idx, 0, lastDeletedDraft.item);
          lastDeletedDraft = null;
          renderScanDrafts();
          showToast('Đã hoàn tác!');
        }
      });
    };
    const rowEl = document.getElementById(`draft-row-${idx}`);
    if (rowEl) {
      rowEl.classList.add('removing');
      setTimeout(doRemove, 220);
    } else {
      doRemove();
    }
  };

  const autocorrectWebItem = (raw) => {
    let s = String(raw || '').trim().replace(/^[\d.:,\-*+]+\s*/, '');
    s = s.replace(/^[il](?=[a-z]{3,})/i, '');
    const fixes = {
      cofe: 'Coffee', coffe: 'Coffee', cofee: 'Coffee', ffee: 'Coffee',
      cinemon: 'Cinnamon', cinamon: 'Cinnamon', rols: 'Rolls',
      choclate: 'Chocolate', bananu: 'Banana', macha: 'Matcha',
    };
    const fixed = s.split(/\s+/).map((w) => {
      const lw = w.toLowerCase();
      if (fixes[lw]) return fixes[lw];
      return w ? w[0].toUpperCase() + w.slice(1) : '';
    }).join(' ').trim();
    const low = fixed.toLowerCase();
    const match = state.menu_items.find((m) => m.name.toLowerCase() === low || low.includes(m.name.toLowerCase()));
    return match ? match.name : fixed;
  };

  const parseBulkOcrLines = (rawText) => {
    const out = [];
    let curDate = selectedDateIso;
    const type = scanHint === 'EXPENSE' ? 'EXPENSE' : 'INCOME';
    const cat = type === 'EXPENSE' ? 'EXP_INGREDIENTS' : 'REV_DINE_IN';
    for (const rawLine of rawText.split('\n')) {
      const line = rawLine.trim().replace(/\b(\d+)[oO]+\b/g, (m, d) => d + '0'.repeat(m.length - d.length));
      if (!line) continue;
      const dm = line.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/);
      if (dm) {
        const y = dm[3] ? (dm[3].length === 2 ? 2000 + Number(dm[3]) : Number(dm[3])) : new Date().getFullYear();
        const safeY = (y < 2020 || y > 2035) ? new Date().getFullYear() : y;
        curDate = `${safeY}-${String(dm[2]).padStart(2, '0')}-${String(dm[1]).padStart(2, '0')}`;
        continue;
      }
      const m = line.match(/^(.*?)\s*[:\-–]?\s*(\d+(?:[.,]\d{3})+|\d{2,6})\s*k?(?:\s*\/\s*\d+)?\s*(?:đ|vnd)?$/i);
      if (!m) continue;
      const title = autocorrectWebItem(m[1]);
      const amt = normalizeAmount(m[2]);
      if (title.length >= 2 && amt >= 1000) {
        out.push({ title, total_amount: amt, dateIso: curDate, type, category_code: cat, payment_method: /\bck\b/i.test(line) ? 'BANK_TRANSFER' : 'CASH' });
      }
    }
    return out;
  };

  const compressImageToBase64 = (file) => new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const maxDim = 1400;
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.82).split(',')[1]);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Không đọc được ảnh.')); };
    img.src = url;
  });

  document.getElementById('btnOpenScanModal').addEventListener('click', () => {
    syncGeminiKeyUi(false);
    document.getElementById('scanErrorMsg').textContent = '';
    document.getElementById('scanProgressBar').classList.add('hidden');
    renderScanDrafts();
    openModal('scanModal');
  });

  document.getElementById('btnEditGeminiKey').addEventListener('click', () => syncGeminiKeyUi(true));

  document.getElementById('btnSaveGeminiKey').addEventListener('click', async () => {
    const key = document.getElementById('scanGeminiKey').value.trim();
    const errEl = document.getElementById('scanErrorMsg');
    if (!key) {
      errEl.textContent = 'Vui lòng dán Gemini API Key (AIza...) trước.';
      return;
    }
    errEl.textContent = '';
    const prog = document.getElementById('scanProgressBar');
    const msg = document.getElementById('scanStatusMsg');
    prog.classList.remove('hidden');
    msg.textContent = 'Đang kiểm tra kết nối Gemini 2.5 Flash...';
    try {
      const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash?key=${encodeURIComponent(key)}`);
      if (!resp.ok) throw new Error(`Key chưa hợp lệ (mã ${resp.status})`);
      state.gemini_api_key = key;
      saveState();
      syncGeminiKeyUi(false);
      showToast('Gemini 2.5 Flash đã sẵn sàng!');
    } catch (e) {
      errEl.textContent = `Lỗi kiểm tra Key: ${e.message}`;
    } finally {
      prog.classList.add('hidden');
    }
  });

  document.getElementById('btnAddMissingDraft').addEventListener('click', () => {
    editingTxId = null;
    editingDraftIndex = -1;
    const t = scanHint === 'EXPENSE' ? 'EXPENSE' : 'INCOME';
    modalTxType = t;
    document.querySelectorAll('[data-tx-type]').forEach((b) => b.classList.toggle('active', b.dataset.txType === t));
    populateCategories();
    document.getElementById('txModalTitle').textContent = 'Thêm dòng vào kết quả quét';
    document.getElementById('txTitle').value = '';
    document.getElementById('txAmount').value = '';
    document.getElementById('txDate').value = selectedDateIso;
    document.getElementById('quickMenuPick').classList.toggle('hidden', t !== 'INCOME');
    document.getElementById('btnDeleteTxInModal').classList.add('hidden');
    document.getElementById('btnSaveTx').textContent = 'Thêm vào danh sách duyệt';
    openModal('txModal');
  });

  document.querySelectorAll('[data-scan-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      scanMode = btn.dataset.scanMode;
      document.querySelectorAll('[data-scan-mode]').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('scanVisionPane').classList.toggle('hidden', scanMode !== 'vision');
      document.getElementById('scanTextPane').classList.toggle('hidden', scanMode !== 'text');
    });
  });

  document.querySelectorAll('[data-scan-hint]').forEach((btn) => {
    btn.addEventListener('click', () => {
      scanHint = btn.dataset.scanHint;
      document.querySelectorAll('[data-scan-hint]').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('btnParseScanText').addEventListener('click', () => {
    const raw = document.getElementById('scanRawText').value.trim();
    if (!raw) return showToast('Vui lòng dán văn bản từ Zalo hoặc Live Text!');
    scanDrafts = scanDrafts.concat(parseBulkOcrLines(raw));
    renderScanDrafts();
    if (!scanDrafts.length) showToast('Không tìm thấy dòng có tên món và số tiền.');
  });

  document.getElementById('scanPhotoInput').addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!files.length) return;
    const key = (state.gemini_api_key || document.getElementById('scanGeminiKey').value || '').trim();
    const errEl = document.getElementById('scanErrorMsg');
    const prog = document.getElementById('scanProgressBar');
    const msg = document.getElementById('scanStatusMsg');
    const thumbsEl = document.getElementById('scanThumbs');

    if (!key) {
      syncGeminiKeyUi(true);
      errEl.textContent = 'Vui lòng dán Gemini API Key (miễn phí tại aistudio.google.com/apikey) ở trên rồi bấm Lưu.';
      return showToast('Chưa có Gemini API Key!');
    }
    state.gemini_api_key = key;
    saveState();
    syncGeminiKeyUi(false);

    // Hiển thị ảnh thumbnail các trang vừa chọn
    thumbsEl.innerHTML = '';
    thumbsEl.classList.remove('hidden');
    for (const f of files) {
      const im = document.createElement('img');
      im.src = URL.createObjectURL(f);
      thumbsEl.appendChild(im);
    }

    errEl.textContent = '';
    prog.classList.remove('hidden');
    let totalAdded = 0;

    try {
      const menuHint = state.menu_items.length
        ? 'SHOP MENU: ' + state.menu_items.slice(0, 60).map((m) => `${m.name} (${m.unit_price})`).join(', ')
        : '';

      for (let i = 0; i < files.length; i++) {
        msg.textContent = `Đang đọc trang ${i + 1}/${files.length} bằng Gemini 2.5 Flash...`;
        const b64 = await compressImageToBase64(files[i]);
        const prompt = `Read ALL columns of this Vietnamese/English handwritten shop notebook photo. Ignore crossed-out items. Round amounts to multiples of 1000 VND (e.g. 70 -> 70000). Page hint: ${scanHint}. ${menuHint}. Return ONLY JSON: {"entries":[{"date":"YYYY-MM-DD","type":"INCOME"|"EXPENSE","title":"Item name","amount":70000,"payment_method":"CASH"|"BANK_TRANSFER"}]}`;

        const resp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }, { inlineData: { mimeType: 'image/jpeg', data: b64 } }] }],
            generationConfig: { temperature: 0.1, responseMimeType: 'application/json' },
          }),
        });
        if (!resp.ok) throw new Error(`Gemini API lỗi (${resp.status}) ở ảnh ${i + 1}`);
        const data = await resp.json();
        let txt = (data.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('\n').trim();
        txt = txt.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
        const parsed = JSON.parse(txt);
        const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
        const batch = entries.map((item) => {
          const t = scanHint === 'INCOME' ? 'INCOME' : (scanHint === 'EXPENSE' ? 'EXPENSE' : (item.type === 'EXPENSE' ? 'EXPENSE' : 'INCOME'));
          return {
            title: autocorrectWebItem(item.title || 'Món bán'),
            total_amount: normalizeAmount(item.amount),
            dateIso: /^\d{4}-\d{2}-\d{2}$/.test(item.date || '') ? item.date : selectedDateIso,
            type: t,
            category_code: t === 'EXPENSE' ? 'EXP_INGREDIENTS' : 'REV_DINE_IN',
            payment_method: item.payment_method === 'BANK_TRANSFER' ? 'BANK_TRANSFER' : 'CASH',
          };
        }).filter((d) => d.total_amount > 0);

        scanDrafts = scanDrafts.concat(batch);
        totalAdded += batch.length;
        renderScanDrafts();
      }
      showToast(`Đã quét xong ${totalAdded} dòng từ ${files.length} ảnh!`);
    } catch (err) {
      errEl.textContent = `Lỗi quét ảnh: ${err.message}`;
      showToast('Chưa quét được ảnh — kiểm tra API Key!');
    } finally {
      prog.classList.add('hidden');
    }
  });

  document.getElementById('btnClearScanDrafts').addEventListener('click', () => {
    scanDrafts = [];
    renderScanDrafts();
  });

  document.getElementById('btnCommitScanDrafts').addEventListener('click', () => {
    if (!scanDrafts.length) return;
    const nowMs = Date.now();
    for (const d of scanDrafts) {
      state.transactions.push({
        id: uuid(),
        type: d.type,
        payment_status: 'PAID',
        transaction_date: new Date(d.dateIso + 'T12:00:00').getTime(),
        title: d.title,
        category_code: d.category_code,
        payment_method: d.payment_method,
        has_red_invoice: 0,
        total_amount: d.total_amount,
        source: scanMode === 'vision' ? 'WEB_GEMINI_SCAN' : 'WEB_TEXT_SCAN',
        notes: null,
        created_at: nowMs,
        updated_at: nowMs,
      });
    }
    const count = scanDrafts.length;
    scanDrafts = [];
    saveState();
    closeModal('scanModal');
    renderAll();
    showToast(`Đã lưu ${count} dòng quét vào sổ!`);
  });

  document.querySelectorAll('[data-be-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      breakEvenPeriod = btn.dataset.bePeriod;
      document.querySelectorAll('[data-be-period]').forEach((b) => {
        b.classList.toggle('active', b.dataset.bePeriod === breakEvenPeriod);
      });
      renderLedger();
      renderCharts();
    });
  });

  // Register Service Worker v20 & auto-reload once when a new UI version takes control
  if ('serviceWorker' in navigator) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register('./sw.js?v=20').then((reg) => reg.update()).catch(() => {});
  }

  renderAll();
}

document.addEventListener('DOMContentLoaded', init);
