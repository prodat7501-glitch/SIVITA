/**
 * SIVITA — Sistem Informasi Validasi Data
 * Frontend SPA terhubung ke Vercel Serverless API (/api/sivita)
 */

const API_URL = "/api/sivita";
const STORAGE_TOKEN_KEY = "sivita_session_token";
const STORAGE_USER_KEY = "sivita_session_user";
const STORAGE_COLS_KEY = "sivita_visible_cols";

const TABLE_COLUMNS = [
  { key: "dpid", label: "DPID" },
  { key: "nkk", label: "NKK" },
  { key: "nik", label: "NIK" },
  { key: "nama", label: "NAMA" },
  { key: "aksi", label: "AKSI" },
  { key: "tempat_lahir", label: "TEMPAT_LAHIR" },
  { key: "tanggal_lahir", label: "TANGGAL_LAHIR" },
  { key: "kelamin", label: "KELAMIN" },
  { key: "sts_kawin", label: "STS_KAWIN" },
  { key: "alamat", label: "ALAMAT" },
  { key: "rt", label: "RT" },
  { key: "rw", label: "RW" },
  { key: "kelurahan", label: "KELURAHAN" },
  { key: "kecamatan", label: "KECAMATAN" },
  { key: "kecamatan_master", label: "KECAMATAN (BASIS DATA)", defaultHidden: true },
  { key: "kelurahan_master", label: "KELURAHAN (BASIS DATA)", defaultHidden: true },
  { key: "kab_kota", label: "KABUPATEN/KOTA" },
  { key: "provinsi", label: "PROVINSI" },
  { key: "disabilitas", label: "DISABILITAS" },
  { key: "ektp", label: "EKTP" },
  { key: "keterangan", label: "KETERANGAN" },
  { key: "sumber", label: "SUMBER" },
  { key: "tps", label: "TPS" },
  { key: "updated_at", label: "UPDATED_AT" },
  { key: "kategori_data", label: "KATEGORI DATA" },
  { key: "kesimpulan", label: "KESIMPULAN" },
  { key: "status", label: "STATUS" },
];

function getDefaultVisibleCols() {
  return new Set(TABLE_COLUMNS.filter((c) => !c.defaultHidden).map((c) => c.key));
}

let visibleCols = getDefaultVisibleCols();

function loadVisibleCols() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_COLS_KEY) || "null");
    if (Array.isArray(saved)) {
      const validKeys = new Set(TABLE_COLUMNS.map((c) => c.key));
      const filtered = saved.filter((k) => validKeys.has(k));
      visibleCols = new Set(filtered);
      // Tampilkan kolom baru secara otomatis sekali bagi pengguna lama (kecuali yang defaultHidden)
      let changed = false;
      if (!localStorage.getItem("sivita_cols_migrated_dpid")) {
        visibleCols.add("dpid");
        localStorage.setItem("sivita_cols_migrated_dpid", "1");
        changed = true;
      }
      if (!localStorage.getItem("sivita_cols_migrated_v3_basis")) {
        ["disabilitas", "ektp", "keterangan", "sumber", "tps"].forEach((k) => visibleCols.add(k));
        localStorage.setItem("sivita_cols_migrated_v3_basis", "1");
        changed = true;
      }
      if (changed) saveVisibleCols();
      return;
    }
  } catch {}
  visibleCols = getDefaultVisibleCols();
}

function saveVisibleCols() {
  try {
    localStorage.setItem(STORAGE_COLS_KEY, JSON.stringify(Array.from(visibleCols)));
  } catch {}
}

function getVisibleColCount() {
  return 1 + visibleCols.size; // 1 untuk kolom No
}

function applyColumnVisibility() {
  const table = $("dwh-table");
  if (!table) return;
  TABLE_COLUMNS.forEach((c) => {
    const hidden = !visibleCols.has(c.key);
    table.querySelectorAll(`[data-col="${c.key}"]`).forEach((el) => {
      el.classList.toggle("col-hidden", hidden);
    });
  });

  // Hitung ulang posisi left sticky (No -> DPID -> NKK -> NIK -> NAMA) jika DPID/NKK/NIK disembunyikan
  let leftPx = 60; // Lebar kolom No
  const dpidVisible = visibleCols.has("dpid");
  const nkkVisible = visibleCols.has("nkk");
  const nikVisible = visibleCols.has("nik");

  table.querySelectorAll(".sticky-dpid").forEach((el) => {
    el.style.left = `${leftPx}px`;
  });
  if (dpidVisible) leftPx += 104;

  table.querySelectorAll(".sticky-nkk").forEach((el) => {
    el.style.left = `${leftPx}px`;
  });
  if (nkkVisible) leftPx += 132;

  table.querySelectorAll(".sticky-nik").forEach((el) => {
    el.style.left = `${leftPx}px`;
  });
  if (nikVisible) leftPx += 132;

  table.querySelectorAll(".sticky-nama").forEach((el) => {
    el.style.left = `${leftPx}px`;
  });

  // Perbarui colspan pada panel inline screenshot / empty cell
  const span = getVisibleColCount();
  table.querySelectorAll(".inline-panel-row td, .empty-cell").forEach((td) => {
    td.setAttribute("colspan", String(span));
  });
}

function renderColumnPicker() {
  const list = $("col-picker-list");
  if (!list) return;
  list.innerHTML = TABLE_COLUMNS.map(
    (c) => `
      <label class="col-picker-item">
        <input type="checkbox" data-col-toggle="${c.key}" ${visibleCols.has(c.key) ? "checked" : ""} />
        <span>${escapeHtml(c.label)}</span>
      </label>
    `
  ).join("");
}

let currentUser = null;
let allRecords = [];
let filteredRecords = [];
const expandedRows = new Set();
const zoomLevels = new Map(); // sheet_row -> zoom percent (default 100)
const selectedRows = new Set(); // sheet_row yang dicentang admin untuk verifikasi massal

const $ = (id) => document.getElementById(id);

function isSpecialNonCardText(text) {
  const s = String(text || "").toUpperCase().trim();
  if (!s) return false;
  return (
    s.includes("GANDA") ||
    s.includes("MENINGGAL") ||
    s.includes("TIDAK AKTIF") ||
    s.includes("NON AKTIF") ||
    s.includes("NONAKTIF") ||
    s.includes("TIDAK DITEMUKAN") ||
    s.includes("TIDAK TERDAFTAR") ||
    s.includes("TIDAK TERDAPAT")
  );
}

function shouldNormalizeRtRw(kesimpulan, statusText = "") {
  if (isSpecialNonCardText(statusText) || isSpecialNonCardText(kesimpulan)) return false;
  const k = String(kesimpulan || "").toUpperCase().trim();
  return k === "VALID" || k === "ANOMALI" || k === "UBAH ALAMAT" || k === "TMS";
}

function formatRtRw3Digit(val, kesimpulan, statusText = "") {
  const s = String(val ?? "").trim();
  if (!shouldNormalizeRtRw(kesimpulan, statusText)) {
    return !s || s === "-" || s === "000" ? "-" : s;
  }
  if (!s || s === "-") return "000";
  const digits = s.replace(/\D/g, "");
  if (!digits) return "000";
  return digits.padStart(3, "0");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getToken() {
  return localStorage.getItem(STORAGE_TOKEN_KEY) || "";
}

async function apiPost(payload, requireAuth = true) {
  const headers = { "Content-Type": "application/json" };
  if (requireAuth) {
    headers.Authorization = `Bearer ${getToken()}`;
  }
  const res = await fetch(API_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const data = await res.json();
  if (res.status === 401 && requireAuth) {
    logout(true);
    throw new Error(data.message || "Sesi berakhir.");
  }
  if (!res.ok || data.status === "error") {
    throw new Error(data.message || `HTTP ${res.status}`);
  }
  return data;
}

function showBanner(msg, isError = false) {
  const el = $("status-banner");
  el.textContent = msg;
  el.classList.remove("hidden", "error");
  if (isError) el.classList.add("error");
  clearTimeout(showBanner._t);
  showBanner._t = setTimeout(() => el.classList.add("hidden"), 5000);
}

/* ==================== AUTH / LOGIN & REGISTER ==================== */
function setAuthMode(mode) {
  const isReg = mode === "register";
  const loginForm = $("login-form");
  const regForm = $("register-form");
  const roleTabs = document.querySelector(".role-tabs");
  const titleEl = $("login-modal-title");
  const subEl = document.querySelector(".welcome-sub");

  if (loginForm) loginForm.classList.toggle("hidden", isReg);
  if (regForm) regForm.classList.toggle("hidden", !isReg);
  if (roleTabs) roleTabs.classList.toggle("hidden", isReg);
  if ($("login-error")) $("login-error").classList.add("hidden");
  if ($("register-error")) $("register-error").classList.add("hidden");
  if (isReg && $("login-success")) $("login-success").classList.add("hidden");

  if (titleEl) titleEl.textContent = isReg ? "Daftar Akun User" : "Selamat Datang";
  if (subEl) {
    subEl.innerHTML = isReg
      ? "Lengkapi data sesuai format <strong>Sheet Users</strong> untuk mendaftar."
      : "Masuk menggunakan akun <strong>Admin</strong> atau <strong>User</strong> Anda.";
  }

  if (isReg) {
    if ($("reg-fullname")) $("reg-fullname").focus();
  } else {
    if ($("login-password")) $("login-password").focus();
  }
}

function openLoginModal() {
  const modal = $("login-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  setAuthMode("login");
  if ($("login-success")) $("login-success").classList.add("hidden");
  const uInput = $("login-username");
  if (uInput) {
    if (!uInput.value) uInput.value = "admin";
    $("login-password").focus();
  }
}

function closeLoginModal() {
  const modal = $("login-modal");
  if (modal) modal.classList.add("hidden");
}

function showLogin() {
  closeLoginModal();
  $("login-view").classList.remove("hidden");
  $("app-view").classList.add("hidden");
}

function showApp(user) {
  currentUser = user;
  $("login-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");

  const isAdmin = user.role === "admin";
  const badge = $("user-role-badge");
  badge.textContent = isAdmin ? "ADMIN" : "USER";
  badge.classList.toggle("role-admin", isAdmin);
  $("user-name-label").textContent = user.name || user.username;

  document.querySelectorAll(".admin-only").forEach((el) => {
    el.classList.toggle("hidden", !isAdmin);
  });

  loadData();
}

function logout(silent = false) {
  localStorage.removeItem(STORAGE_TOKEN_KEY);
  localStorage.removeItem(STORAGE_USER_KEY);
  currentUser = null;
  allRecords = [];
  filteredRecords = [];
  expandedRows.clear();
  selectedRows.clear();
  updateBulkBar();
  showLogin();
  if (!silent) {
    $("login-password").value = "";
  }
}

function normCmp(val) {
  return String(val ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function isKabupatenGorontalo(kabKota, prov) {
  const k = normCmp(kabKota);
  const p = normCmp(prov);
  if (p && p !== "GORONTALO") return false;
  return k === "GORONTALO" || k === "KABGORONTALO" || k === "KABUPATENGORONTALO";
}

function classifyKesimpulanFromDiffs(diffs) {
  if (!diffs || !diffs.length) return "VALID";
  const fields = new Set(diffs.map((d) => d.field));
  if (fields.has("KABUPATEN/KOTA") || fields.has("PROVINSI")) return "TMS";
  if (fields.has("KELURAHAN") || fields.has("KECAMATAN")) return "UBAH ALAMAT";
  return "ANOMALI";
}

function enrichKabProvDiffs(records) {
  return records.map((rec) => {
    const isSpecial = isSpecialNonCardText(rec.status) || isSpecialNonCardText(rec.kesimpulan);
    if (isSpecial) {
      // Status MENINGGAL, GANDA, NON AKTIF, TIDAK TERDAPAT DALAM DATABASE -> Kesimpulan TMS
      // dan seluruh elemen kosong dilengkapi dari Basis Data (Sheet1)
      const m = rec.master || {};
      const pick = (dwhVal, masterVal, fallback = "") => {
        const d = String(dwhVal ?? "").trim();
        if (d && d !== "-") return d;
        const mv = String(masterVal ?? "").trim();
        return mv || fallback;
      };
      return {
        ...rec,
        diffs: [],
        has_diff: false,
        kesimpulan: "TMS",
        nkk: pick(rec.nkk, m.nkk),
        nama: pick(rec.nama, m.nama),
        tempat_lahir: pick(rec.tempat_lahir, m.tempat_lahir),
        tanggal_lahir: pick(rec.tanggal_lahir, m.tanggal_lahir),
        kelamin: pick(rec.kelamin, m.kelamin),
        sts_kawin: pick(rec.sts_kawin, m.sts_kawin),
        alamat: pick(rec.alamat, m.alamat),
        rt: pick(rec.rt, m.rt, "-"),
        rw: pick(rec.rw, m.rw, "-"),
        kelurahan: pick(rec.kelurahan, m.kelurahan),
        kecamatan: pick(rec.kecamatan, m.kecamatan),
        kab_kota: pick(rec.kab_kota, m.kab_kota, "GORONTALO"),
        provinsi: pick(rec.provinsi, m.provinsi, "GORONTALO"),
      };
    }

    const diffs = Array.isArray(rec.diffs) ? [...rec.diffs] : [];
    const hasField = (name) => diffs.some((d) => d.field === name);

    const expectedKab = String(rec.master?.kab_kota || "").trim() || "GORONTALO";
    const expectedProv = String(rec.master?.provinsi || "").trim() || "GORONTALO";

    if (!hasField("KABUPATEN/KOTA") && normCmp(rec.kab_kota) !== normCmp(expectedKab)) {
      diffs.push({ field: "KABUPATEN/KOTA", master: expectedKab, dwh: String(rec.kab_kota || "").trim() });
    }
    if (!hasField("PROVINSI") && normCmp(rec.provinsi) !== normCmp(expectedProv)) {
      diffs.push({ field: "PROVINSI", master: expectedProv, dwh: String(rec.provinsi || "").trim() });
    }

    const hasDiff = diffs.length > 0;
    const computedStatus = isKabupatenGorontalo(rec.kab_kota, rec.provinsi)
      ? "Penduduk Kabupaten Gorontalo"
      : "Bukan Penduduk Kabupaten Gorontalo";
    return { ...rec, diffs, has_diff: hasDiff, kesimpulan: classifyKesimpulanFromDiffs(diffs), status: computedStatus };
  });
}

function parseUpdatedAtMs(val) {
  const s = String(val || "").trim();
  if (!s) return 0;
  const t = Date.parse(s.replace(" ", "T"));
  return Number.isFinite(t) ? t : 0;
}

function sortRecordsNewestFirst(records) {
  return [...records].sort((a, b) => {
    const tb = parseUpdatedAtMs(b.updated_at);
    const ta = parseUpdatedAtMs(a.updated_at);
    if (tb !== ta) return tb - ta;
    return (Number(b.sheet_row) || 0) - (Number(a.sheet_row) || 0);
  });
}

/* ==================== DATA LOADING & FILTERING ==================== */
async function loadData() {
  const tbody = $("table-body");
  tbody.innerHTML = `<tr><td colspan="20" class="empty-cell">Sedang Memuat Data...</td></tr>`;
  try {
    const res = await apiPost({ action: "get_data" });
    allRecords = sortRecordsNewestFirst(enrichKabProvDiffs(Array.isArray(res.records) ? res.records : []));
    populateWilayahFilters();
    updateKpis();
    applyFiltersAndRender();
  } catch (err) {
    tbody.innerHTML = `<tr><td colspan="20" class="empty-cell">Gagal memuat data: ${escapeHtml(err.message)}</td></tr>`;
    showBanner(`Gagal memuat data: ${err.message}`, true);
  }
}

function getRecapScopeRecords() {
  const fKategori = $("filter-kategori") ? $("filter-kategori").value : "ALL";
  const fProvinsi = $("filter-provinsi") ? $("filter-provinsi").value : "ALL";
  const fKabupaten = $("filter-kabupaten") ? $("filter-kabupaten").value : "ALL";
  const fKecamatan = $("filter-kecamatan") ? $("filter-kecamatan").value : "ALL";
  const fKelurahan = $("filter-kelurahan") ? $("filter-kelurahan").value : "ALL";
  return allRecords.filter((r) => {
    if (fKategori !== "ALL" && String(r.kategori_data || "").trim() !== fKategori) return false;
    if (fProvinsi !== "ALL" && String(r.provinsi || "").trim().toUpperCase() !== fProvinsi) return false;
    if (fKabupaten !== "ALL" && String(r.kab_kota || "").trim().toUpperCase() !== fKabupaten) return false;
    if (fKecamatan !== "ALL" && String(r.kecamatan || "").trim().toUpperCase() !== fKecamatan) return false;
    if (fKelurahan !== "ALL" && String(r.kelurahan || "").trim().toUpperCase() !== fKelurahan) return false;
    return true;
  });
}

function updateKpis() {
  const scope = getRecapScopeRecords();
  const total = scope.length;
  const gorontalo = scope.filter((r) => r.status === "Penduduk Kabupaten Gorontalo").length;
  const luar = scope.filter((r) => r.status === "Bukan Penduduk Kabupaten Gorontalo").length;
  const diffAll = scope.filter((r) => r.has_diff);
  const diff = diffAll.length;
  const diffUnverified = diffAll.filter((r) => !r.verified).length;
  const diffVerified = diff - diffUnverified;
  const verifiedTotal = scope.filter((r) => r.verified).length;

  const pct = (n) => (total > 0 ? Math.round((n / total) * 1000) / 10 : 0);

  $("kpi-total").textContent = total.toLocaleString("id-ID");
  $("kpi-gorontalo").textContent = gorontalo.toLocaleString("id-ID");
  $("kpi-luar").textContent = luar.toLocaleString("id-ID");
  $("kpi-diff").textContent = diff.toLocaleString("id-ID");

  $("kpi-total-sub").textContent = `${verifiedTotal.toLocaleString("id-ID")} dari ${total.toLocaleString("id-ID")} data terverifikasi`;
  $("kpi-total-bar").style.width = `${pct(verifiedTotal)}%`;

  const pGor = pct(gorontalo);
  $("kpi-gorontalo-sub").textContent = `${pGor.toLocaleString("id-ID")}% dari total data`;
  $("kpi-gorontalo-bar").style.width = `${pGor}%`;

  const pLuar = pct(luar);
  $("kpi-luar-sub").textContent = `${pLuar.toLocaleString("id-ID")}% dari total data`;
  $("kpi-luar-bar").style.width = `${pLuar}%`;

  $("kpi-diff-sub").textContent = `${diffUnverified.toLocaleString("id-ID")} belum dicek • ${diffVerified.toLocaleString("id-ID")} sudah dicek`;
  $("kpi-diff-bar").style.width = `${pct(diff)}%`;

  // Update 4 Kartu Rekap Kesimpulan (VALID, ANOMALI, UBAH ALAMAT, TMS)
  const ksCounts = {
    VALID: 0,
    ANOMALI: 0,
    "UBAH ALAMAT": 0,
    TMS: 0,
  };
  scope.forEach((r) => {
    const k = String(r.kesimpulan || "").toUpperCase().trim();
    if (Object.prototype.hasOwnProperty.call(ksCounts, k)) {
      ksCounts[k]++;
    }
  });

  const ksMap = [
    ["VALID", "ks-count-valid", "ks-pct-valid"],
    ["ANOMALI", "ks-count-anomali", "ks-pct-anomali"],
    ["UBAH ALAMAT", "ks-count-ubah", "ks-pct-ubah"],
    ["TMS", "ks-count-tms", "ks-pct-tms"],
  ];
  ksMap.forEach(([key, countId, pctId]) => {
    const c = ksCounts[key];
    const cEl = $(countId);
    const pEl = $(pctId);
    if (cEl) cEl.textContent = c.toLocaleString("id-ID");
    if (pEl) pEl.textContent = `${pct(c).toLocaleString("id-ID")}%`;
  });
}

function populateKabupatenFilter() {
  const provSel = $("filter-provinsi");
  const kabSel = $("filter-kabupaten");
  if (!kabSel) return;
  const selProv = provSel ? provSel.value : "ALL";
  const prevKab = kabSel.value;

  const kabSet = new Set();
  allRecords.forEach((r) => {
    const p = String(r.provinsi || "").trim().toUpperCase();
    const kab = String(r.kab_kota || "").trim().toUpperCase();
    if (!kab) return;
    if (selProv !== "ALL" && p !== selProv) return;
    kabSet.add(kab);
  });

  const sortedKab = Array.from(kabSet).sort((a, b) => a.localeCompare(b, "id"));
  kabSel.innerHTML =
    `<option value="ALL">Semua Kabupaten/Kota</option>` +
    sortedKab.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
  kabSel.value = kabSet.has(prevKab) ? prevKab : "ALL";
  populateKecamatanFilter();
}

function populateKecamatanFilter() {
  const provSel = $("filter-provinsi");
  const kabSel = $("filter-kabupaten");
  const kecSel = $("filter-kecamatan");
  if (!kecSel) return;
  const selProv = provSel ? provSel.value : "ALL";
  const selKab = kabSel ? kabSel.value : "ALL";
  const prevKec = kecSel.value;

  const kecSet = new Set();
  allRecords.forEach((r) => {
    const p = String(r.provinsi || "").trim().toUpperCase();
    const kab = String(r.kab_kota || "").trim().toUpperCase();
    const k = String(r.kecamatan || "").trim().toUpperCase();
    if (!k) return;
    if (selProv !== "ALL" && p !== selProv) return;
    if (selKab !== "ALL" && kab !== selKab) return;
    kecSet.add(k);
  });

  const sortedKec = Array.from(kecSet).sort((a, b) => a.localeCompare(b, "id"));
  kecSel.innerHTML =
    `<option value="ALL">Semua Kecamatan</option>` +
    sortedKec.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");

  kecSel.value = kecSet.has(prevKec) ? prevKec : "ALL";
  populateKelurahanFilter();
}

function populateKelurahanFilter() {
  const provSel = $("filter-provinsi");
  const kabSel = $("filter-kabupaten");
  const kecSel = $("filter-kecamatan");
  const kelSel = $("filter-kelurahan");
  if (!kecSel || !kelSel) return;
  const selProv = provSel ? provSel.value : "ALL";
  const selKab = kabSel ? kabSel.value : "ALL";
  const selectedKec = kecSel.value;
  const prevKel = kelSel.value;

  const kelSet = new Set();
  allRecords.forEach((r) => {
    const p = String(r.provinsi || "").trim().toUpperCase();
    const kab = String(r.kab_kota || "").trim().toUpperCase();
    const k = String(r.kecamatan || "").trim().toUpperCase();
    const kel = String(r.kelurahan || "").trim().toUpperCase();
    if (!kel) return;
    if (selProv !== "ALL" && p !== selProv) return;
    if (selKab !== "ALL" && kab !== selKab) return;
    if (selectedKec !== "ALL" && k !== selectedKec) return;
    kelSet.add(kel);
  });

  const sortedKel = Array.from(kelSet).sort((a, b) => a.localeCompare(b, "id"));
  kelSel.innerHTML =
    `<option value="ALL">Semua Desa/Kelurahan</option>` +
    sortedKel.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");

  kelSel.value = kelSet.has(prevKel) ? prevKel : "ALL";
}

function populateWilayahFilters() {
  const katSel = $("filter-kategori");
  if (katSel) {
    const prevKat = katSel.value;
    const katSet = new Set();
    allRecords.forEach((r) => {
      const k = String(r.kategori_data || "").trim();
      if (k) katSet.add(k);
    });
    const sortedKat = Array.from(katSet).sort((a, b) => a.localeCompare(b, "id"));
    katSel.innerHTML =
      `<option value="ALL">Semua Kategori Data</option>` +
      sortedKat.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    katSel.value = katSet.has(prevKat) ? prevKat : "ALL";
  }

  const provSel = $("filter-provinsi");
  if (provSel) {
    const prevProv = provSel.value;
    const provSet = new Set();
    allRecords.forEach((r) => {
      const p = String(r.provinsi || "").trim().toUpperCase();
      if (p) provSet.add(p);
    });
    const sortedProv = Array.from(provSet).sort((a, b) => a.localeCompare(b, "id"));
    provSel.innerHTML =
      `<option value="ALL">Semua Provinsi</option>` +
      sortedProv.map((v) => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join("");
    provSel.value = provSet.has(prevProv) ? prevProv : "ALL";
  }

  populateKabupatenFilter();
}

function syncActiveFilterStyles() {
  [
    "filter-kategori",
    "filter-provinsi",
    "filter-kabupaten",
    "filter-kecamatan",
    "filter-kelurahan",
    "filter-kesimpulan",
    "filter-status",
    "filter-verifikasi",
  ].forEach((id) => {
    const el = $(id);
    if (el) el.classList.toggle("filter-active", el.value !== "ALL");
  });
  const curKs = $("filter-kesimpulan") ? $("filter-kesimpulan").value : "ALL";
  document.querySelectorAll("[data-ks-filter]").forEach((card) => {
    card.classList.toggle("ks-card-active", card.getAttribute("data-ks-filter") === curKs);
  });
}

function applyFiltersAndRender() {
  syncActiveFilterStyles();
  updateKpis();
  const q = ($("search-input").value || "").trim().toLowerCase();
  const fKategori = $("filter-kategori") ? $("filter-kategori").value : "ALL";
  const fProvinsi = $("filter-provinsi") ? $("filter-provinsi").value : "ALL";
  const fKabupaten = $("filter-kabupaten") ? $("filter-kabupaten").value : "ALL";
  const fKecamatan = $("filter-kecamatan").value;
  const fKelurahan = $("filter-kelurahan").value;
  const fKesimpulan = $("filter-kesimpulan").value;
  const fStatus = $("filter-status").value;
  const fVerifikasi = $("filter-verifikasi").value;

  filteredRecords = allRecords.filter((r) => {
    if (fKategori !== "ALL" && String(r.kategori_data || "").trim() !== fKategori) return false;
    const rProv = String(r.provinsi || "").trim().toUpperCase();
    const rKab = String(r.kab_kota || "").trim().toUpperCase();
    const rKec = String(r.kecamatan || "").trim().toUpperCase();
    const rKel = String(r.kelurahan || "").trim().toUpperCase();
    if (fProvinsi !== "ALL" && rProv !== fProvinsi) return false;
    if (fKabupaten !== "ALL" && rKab !== fKabupaten) return false;
    if (fKecamatan !== "ALL" && rKec !== fKecamatan) return false;
    if (fKelurahan !== "ALL" && rKel !== fKelurahan) return false;

    const ks = String(r.kesimpulan || "").toUpperCase().trim();
    if (fKesimpulan !== "ALL" && ks !== fKesimpulan) return false;

    const stU = String(r.status || "").toUpperCase().trim();
    if (fStatus === "GORONTALO" && r.status !== "Penduduk Kabupaten Gorontalo") return false;
    if (fStatus === "NON_GORONTALO" && r.status !== "Bukan Penduduk Kabupaten Gorontalo") return false;
    if (fStatus === "MENINGGAL" && !stU.includes("MENINGGAL")) return false;
    if (fStatus === "GANDA" && !stU.includes("GANDA")) return false;
    if (fStatus === "NON_AKTIF" && !(stU.includes("TIDAK AKTIF") || stU.includes("NON AKTIF") || stU.includes("NONAKTIF"))) return false;
    if (fStatus === "TIDAK_ADA" && !(stU.includes("TIDAK DITEMUKAN") || stU.includes("TIDAK TERDAPAT") || stU.includes("TIDAK TERDAFTAR"))) return false;

    if (fVerifikasi === "DIFF_UNVERIFIED" && (!r.has_diff || r.verified)) return false;
    if (fVerifikasi === "DIFF_ONLY" && !r.has_diff) return false;
    if (fVerifikasi === "UNVERIFIED" && r.verified) return false;
    if (fVerifikasi === "VERIFIED" && !r.verified) return false;

    if (q) {
      const hay = [
        r.nik,
        r.nkk,
        r.nama,
        r.alamat,
        r.kelurahan,
        r.kecamatan,
        r.kab_kota,
        r.provinsi,
        r.status,
        r.kesimpulan,
        r.dpid || (r.master && r.master.dpid) || "",
        r.kategori_data,
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  $("table-count-label").textContent = `Menampilkan ${filteredRecords.length.toLocaleString("id-ID")} dari ${allRecords.length.toLocaleString("id-ID")} data`;
  renderTable();
}

function getDiffObj(rec, fieldName) {
  if (!rec.diffs || !rec.diffs.length) return null;
  return rec.diffs.find((d) => d.field === fieldName) || null;
}

function tdCell(rec, value, fieldName, extraClass = "", colKey = "") {
  const diff = fieldName ? getDiffObj(rec, fieldName) : null;
  const colAttr = colKey ? ` data-col="${colKey}"` : "";
  if (diff) {
    const tip = `Berbeda dengan Basis Data: ${diff.master}`;
    const cls = extraClass ? `${extraClass} cell-diff` : "cell-diff";
    return `<td class="${cls}"${colAttr} title="${escapeHtml(tip)}">${escapeHtml(value || "-")}</td>`;
  }
  return extraClass ? `<td class="${extraClass}"${colAttr}>${escapeHtml(value || "-")}</td>` : `<td${colAttr}>${escapeHtml(value || "-")}</td>`;
}

function renderStatusPill(statusText) {
  const s = String(statusText || "");
  if (s === "Penduduk Kabupaten Gorontalo") {
    return `<span class="status-pill status-gorontalo">${escapeHtml(s)}</span>`;
  }
  if (s === "Bukan Penduduk Kabupaten Gorontalo") {
    return `<span class="status-pill status-luar">${escapeHtml(s)}</span>`;
  }
  return `<span class="status-pill status-alert">${escapeHtml(s || "-")}</span>`;
}

function renderKesimpulanPill(ksText) {
  const k = String(ksText || "").toUpperCase().trim();
  if (k === "VALID") {
    return `<span class="status-pill status-gorontalo">VALID</span>`;
  }
  if (k === "ANOMALI") {
    return `<span class="status-pill status-luar">ANOMALI</span>`;
  }
  if (k === "UBAH ALAMAT") {
    return `<span class="status-pill status-ubah">UBAH ALAMAT</span>`;
  }
  if (k === "TMS") {
    return `<span class="status-pill status-alert">TMS</span>`;
  }
  return `<span class="status-pill status-alert">${escapeHtml(k || "-")}</span>`;
}

function renderInlineScreenshotPanel(rec) {
  const fileId = rec.screenshot_file_id || "";
  const imgUrl = fileId
    ? `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`
    : rec.screenshot_url || "";
  const zoom = zoomLevels.get(rec.sheet_row) || 100;

  let bodyHtml = "";
  if (imgUrl) {
    bodyHtml = `
      <div class="ss-viewport">
        <img
          src="${escapeHtml(imgUrl)}"
          alt="Screenshot DWH ${escapeHtml(rec.nik)}"
          class="ss-img"
          style="width: ${zoom}%;"
          loading="lazy"
          onerror="this.outerHTML='<div class=\\'ss-empty\\'>Gambar belum dapat dimuat dari Google Drive. Pastikan folder Drive dibagikan minimal <b>Siapa saja yang memiliki link (Lihat)</b>.</div>'"
        />
      </div>
    `;
  } else {
    bodyHtml = `
      <div class="ss-empty">
        Tangkapan layar belum tersedia untuk NIK ini.
      </div>
    `;
  }

  let diffBannerHtml = "";
  if (rec.has_diff && rec.diffs.length > 0) {
    const items = rec.diffs
      .map(
        (d) =>
          `<span class="diff-chip"><strong>${escapeHtml(d.field)}:</strong> Basis Data <b>${escapeHtml(d.master)}</b> → DWH <b>${escapeHtml(d.dwh || "-")}</b></span>`
      )
      .join("");
    diffBannerHtml = `
      <div class="ss-status-bar ss-status-diff">
        <div class="ss-status-title">Peringatan Perbedaan dengan Basis Data:</div>
        <div class="ss-diff-chips">${items}</div>
      </div>
    `;
  } else {
    diffBannerHtml = `
      <div class="ss-status-bar ss-status-ok">
        <strong>Status Kesesuaian Basis Data:</strong> Seluruh elemen data sesuai dengan Basis Data.
      </div>
    `;
  }

  const canEdit = Boolean(currentUser);
  const verifyBtnHtml = canEdit
    ? rec.verified
      ? `<button type="button" class="btn btn-xs btn-verified-done" data-toggle-verify="${rec.sheet_row}" data-next-verify="0" title="${escapeHtml(rec.verified_info || "Sudah dicek — klik untuk batalkan")}">✓ Sudah Dicek</button>`
      : `<button type="button" class="btn btn-xs btn-verify" data-toggle-verify="${rec.sheet_row}" data-next-verify="1" title="Tandai data ini sudah diverifikasi sesuai tangkapan layar DWH">✓ Tandai Sudah Dicek</button>`
    : "";

  return `
    <tr class="inline-panel-row">
      <td colspan="20">
        <div class="inline-panel-sticky">
          <div class="ss-box">
            <div class="ss-box-header">
              <span>Tangkapan Layar DWH — ${escapeHtml(rec.nama || "-")} (${escapeHtml(rec.nik)})</span>
              <div class="ss-controls">
                ${verifyBtnHtml}
                <button type="button" class="btn btn-xs btn-outline" data-zoom-out="${rec.sheet_row}" title="Perkecil">− Zoom Out</button>
                <span class="zoom-label">${zoom}%</span>
                <button type="button" class="btn btn-xs btn-outline" data-zoom-in="${rec.sheet_row}" title="Perbesar">+ Zoom In</button>
                <button type="button" class="btn btn-xs btn-outline" data-zoom-reset="${rec.sheet_row}" title="Reset 100%">Reset</button>
                <button type="button" class="btn btn-xs btn-primary" data-toggle-ss="${rec.sheet_row}">Tutup</button>
              </div>
            </div>
            ${diffBannerHtml}
            ${bodyHtml}
          </div>
        </div>
      </td>
    </tr>
  `;
}

function updateBulkBar() {
  const bar = $("bulk-action-bar");
  const selectAll = $("select-all-rows");
  if (!bar) return;
  const canEdit = Boolean(currentUser);
  if (!canEdit || selectedRows.size === 0) {
    bar.classList.add("hidden");
  } else {
    bar.classList.remove("hidden");
    $("bulk-count-label").textContent = `${selectedRows.size.toLocaleString("id-ID")} data dipilih`;
  }
  if (selectAll && canEdit) {
    const visibleSelectable = filteredRecords.length;
    const checkedVisible = filteredRecords.filter((r) => selectedRows.has(r.sheet_row)).length;
    selectAll.checked = visibleSelectable > 0 && checkedVisible === visibleSelectable;
    selectAll.indeterminate = checkedVisible > 0 && checkedVisible < visibleSelectable;
  }
}

async function runBulkVerify(verifiedFlag) {
  const rows = Array.from(selectedRows);
  if (!rows.length) return;
  const btnV = $("btn-bulk-verify");
  const btnU = $("btn-bulk-unverify");
  const btnC = $("btn-bulk-clear");
  btnV.disabled = true;
  btnU.disabled = true;
  btnC.disabled = true;
  const activeBtn = verifiedFlag ? btnV : btnU;
  const prevText = activeBtn.textContent;
  activeBtn.textContent = "Menyimpan...";
  try {
    const res = await apiPost({
      action: "bulk_verify",
      sheet_rows: rows,
      verified: verifiedFlag,
    });
    const updatedSet = new Set(res.sheet_rows || rows);
    allRecords.forEach((r) => {
      if (updatedSet.has(r.sheet_row)) {
        r.verified = Boolean(res.verified);
        r.verified_info = res.verified_info || "";
      }
    });
    selectedRows.clear();
    updateKpis();
    applyFiltersAndRender();
    showBanner(
      verifiedFlag
        ? `Berhasil menandai ${res.updated_count || updatedSet.size} data sebagai Sudah Dicek!`
        : `Berhasil membatalkan tanda verifikasi pada ${res.updated_count || updatedSet.size} data.`
    );
  } catch (err) {
    showBanner(`Gagal verifikasi massal: ${err.message}`, true);
  } finally {
    btnV.disabled = false;
    btnU.disabled = false;
    btnC.disabled = false;
    activeBtn.textContent = prevText;
  }
}

function renderTable() {
  const tbody = $("table-body");
  if (!filteredRecords.length) {
    tbody.innerHTML = `<tr><td colspan="20" class="empty-cell">Tidak ada data yang cocok dengan filter pencarian.</td></tr>`;
    updateBulkBar();
    return;
  }

  const canEdit = Boolean(currentUser);
  const rowsHtml = [];

  filteredRecords.forEach((rec, idx) => {
    const isOpen = expandedRows.has(rec.sheet_row);
    const isSelected = canEdit && selectedRows.has(rec.sheet_row);
    const namaDiff = getDiffObj(rec, "NAMA");
    const diffBadge = rec.has_diff
      ? `<span class="diff-pill" title="Terdapat ${rec.diffs.length} elemen berbeda dengan Basis Data">! ${rec.diffs.length}</span>`
      : "";
    const verifiedBadge = rec.verified
      ? `<span class="verified-pill" title="${escapeHtml(rec.verified_info || "Sudah diverifikasi")}">✓ Dicek</span>`
      : "";

    const editBtn = canEdit
      ? `<button type="button" class="btn btn-xs btn-edit" data-edit-row="${rec.sheet_row}" title="Edit data ini"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg><span>Edit</span></button>`
      : "";
    const checkHtml = canEdit
      ? `<input type="checkbox" class="row-check" data-select-row="${rec.sheet_row}" ${isSelected ? "checked" : ""} aria-label="Pilih baris ${idx + 1}" />`
      : "";
    const kelVal = String(rec.kelamin || "-").toUpperCase();
    const kelDiff = getDiffObj(rec, "KELAMIN");
    const kelTagCls = kelVal === "L" ? "mini-tag mini-tag-l" : kelVal === "P" ? "mini-tag mini-tag-p" : "mini-tag";
    const kelCellHtml = kelDiff
      ? tdCell(rec, rec.kelamin, "KELAMIN", "", "kelamin")
      : `<td data-col="kelamin"><span class="${kelTagCls}">${escapeHtml(kelVal)}</span></td>`;

    const kawinVal = String(rec.sts_kawin || "-").toUpperCase();
    const kawinDiff = getDiffObj(rec, "STS_KAWIN");
    const kawinCellHtml = kawinDiff
      ? tdCell(rec, rec.sts_kawin, "STS_KAWIN", "", "sts_kawin")
      : `<td data-col="sts_kawin"><span class="mini-tag">${escapeHtml(kawinVal)}</span></td>`;

    rowsHtml.push(`
      <tr class="data-row ${rec.has_diff ? "row-has-diff" : ""} ${isSelected ? "row-selected" : ""}">
        <td class="sticky-no num-cell" data-col="no">
          <label class="no-check-wrap">${checkHtml}<span>${idx + 1}</span></label>
        </td>
        <td class="sticky-dpid num-cell" data-col="dpid">${escapeHtml(rec.dpid || (rec.master && rec.master.dpid) || "-")}</td>
        ${tdCell(rec, rec.nkk, "NKK", "sticky-nkk num-cell", "nkk")}
        <td class="sticky-nik num-cell" data-col="nik">${escapeHtml(rec.nik)}</td>
        <td class="sticky-nama nama-cell ${namaDiff ? "cell-diff" : ""}" data-col="nama" title="${namaDiff ? escapeHtml("Basis Data: " + namaDiff.master) : ""}">
          <div class="nama-text">
            <span>${escapeHtml(rec.nama || "-")}</span>
            ${diffBadge}
            ${verifiedBadge}
          </div>
        </td>
        <td class="aksi-cell" data-col="aksi">
          <div class="row-actions">
            ${editBtn}
            <button type="button" class="btn btn-xs btn-ss ${isOpen ? "btn-ss-open" : ""}" data-toggle-ss="${rec.sheet_row}">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
              <span>${isOpen ? "Tutup DWH" : "Lihat DWH"}</span>
            </button>
          </div>
        </td>
        ${tdCell(rec, rec.tempat_lahir, "TEMPAT_LAHIR", "", "tempat_lahir")}
        ${tdCell(rec, rec.tanggal_lahir, "TANGGAL_LAHIR", "num-cell", "tanggal_lahir")}
        ${kelCellHtml}
        ${kawinCellHtml}
        ${tdCell(rec, rec.alamat, "ALAMAT", "", "alamat")}
        <td class="num-cell" data-col="rt">${escapeHtml(formatRtRw3Digit(rec.rt, rec.kesimpulan, rec.status))}</td>
        <td class="num-cell" data-col="rw">${escapeHtml(formatRtRw3Digit(rec.rw, rec.kesimpulan, rec.status))}</td>
        ${tdCell(rec, rec.kelurahan, "KELURAHAN", "", "kelurahan")}
        ${tdCell(rec, rec.kecamatan, "KECAMATAN", "", "kecamatan")}
        <td data-col="kecamatan_master">${escapeHtml((rec.master && rec.master.kecamatan) || "-")}</td>
        <td data-col="kelurahan_master">${escapeHtml((rec.master && rec.master.kelurahan) || "-")}</td>
        ${tdCell(rec, rec.kab_kota, "KABUPATEN/KOTA", "", "kab_kota")}
        ${tdCell(rec, rec.provinsi, "PROVINSI", "", "provinsi")}
        <td data-col="disabilitas">${escapeHtml(rec.disabilitas || (rec.master && rec.master.disabilitas) || "-")}</td>
        <td data-col="ektp">${escapeHtml(rec.ektp || (rec.master && rec.master.ektp) || "-")}</td>
        <td data-col="keterangan">${escapeHtml(rec.keterangan || (rec.master && rec.master.keterangan) || "-")}</td>
        <td data-col="sumber">${escapeHtml(rec.sumber || (rec.master && rec.master.sumber) || "-")}</td>
        <td class="num-cell" data-col="tps">${escapeHtml(rec.tps || (rec.master && rec.master.tps) || "-")}</td>
        <td class="num-cell" data-col="updated_at">${escapeHtml(rec.updated_at || "-")}</td>
        <td data-col="kategori_data">${escapeHtml(rec.kategori_data || "-")}</td>
        <td data-col="kesimpulan">${renderKesimpulanPill(rec.kesimpulan)}</td>
        <td data-col="status">${renderStatusPill(rec.status)}</td>
      </tr>
    `);

    if (isOpen) {
      rowsHtml.push(renderInlineScreenshotPanel(rec));
    }
  });

  tbody.innerHTML = rowsHtml.join("");
  applyColumnVisibility();
  updateBulkBar();
}

/* ==================== EDIT MODAL (ADMIN & USER) ==================== */
function openEditModal(sheetRow) {
  if (!currentUser) return;
  const rec = allRecords.find((r) => r.sheet_row === sheetRow);
  if (!rec) return;

  $("edit-sheet-row").value = rec.sheet_row;
  $("edit-nik").value = rec.nik || "";
  $("edit-nkk").value = rec.nkk || "";
  $("edit-nama").value = rec.nama || "";
  $("edit-tempat-lahir").value = rec.tempat_lahir || "";
  $("edit-tanggal-lahir").value = rec.tanggal_lahir || "";
  $("edit-kelamin").value = rec.kelamin || "-";
  $("edit-sts-kawin").value = rec.sts_kawin || "-";
  $("edit-alamat").value = rec.alamat || "";
  $("edit-rt").value = formatRtRw3Digit(rec.rt, rec.kesimpulan);
  $("edit-rw").value = formatRtRw3Digit(rec.rw, rec.kesimpulan);
  $("edit-kelurahan").value = rec.kelurahan || "";
  $("edit-kecamatan").value = rec.kecamatan || "";
  $("edit-kab-kota").value = rec.kab_kota || "";
  $("edit-provinsi").value = rec.provinsi || "";
  $("edit-kesimpulan").value = rec.kesimpulan || "VALID";
  $("edit-error").classList.add("hidden");

  $("edit-modal").classList.remove("hidden");
}

function closeEditModal() {
  $("edit-modal").classList.add("hidden");
}

/* ==================== PROFIL & GANTI PASSWORD MANDIRI ==================== */
function openProfileModal() {
  if (!currentUser) return;
  const isAdmin = currentUser.role === "admin";
  const displayName = currentUser.name || currentUser.username || "-";
  $("profile-display-name").textContent = displayName;
  $("profile-username").textContent = currentUser.username || "-";
  $("profile-avatar").textContent = displayName.trim().charAt(0).toUpperCase() || "U";
  const rolePill = $("profile-role-pill");
  rolePill.textContent = isAdmin ? "ADMIN" : "USER";
  rolePill.classList.toggle("role-admin", isAdmin);

  $("profile-old-password").value = "";
  $("profile-new-password").value = "";
  $("profile-confirm-password").value = "";
  $("profile-show-pwd").checked = false;
  ["profile-old-password", "profile-new-password", "profile-confirm-password"].forEach((id) => {
    $(id).type = "password";
  });
  $("profile-error").classList.add("hidden");
  $("profile-modal").classList.remove("hidden");
  $("profile-old-password").focus();
}

function closeProfileModal() {
  $("profile-modal").classList.add("hidden");
}

/* ==================== EXPORT CSV & EXCEL (URUTAN KOLOM WAJIB + FILTER AKTIF + PENANDA MERAH) ==================== */
const EXPORT_COL_DEFS = [
  { key: "provinsi", header: "PROVINSI", diffField: "PROVINSI", get: (r) => String(r.provinsi || "") },
  { key: "kab_kota", header: "KABUPATEN", diffField: "KABUPATEN/KOTA", get: (r) => String(r.kab_kota || "") },
  { key: "kecamatan", header: "KECAMATAN", diffField: "KECAMATAN", get: (r) => String(r.kecamatan || "") },
  { key: "kelurahan", header: "KELURAHAN", diffField: "KELURAHAN", get: (r) => String(r.kelurahan || "") },
  { key: "kecamatan_master", header: "KECAMATAN_BASIS_DATA", diffField: null, get: (r) => String((r.master && r.master.kecamatan) || "") },
  { key: "kelurahan_master", header: "KELURAHAN_BASIS_DATA", diffField: null, get: (r) => String((r.master && r.master.kelurahan) || "") },
  { key: "dpid", header: "DPID", diffField: null, get: (r) => String(r.dpid || (r.master && r.master.dpid) || "") },
  { key: "nkk", header: "NKK", diffField: "NKK", get: (r) => String(r.nkk || "") },
  { key: "nik", header: "NIK", diffField: null, get: (r) => String(r.nik || "") },
  { key: "nama", header: "NAMA", diffField: "NAMA", get: (r) => String(r.nama || "") },
  { key: "tempat_lahir", header: "TEMPAT LAHIR", diffField: "TEMPAT_LAHIR", get: (r) => String(r.tempat_lahir || "") },
  { key: "tanggal_lahir", header: "TANGGAL LAHIR", diffField: "TANGGAL_LAHIR", get: (r) => String(r.tanggal_lahir || "") },
  { key: "sts_kawin", header: "STS KAWIN", diffField: "STS_KAWIN", get: (r) => String(r.sts_kawin || "") },
  { key: "kelamin", header: "KELAMIN", diffField: "KELAMIN", get: (r) => String(r.kelamin || "") },
  { key: "alamat", header: "ALAMAT", diffField: "ALAMAT", get: (r) => String(r.alamat || "") },
  { key: "rt", header: "RT", diffField: null, get: (r) => formatRtRw3Digit(r.rt, r.kesimpulan, r.status) },
  { key: "rw", header: "RW", diffField: null, get: (r) => formatRtRw3Digit(r.rw, r.kesimpulan, r.status) },
  { key: "disabilitas", header: "DISABILITAS", diffField: null, get: (r) => String(r.disabilitas || (r.master && r.master.disabilitas) || "") },
  { key: "ektp", header: "EKTP", diffField: null, get: (r) => String(r.ektp || (r.master && r.master.ektp) || "") },
  { key: "keterangan", header: "KETERANGAN", diffField: null, get: (r) => String(r.keterangan || (r.master && r.master.keterangan) || "") },
  { key: "sumber", header: "SUMBER", diffField: null, get: (r) => String(r.sumber || (r.master && r.master.sumber) || "") },
  { key: "tps", header: "TPS", diffField: null, get: (r) => String(r.tps || (r.master && r.master.tps) || "") },
  { key: "kategori_data", header: "KATEGORI_DATA", diffField: null, get: (r) => String(r.kategori_data || "") },
  { key: "status", header: "STATUS", diffField: null, get: (r) => String(r.status || "") },
  { key: "kesimpulan", header: "KESIMPULAN", diffField: null, get: (r) => String(r.kesimpulan || "") },
];

function getActiveExportDefs() {
  // Urutan Kolom Wajib saat diunduh (selalu lengkap 23 kolom sesuai standar laporan)
  return EXPORT_COL_DEFS;
}

function getActiveFilterSummary() {
  const tags = [];
  const fKat = $("filter-kategori") ? $("filter-kategori").value : "ALL";
  const fProv = $("filter-provinsi") ? $("filter-provinsi").value : "ALL";
  const fKab = $("filter-kabupaten") ? $("filter-kabupaten").value : "ALL";
  const fKec = $("filter-kecamatan") ? $("filter-kecamatan").value : "ALL";
  const fKel = $("filter-kelurahan") ? $("filter-kelurahan").value : "ALL";
  const fKs = $("filter-kesimpulan") ? $("filter-kesimpulan").value : "ALL";
  const fSt = $("filter-status") ? $("filter-status").value : "ALL";
  const fVer = $("filter-verifikasi") ? $("filter-verifikasi").value : "ALL";
  const q = ($("search-input") ? $("search-input").value : "").trim();

  if (fKat !== "ALL") tags.push(fKat);
  if (fProv !== "ALL") tags.push(`Prov-${fProv}`);
  if (fKab !== "ALL") tags.push(`Kab-${fKab}`);
  if (fKec !== "ALL") tags.push(`Kec-${fKec}`);
  if (fKel !== "ALL") tags.push(`Kel-${fKel}`);
  if (fKs !== "ALL") tags.push(fKs);
  if (fSt === "GORONTALO") tags.push("Kab-Gorontalo");
  else if (fSt === "NON_GORONTALO") tags.push("Luar-Kab-Gorontalo");
  if (fVer === "DIFF_UNVERIFIED") tags.push("Merah-Belum-Dicek");
  else if (fVer === "DIFF_ONLY") tags.push("Semua-Berbeda");
  else if (fVer === "UNVERIFIED") tags.push("Belum-Dicek");
  else if (fVer === "VERIFIED") tags.push("Sudah-Dicek");
  if (q) tags.push(`Cari-${q.slice(0, 20)}`);
  return tags;
}

function buildExportFilename(ext) {
  const dateStr = new Date().toISOString().slice(0, 10);
  const tags = getActiveFilterSummary();
  const slug = tags
    .map((t) => t.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
    .filter(Boolean)
    .join("_")
    .slice(0, 80);
  return slug ? `SIVITA_${slug}_${dateStr}.${ext}` : `SIVITA_Hasil_DWH_${dateStr}.${ext}`;
}

function getExportRows() {
  const defsToUse = getActiveExportDefs();
  return filteredRecords.map((r) => {
    const obj = {};
    defsToUse.forEach((c) => {
      obj[c.header] = c.get(r);
    });
    return obj;
  });
}

function downloadCsv() {
  const rows = getExportRows();
  if (!rows.length) return showBanner("Tidak ada data yang cocok dengan filter untuk diunduh.", true);
  const headers = Object.keys(rows[0]);
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = [headers.map(esc).join(",")];
  rows.forEach((row) => lines.push(headers.map((h) => esc(row[h])).join(",")));
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const fname = buildExportFilename("csv");
  a.download = fname;
  a.click();
  const tags = getActiveFilterSummary();
  const filterNote = tags.length ? ` (${tags.join(" • ")})` : " (Semua Data)";
  showBanner(`Berhasil mengunduh ${rows.length.toLocaleString("id-ID")} data CSV${filterNote}.`);
}

function downloadExcel() {
  if (!filteredRecords.length) return showBanner("Tidak ada data yang cocok dengan filter untuk diunduh.", true);
  if (typeof XLSX === "undefined") {
    return showBanner("Library Excel belum termuat. Silakan coba Download CSV.", true);
  }

  const allCols = getActiveExportDefs();

  const headerStyle = {
    font: { bold: true, color: { rgb: "FFFFFF" }, sz: 10 },
    fill: { fgColor: { rgb: "0B3D2E" } },
    alignment: { horizontal: "center", vertical: "center" },
  };
  const diffCellStyle = {
    font: { bold: true, color: { rgb: "DC2626" }, sz: 10 },
    fill: { fgColor: { rgb: "FEE2E2" } },
  };
  const normalCellStyle = {
    font: { color: { rgb: "0F172A" }, sz: 10 },
  };

  const aoa = [allCols.map((c) => c.header)];
  filteredRecords.forEach((r) => {
    aoa.push(allCols.map((c) => c.get(r)));
  });

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Terapkan gaya header + warna tulisan merah pada elemen yang berbeda dengan Basis Data
  for (let colIdx = 0; colIdx < allCols.length; colIdx++) {
    const hdrAddr = XLSX.utils.encode_cell({ r: 0, c: colIdx });
    if (ws[hdrAddr]) ws[hdrAddr].s = headerStyle;
  }

  filteredRecords.forEach((rec, rowIdx) => {
    const diffFields = new Set((rec.diffs || []).map((d) => d.field));
    allCols.forEach((colDef, colIdx) => {
      const addr = XLSX.utils.encode_cell({ r: rowIdx + 1, c: colIdx });
      const cell = ws[addr];
      if (!cell) return;
      // Pastikan seluruh nilai disimpan sebagai teks agar NIK/NKK/DPID/RT/RW tidak rusak di Excel
      cell.t = "s";
      cell.v = String(cell.v ?? "");
      cell.s = colDef.diffField && diffFields.has(colDef.diffField) ? diffCellStyle : normalCellStyle;
    });
  });

  ws["!cols"] = allCols.map((c) => ({
    wch: Math.max(c.header.length + 3, c.key === "alamat" || c.key === "nama" ? 24 : c.key === "nik" || c.key === "nkk" ? 19 : 14),
  }));

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Hasil_DWH");
  const fname = buildExportFilename("xlsx");
  XLSX.writeFile(wb, fname);
  const tags = getActiveFilterSummary();
  const filterNote = tags.length ? ` (${tags.join(" • ")})` : " (Semua Data)";
  showBanner(`Berhasil mengunduh ${filteredRecords.length.toLocaleString("id-ID")} data Excel dengan penanda merah${filterNote}.`);
}

/* ==================== EVENT LISTENERS ==================== */
document.addEventListener("DOMContentLoaded", async () => {
  // Buka / tutup modal login dari klik logo SIVITA besar (splash peta Kab. Gorontalo)
  const openLoginBtn = $("btn-open-login");
  if (openLoginBtn) openLoginBtn.addEventListener("click", openLoginModal);
  document.querySelectorAll("[data-trigger-login]").forEach((el) => {
    el.addEventListener("click", openLoginModal);
  });
  const closeLoginBtn = $("btn-close-login");
  if (closeLoginBtn) closeLoginBtn.addEventListener("click", closeLoginModal);
  const loginModal = $("login-modal");
  if (loginModal) {
    loginModal.addEventListener("click", (e) => {
      if (e.target === loginModal) closeLoginModal();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && loginModal && !loginModal.classList.contains("hidden")) {
      closeLoginModal();
    }
  });

  // Role tab switcher pada halaman login
  const roleBtns = document.querySelectorAll("[data-fill-role]");
  roleBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      roleBtns.forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      $("login-username").value = btn.getAttribute("data-fill-role");
      $("login-password").focus();
    });
  });

  // Toggle tampilkan/sembunyikan password
  const togglePwdBtn = $("toggle-password");
  if (togglePwdBtn) {
    togglePwdBtn.addEventListener("click", () => {
      const inp = $("login-password");
      inp.type = inp.type === "password" ? "text" : "password";
    });
  }

  $("login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("login-error");
    errEl.classList.add("hidden");
    const btn = $("login-submit-btn");
    btn.disabled = true;
    btn.textContent = "Memverifikasi...";
    try {
      const res = await apiPost(
        {
          action: "login",
          username: $("login-username").value.trim(),
          password: $("login-password").value,
        },
        false
      );
      localStorage.setItem(STORAGE_TOKEN_KEY, res.token);
      localStorage.setItem(STORAGE_USER_KEY, JSON.stringify(res.user));
      showApp(res.user);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      btn.disabled = false;
      btn.innerHTML = '<span>MASUK</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><line x1="5" y1="12" x2="19" y2="12"></line><polyline points="12 5 19 12 12 19"></polyline></svg>';
    }
  });

  // Switcher Login <-> Daftar Akun User Baru
  const btnShowReg = $("btn-show-register");
  if (btnShowReg) btnShowReg.addEventListener("click", () => setAuthMode("register"));
  const btnShowLog = $("btn-show-login");
  if (btnShowLog) btnShowLog.addEventListener("click", () => setAuthMode("login"));

  const regForm = $("register-form");
  if (regForm) {
    regForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      const errEl = $("register-error");
      errEl.classList.add("hidden");

      const namaLengkap = $("reg-fullname").value.trim();
      const username = $("reg-username").value.trim().toLowerCase();
      const password = $("reg-password").value;
      const confirmPassword = $("reg-confirm-password").value;

      if (namaLengkap.length < 3) {
        errEl.textContent = "Nama lengkap minimal 3 karakter.";
        errEl.classList.remove("hidden");
        return;
      }
      if (!/^[a-z0-9._-]{3,32}$/.test(username)) {
        errEl.textContent = "Username harus 3-32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung).";
        errEl.classList.remove("hidden");
        return;
      }
      if (password.length < 6) {
        errEl.textContent = "Password minimal 6 karakter.";
        errEl.classList.remove("hidden");
        return;
      }
      if (password !== confirmPassword) {
        errEl.textContent = "Konfirmasi password tidak cocok.";
        errEl.classList.remove("hidden");
        return;
      }

      const btn = $("register-submit-btn");
      btn.disabled = true;
      btn.textContent = "Mendaftarkan...";
      try {
        const res = await apiPost(
          {
            action: "register",
            nama_lengkap: namaLengkap,
            username,
            password,
          },
          false
        );
        regForm.reset();
        setAuthMode("login");
        $("login-username").value = username;
        $("login-password").value = "";
        roleBtns.forEach((b) => b.classList.toggle("active", b.getAttribute("data-fill-role") === "user"));
        const okEl = $("login-success");
        if (okEl) {
          okEl.textContent = res.message || "Pendaftaran berhasil! Silakan masuk menggunakan akun Anda.";
          okEl.classList.remove("hidden");
        }
        $("login-password").focus();
      } catch (err) {
        errEl.textContent = err.message;
        errEl.classList.remove("hidden");
      } finally {
        btn.disabled = false;
        btn.innerHTML = '<span>DAFTAR AKUN</span><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="23" y1="11" x2="17" y2="11"></line></svg>';
      }
    });
  }

  $("btn-logout").addEventListener("click", () => logout(false));
  $("btn-open-profile").addEventListener("click", openProfileModal);
  $("btn-close-profile").addEventListener("click", closeProfileModal);
  $("btn-cancel-profile").addEventListener("click", closeProfileModal);
  $("profile-modal").addEventListener("click", (e) => {
    if (e.target === $("profile-modal")) closeProfileModal();
  });
  $("profile-show-pwd").addEventListener("change", (e) => {
    const t = e.target.checked ? "text" : "password";
    $("profile-old-password").type = t;
    $("profile-new-password").type = t;
    $("profile-confirm-password").type = t;
  });
  $("profile-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("profile-error");
    errEl.classList.add("hidden");
    const oldPassword = $("profile-old-password").value;
    const newPassword = $("profile-new-password").value;
    const confirmPassword = $("profile-confirm-password").value;

    if (newPassword.length < 6) {
      errEl.textContent = "Password baru minimal 6 karakter.";
      errEl.classList.remove("hidden");
      return;
    }
    if (newPassword !== confirmPassword) {
      errEl.textContent = "Konfirmasi password baru tidak cocok.";
      errEl.classList.remove("hidden");
      return;
    }
    if (newPassword === oldPassword) {
      errEl.textContent = "Password baru harus berbeda dari password lama.";
      errEl.classList.remove("hidden");
      return;
    }

    const saveBtn = $("btn-save-profile");
    saveBtn.disabled = true;
    saveBtn.textContent = "Menyimpan...";
    try {
      await apiPost({
        action: "change_password",
        old_password: oldPassword,
        new_password: newPassword,
      });
      closeProfileModal();
      showBanner("Password berhasil diperbarui! Gunakan password baru pada login berikutnya.");
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Simpan Password";
    }
  });
  $("search-input").addEventListener("input", applyFiltersAndRender);
  $("filter-kategori").addEventListener("change", applyFiltersAndRender);
  $("filter-provinsi").addEventListener("change", () => {
    populateKabupatenFilter();
    applyFiltersAndRender();
  });
  $("filter-kabupaten").addEventListener("change", () => {
    populateKecamatanFilter();
    applyFiltersAndRender();
  });
  $("filter-kecamatan").addEventListener("change", () => {
    populateKelurahanFilter();
    applyFiltersAndRender();
  });
  $("filter-kelurahan").addEventListener("change", applyFiltersAndRender);
  $("filter-kesimpulan").addEventListener("change", applyFiltersAndRender);
  $("filter-status").addEventListener("change", applyFiltersAndRender);
  $("filter-verifikasi").addEventListener("change", applyFiltersAndRender);
  $("btn-reset-filters").addEventListener("click", () => {
    $("search-input").value = "";
    $("filter-kategori").value = "ALL";
    $("filter-provinsi").value = "ALL";
    populateKabupatenFilter();
    $("filter-kabupaten").value = "ALL";
    populateKecamatanFilter();
    $("filter-kecamatan").value = "ALL";
    populateKelurahanFilter();
    $("filter-kelurahan").value = "ALL";
    $("filter-kesimpulan").value = "ALL";
    $("filter-status").value = "ALL";
    $("filter-verifikasi").value = "ALL";
    applyFiltersAndRender();
  });

  // Klik Kartu KPI untuk filter cepat (tetap mempertahankan Kategori Data & Wilayah yang sedang dipilih!)
  document.querySelectorAll("[data-kpi-filter]").forEach((card) => {
    card.addEventListener("click", () => {
      const mode = card.getAttribute("data-kpi-filter");
      $("filter-kesimpulan").value = "ALL";
      $("filter-status").value = mode === "GORONTALO" || mode === "NON_GORONTALO" ? mode : "ALL";
      $("filter-verifikasi").value = mode === "DIFF_UNVERIFIED" ? "DIFF_UNVERIFIED" : "ALL";
      applyFiltersAndRender();
    });
  });

  // Klik Kartu Rekap Kesimpulan untuk filter cepat (klik ulang untuk reset ke Semua Kesimpulan)
  document.querySelectorAll("[data-ks-filter]").forEach((card) => {
    card.addEventListener("click", () => {
      const targetKs = card.getAttribute("data-ks-filter");
      const sel = $("filter-kesimpulan");
      sel.value = sel.value === targetKs ? "ALL" : targetKs;
      applyFiltersAndRender();
    });
  });
  $("btn-refresh").addEventListener("click", loadData);
  $("btn-export-csv").addEventListener("click", downloadCsv);
  $("btn-export-xlsx").addEventListener("click", downloadExcel);

  // Event Verifikasi Massal (Khusus Admin)
  $("select-all-rows").addEventListener("change", (e) => {
    const checked = e.target.checked;
    filteredRecords.forEach((r) => {
      if (checked) selectedRows.add(r.sheet_row);
      else selectedRows.delete(r.sheet_row);
    });
    renderTable();
  });
  $("btn-bulk-verify").addEventListener("click", () => runBulkVerify(true));
  $("btn-bulk-unverify").addEventListener("click", () => runBulkVerify(false));
  $("btn-bulk-clear").addEventListener("click", () => {
    selectedRows.clear();
    renderTable();
  });
  $("table-body").addEventListener("change", (e) => {
    const cb = e.target.closest("[data-select-row]");
    if (!cb) return;
    const rowNum = Number(cb.getAttribute("data-select-row"));
    if (cb.checked) selectedRows.add(rowNum);
    else selectedRows.delete(rowNum);
    const tr = cb.closest("tr");
    if (tr) tr.classList.toggle("row-selected", cb.checked);
    updateBulkBar();
  });

  // Inisialisasi & event tombol Atur Kolom
  loadVisibleCols();
  renderColumnPicker();
  applyColumnVisibility();

  const colPickerBtn = $("btn-col-picker");
  const colPickerMenu = $("col-picker-menu");
  if (colPickerBtn && colPickerMenu) {
    colPickerBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      colPickerMenu.classList.toggle("hidden");
    });
    colPickerMenu.addEventListener("click", (e) => e.stopPropagation());
    document.addEventListener("click", () => colPickerMenu.classList.add("hidden"));

    $("col-picker-list").addEventListener("change", (e) => {
      const cb = e.target.closest("[data-col-toggle]");
      if (!cb) return;
      const key = cb.getAttribute("data-col-toggle");
      if (cb.checked) {
        visibleCols.add(key);
      } else {
        visibleCols.delete(key);
      }
      saveVisibleCols();
      applyColumnVisibility();
    });

    $("btn-cols-all").addEventListener("click", () => {
      visibleCols = new Set(TABLE_COLUMNS.map((c) => c.key));
      saveVisibleCols();
      renderColumnPicker();
      applyColumnVisibility();
    });

    $("btn-cols-none").addEventListener("click", () => {
      visibleCols = new Set();
      saveVisibleCols();
      renderColumnPicker();
      applyColumnVisibility();
    });
  }

  $("btn-sync-sheet1").addEventListener("click", async () => {
    const btn = $("btn-sync-sheet1");
    btn.disabled = true;
    btn.textContent = "Menyinkronkan...";
    try {
      const res = await apiPost({ action: "sync_from_sheet1" });
      showBanner(`Berhasil menyinkronkan ${res.synced_count || 0} baris dari Sheet 1 ke Hasil_DWH!`);
      await loadData();
    } catch (err) {
      showBanner(`Gagal sinkronisasi: ${err.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = "Sinkronisasi";
    }
  });

  // Delegasi klik tombol "Lihat DWH", Zoom In/Out/Reset, dan "Edit" pada tabel
  $("table-body").addEventListener("click", (e) => {
    const ssBtn = e.target.closest("[data-toggle-ss]");
    if (ssBtn) {
      const rowNum = Number(ssBtn.getAttribute("data-toggle-ss"));
      if (expandedRows.has(rowNum)) {
        expandedRows.delete(rowNum);
        zoomLevels.delete(rowNum);
      } else {
        expandedRows.add(rowNum);
        zoomLevels.set(rowNum, 100);
      }
      renderTable();
      return;
    }
    const zIn = e.target.closest("[data-zoom-in]");
    if (zIn) {
      const rowNum = Number(zIn.getAttribute("data-zoom-in"));
      const cur = zoomLevels.get(rowNum) || 100;
      zoomLevels.set(rowNum, Math.min(250, cur + 25));
      renderTable();
      return;
    }
    const zOut = e.target.closest("[data-zoom-out]");
    if (zOut) {
      const rowNum = Number(zOut.getAttribute("data-zoom-out"));
      const cur = zoomLevels.get(rowNum) || 100;
      zoomLevels.set(rowNum, Math.max(50, cur - 25));
      renderTable();
      return;
    }
    const zReset = e.target.closest("[data-zoom-reset]");
    if (zReset) {
      const rowNum = Number(zReset.getAttribute("data-zoom-reset"));
      zoomLevels.set(rowNum, 100);
      renderTable();
      return;
    }
    const verifyBtn = e.target.closest("[data-toggle-verify]");
    if (verifyBtn) {
      const rowNum = Number(verifyBtn.getAttribute("data-toggle-verify"));
      const nextVal = verifyBtn.getAttribute("data-next-verify") === "1";
      verifyBtn.disabled = true;
      verifyBtn.textContent = "Menyimpan...";
      apiPost({ action: "toggle_verify", sheet_row: rowNum, verified: nextVal })
        .then((res) => {
          const targetRec = allRecords.find((r) => r.sheet_row === rowNum);
          if (targetRec) {
            targetRec.verified = Boolean(res.verified);
            targetRec.verified_info = res.verified_info || "";
          }
          const curVerFilter = $("filter-verifikasi").value;
          if (nextVal && (curVerFilter === "DIFF_UNVERIFIED" || curVerFilter === "UNVERIFIED")) {
            expandedRows.delete(rowNum);
            zoomLevels.delete(rowNum);
          }
          updateKpis();
          applyFiltersAndRender();
          showBanner(
            nextVal
              ? "Data berhasil ditandai Sudah Dicek (Terverifikasi)."
              : "Tanda verifikasi pada data ini telah dibatalkan."
          );
        })
        .catch((err) => {
          verifyBtn.disabled = false;
          verifyBtn.textContent = nextVal ? "✓ Tandai Sudah Dicek" : "✓ Sudah Dicek";
          showBanner(`Gagal memperbarui status verifikasi: ${err.message}`, true);
        });
      return;
    }
    const editBtn = e.target.closest("[data-edit-row]");
    if (editBtn) {
      openEditModal(Number(editBtn.getAttribute("data-edit-row")));
    }
  });

  $("btn-close-modal").addEventListener("click", closeEditModal);
  $("btn-cancel-edit").addEventListener("click", closeEditModal);

  // Fitur geser (drag & drop) jendela Edit Data agar tidak menghalangi tangkapan layar DWH
  const modalCard = $("edit-modal-card");
  const modalHeader = $("edit-modal-header");
  if (modalCard && modalHeader) {
    let isDragging = false;
    let offsetX = 0;
    let offsetY = 0;

    modalHeader.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      isDragging = true;
      const rect = modalCard.getBoundingClientRect();
      modalCard.style.right = "auto";
      modalCard.style.left = `${rect.left}px`;
      modalCard.style.top = `${rect.top}px`;
      offsetX = e.clientX - rect.left;
      offsetY = e.clientY - rect.top;
      modalHeader.setPointerCapture(e.pointerId);
    });

    modalHeader.addEventListener("pointermove", (e) => {
      if (!isDragging) return;
      const maxLeft = Math.max(0, window.innerWidth - 120);
      const maxTop = Math.max(0, window.innerHeight - 60);
      const nextLeft = Math.min(maxLeft, Math.max(-modalCard.offsetWidth + 120, e.clientX - offsetX));
      const nextTop = Math.min(maxTop, Math.max(0, e.clientY - offsetY));
      modalCard.style.left = `${nextLeft}px`;
      modalCard.style.top = `${nextTop}px`;
    });

    const stopDrag = () => {
      isDragging = false;
    };
    modalHeader.addEventListener("pointerup", stopDrag);
    modalHeader.addEventListener("pointercancel", stopDrag);
  }

  $("edit-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const errEl = $("edit-error");
    errEl.classList.add("hidden");
    const saveBtn = $("btn-save-edit");
    saveBtn.disabled = true;
    saveBtn.textContent = "Menyimpan...";
    try {
      const sheetRow = Number($("edit-sheet-row").value);
      const ksEdit = $("edit-kesimpulan").value;
      const record = {
        nik: $("edit-nik").value.trim(),
        nkk: $("edit-nkk").value.trim(),
        nama: $("edit-nama").value.trim(),
        tempat_lahir: $("edit-tempat-lahir").value.trim(),
        tanggal_lahir: $("edit-tanggal-lahir").value.trim(),
        kelamin: $("edit-kelamin").value,
        sts_kawin: $("edit-sts-kawin").value,
        alamat: $("edit-alamat").value.trim(),
        rt: formatRtRw3Digit($("edit-rt").value, ksEdit),
        rw: formatRtRw3Digit($("edit-rw").value, ksEdit),
        kelurahan: $("edit-kelurahan").value.trim(),
        kecamatan: $("edit-kecamatan").value.trim(),
        kab_kota: $("edit-kab-kota").value.trim(),
        provinsi: $("edit-provinsi").value.trim(),
        kesimpulan: ksEdit,
      };
      await apiPost({ action: "update_record", sheet_row: sheetRow, record });
      closeEditModal();
      showBanner("Perubahan berhasil disimpan ke sheet Hasil_DWH!");
      await loadData();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove("hidden");
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = "Simpan Perubahan";
    }
  });

  // Auto-restore sesi jika token masih valid
  const existingToken = getToken();
  if (existingToken) {
    try {
      const me = await apiPost({ action: "me" });
      showApp(me.user);
      return;
    } catch {
      logout(true);
    }
  }
  showLogin();
});
