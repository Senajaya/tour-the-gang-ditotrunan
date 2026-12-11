// =========================================================
// KONFIGURASI SUPABASE AUTH (ISI URL & KEY SUPABASE ANDA)
// =========================================================
const SUPABASE_URL = 'https://qfzkggkoagpfbhllmnhs.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_JhV7xkjScvoOqZCt35kDjg_zNKXTPxO';
const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

let currentUser = null;
let currentRole = 'kontributor';
let isRegisterMode = false;

const DITOTRUNAN_CENTER = [-8.1335, 113.2248];
let map = null;
let markersLayer = null;
let geofenceLayer = null;
let tourLine = null;
let userMarker = null;
let userAccuracyCircle = null;
let isPickingLocation = false;
let allLocations = [];

// State Audio Pemandu Otomatis (Geofence)
let isAudioGuideActive = false;
let watchId = null;
let spokenLocationIds = new Set(); // Mencegah suara berulang terus di titik yang sama

const categoryStyle = {
  layanan:   { color: '#047857', label: 'Layanan Publik', icon: '🏛️' },
  kuliner:   { color: '#d97706', label: 'Kuliner & UMKM', icon: '🍜' },
  kesehatan: { color: '#dc2626', label: 'Kesehatan',      icon: '🏥' },
  fasilitas: { color: '#2563eb', label: 'Fasilitas Umum', icon: '🕌' }
};

// =========================================================
// 1. NAVIGASI & AUTENTIKASI
// =========================================================
function showView(viewId) {
  ['landingView', 'loginView', 'appView'].forEach(id => {
    document.getElementById(id).classList.add('hidden');
  });
  document.getElementById(viewId).classList.remove('hidden');

  if (viewId === 'appView') {
    initMapIfNeeded();
    setTimeout(() => map.invalidateSize(), 200);
    fetchLocations();
  }
}

function toggleAuthMode() {
  isRegisterMode = !isRegisterMode;
  document.getElementById('nameField').classList.toggle('hidden', !isRegisterMode);
  document.getElementById('authTitle').textContent = isRegisterMode ? 'Daftar Akun Kontributor' : 'Masuk ke Tour The Gang';
  document.getElementById('authSubmitBtn').textContent = isRegisterMode ? 'Daftar Sekarang' : 'Masuk Sekarang';
  document.getElementById('authToggleText').textContent = isRegisterMode ? 'Sudah punya akun?' : 'Belum punya akun kontributor?';
  document.getElementById('authToggleBtn').textContent = isRegisterMode ? 'Masuk di sini' : 'Daftar Akun Baru';
}

async function handleAuth(e) {
  e.preventDefault();
  const btn = document.getElementById('authSubmitBtn');
  const email = document.getElementById('authEmail').value.trim();
  const password = document.getElementById('authPassword').value;
  const fullName = document.getElementById('authName').value.trim();

  btn.disabled = true;
  btn.textContent = 'Memproses...';

  try {
    if (isRegisterMode) {
      const { error } = await supabaseClient.auth.signUp({
        email, password, options: { data: { full_name: fullName } }
      });
      if (error) throw error;
      alert('Pendaftaran berhasil! Silakan cek email Anda untuk klik tautan konfirmasi sebelum masuk.');
      toggleAuthMode();
    } else {
      const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
      if (error) throw error;
      await loadUserSession(data.user);
    }
  } catch (err) {
    alert('Gagal: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = isRegisterMode ? 'Daftar Sekarang' : 'Masuk Sekarang';
  }
}

async function loadUserSession(user) {
  currentUser = user;
  const { data: profile } = await supabaseClient
    .from('profiles')
    .select('role, full_name')
    .eq('id', user.id)
    .single();

  currentRole = profile?.role || 'kontributor';

  const badge = document.getElementById('roleBadge');
  badge.textContent = currentRole.toUpperCase();
  badge.className = currentRole === 'admin'
    ? 'text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-rose-500 text-white'
    : 'text-[10px] font-extrabold uppercase px-2 py-0.5 rounded bg-amber-400 text-slate-900';

  document.getElementById('userEmailDisplay').textContent = `${user.email} • Ditotrunan`;
  document.getElementById('adminQueueBtn').classList.toggle('hidden', currentRole !== 'admin');
  document.getElementById('contributorNotice').classList.toggle('hidden', currentRole === 'admin');

  showView('appView');
}

async function logoutUser() {
  stopAudioGuide();
  await supabaseClient.auth.signOut();
  currentUser = null;
  currentRole = 'kontributor';
  showView('landingView');
}

supabaseClient.auth.getSession().then(({ data: { session } }) => {
  if (session?.user) loadUserSession(session.user);
});

// =========================================================
// 2. FITUR UNGGULAN: AUDIO PEMANDU OTOMATIS (GEOFENCE 30M)
// =========================================================
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3; // Radius bumi dalam meter
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function playAudioStory(title, storyText) {
  if (!('speechSynthesis' in window)) {
    alert('Browser Anda tidak mendukung fitur suara pemandu.');
    return;
  }

  window.speechSynthesis.cancel(); // Hentikan suara sebelumnya jika ada

  const textToSpeak = storyText && storyText.trim().length > 0
    ? storyText
    : `Anda berada di sekitar ${title}, Kelurahan Ditotrunan.`;

  document.getElementById('audioTitle').textContent = title;
  document.getElementById('audioSubtitle').textContent = textToSpeak;
  document.getElementById('audioPlayerBar').classList.remove('hidden');

  const utterance = new SpeechSynthesisUtterance(textToSpeak);
  utterance.lang = 'id-ID'; // Bahasa Indonesia
  utterance.rate = 0.96;    // Kecepatan bicara natural
  utterance.pitch = 1.0;

  utterance.onend = () => {
    document.getElementById('audioPlayerBar').classList.add('hidden');
  };

  window.speechSynthesis.speak(utterance);
}

function stopAudioStory() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  document.getElementById('audioPlayerBar').classList.add('hidden');
}

function toggleAudioGuide() {
  if (isAudioGuideActive) {
    stopAudioGuide();
  } else {
    startAudioGuide();
  }
}

function startAudioGuide() {
  if (!navigator.geolocation) {
    alert('Perangkat Anda tidak mendukung pelacakan GPS.');
    return;
  }

  // Pancing izin audio browser saat tombol diklik pengguna
  playAudioStory('Mode Pemandu Otomatis Aktif', 'Mode pemandu audio otomatis diaktifkan. Narasi akan berbunyi saat Anda mendekati titik lokasi dalam radius tiga puluh meter.');

  isAudioGuideActive = true;
  spokenLocationIds.clear();

  const btn = document.getElementById('audioGuideToggle');
  btn.classList.add('guide-active', 'bg-emerald-950', 'border-emerald-400');
  document.getElementById('guideStatusText').textContent = 'ON (Radar 30m)';

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      updateUserPositionOnMap(latitude, longitude);

      // Cek jarak pengguna ke semua titik lokasi yang sudah approved
      allLocations
        .filter(loc => loc.status === 'approved')
        .forEach(loc => {
          const radius = loc.trigger_radius || 30;
          const dist = getDistanceMeters(latitude, longitude, loc.latitude, loc.longitude);

          if (dist <= radius && !spokenLocationIds.has(loc.id)) {
            spokenLocationIds.add(loc.id);
            map.flyTo([loc.latitude, loc.longitude], 18);
            const story = loc.audio_story || loc.description || `Selamat datang di ${loc.name}, ${loc.gang_address}.`;
            playAudioStory(`${loc.name} (${Math.round(dist)}m)`, story);
          }
        });
    },
    (err) => {
      alert('Gagal melacak posisi GPS: ' + err.message);
      stopAudioGuide();
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 10000 }
  );
}

function stopAudioGuide() {
  isAudioGuideActive = false;
  if (watchId !== null) {
    navigator.geolocation.clearWatch(watchId);
    watchId = null;
  }
  stopAudioStory();
  const btn = document.getElementById('audioGuideToggle');
  btn.classList.remove('guide-active', 'bg-emerald-950', 'border-emerald-400');
  document.getElementById('guideStatusText').textContent = 'OFF';
}

function updateUserPositionOnMap(lat, lng) {
  if (userMarker) map.removeLayer(userMarker);
  if (userAccuracyCircle) map.removeLayer(userAccuracyCircle);

  userMarker = L.circleMarker([lat, lng], {
    radius: 9, fillColor: '#2563eb', color: '#ffffff', weight: 3, fillOpacity: 1
  }).addTo(map).bindPopup('<b>Posisi Anda Sekarang</b>');

  userAccuracyCircle = L.circle([lat, lng], {
    radius: 30, color: '#10b981', fillColor: '#10b981', fillOpacity: 0.12, weight: 1
  }).addTo(map);
}

// =========================================================
// 3. PETA & RENDER DATA LOKASI
// =========================================================
function initMapIfNeeded() {
  if (map) return;
  map = L.map('map').setView(DITOTRUNAN_CENTER, 16);

  const osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; OpenStreetMap'
  }).addTo(map);

  const satelitLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 19, attribution: '&copy; Esri Satellite'
  });

  L.control.layers({ "Peta Jalan (OSM)": osmLayer, "Citra Satelit": satelitLayer }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
  geofenceLayer = L.layerGroup().addTo(map);

  map.on('click', function(e) {
    if (!isPickingLocation) return;
    document.getElementById('fLat').value = e.latlng.lat.toFixed(6);
    document.getElementById('fLng').value = e.latlng.lng.toFixed(6);
    isPickingLocation = false;
    document.getElementById('pickBanner').classList.add('hidden');
    map.getContainer().style.cursor = '';
    toggleAddModal(true);
  });
}

async function fetchLocations() {
  try {
    const res = await fetch(`/api/locations?role=${currentRole}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat data');
    allLocations = data;
    renderLocations();
    if (currentRole === 'admin') renderApprovalQueue();
  } catch (err) {
    document.getElementById('locationList').innerHTML =
      `<div class="p-4 bg-red-50 text-red-700 text-xs rounded-lg">Gagal memuat data: ${err.message}</div>`;
  }
}

function renderLocations() {
  const keyword = document.getElementById('searchInput').value.toLowerCase();
  const cat = document.getElementById('categoryFilter').value;
  const listEl = document.getElementById('locationList');

  markersLayer.clearLayers();
  geofenceLayer.clearLayers();
  listEl.innerHTML = '';

  const approvedLocations = allLocations.filter(item => item.status === 'approved');
  const filtered = approvedLocations.filter(item => {
    const matchCat = cat === 'all' || item.category === cat;
    const matchKey = item.name.toLowerCase().includes(keyword) || item.gang_address.toLowerCase().includes(keyword);
    return matchCat && matchKey;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-slate-400 text-center py-6">Tidak ada lokasi yang cocok.</p>`;
    return;
  }

  filtered.forEach(loc => {
    const style = categoryStyle[loc.category] || categoryStyle.fasilitas;
    const cleanPhone = (loc.phone || '').replace(/[^0-9]/g, '');
    const waText = encodeURIComponent(`Halo ${loc.name}, saya melihat informasi lokasi Anda di aplikasi Tour The Gang Ditotrunan.`);
    const safeName = loc.name.replace(/'/g, "\\'");
    const safeStory = (loc.audio_story || loc.description || '').replace(/'/g, "\\'").replace(/\n/g, ' ');

    // Lingkaran radius 30m di peta sebagai penanda zona audio pemandu
    L.circle([loc.latitude, loc.longitude], {
      radius: loc.trigger_radius || 30,
      color: style.color,
      fillColor: style.color,
      fillOpacity: 0.08,
      weight: 1,
      dashArray: '4, 4'
    }).addTo(geofenceLayer);

    const customIcon = L.divIcon({
      className: '',
      html: `<div class="custom-pin" style="background:${style.color};width:34px;height:34px;font-size:15px;">${style.icon}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    const popupHtml = `
      <div class="min-w-[210px] space-y-1.5">
        <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100">${style.label}</span>
        <h3 class="font-bold text-sm text-slate-900">${loc.name}</h3>
        <p class="text-xs text-slate-600">${loc.gang_address}</p>
        <button onclick="playAudioStory('${safeName}', '${safeStory}')"
          class="w-full bg-amber-400 hover:bg-amber-300 text-slate-900 text-xs font-bold py-1.5 rounded mt-1">
          🎧 Dengarkan Cerita Gang
        </button>
        <div class="pt-1 flex gap-1.5">
          ${cleanPhone ? `<a href="https://wa.me/${cleanPhone}?text=${waText}" target="_blank" class="flex-1 text-center bg-emerald-600 text-white text-xs font-semibold py-1.5 rounded">WhatsApp</a>` : ''}
          <a href="https://www.google.com/maps/dir/?api=1&destination=${loc.latitude},${loc.longitude}" target="_blank" class="px-2.5 bg-blue-600 text-white text-xs font-semibold py-1.5 rounded">Rute</a>
        </div>
      </div>
    `;

    L.marker([loc.latitude, loc.longitude], { icon: customIcon }).bindPopup(popupHtml).addTo(markersLayer);

    const card = document.createElement('div');
    card.className = 'border border-slate-200 rounded-xl p-3 hover:border-emerald-500 transition bg-white shadow-sm space-y-2';
    card.innerHTML = `
      <div class="flex justify-between items-start gap-2 cursor-pointer" onclick="focusLocation(${loc.latitude}, ${loc.longitude})">
        <div>
          <span class="text-[10px] font-bold px-2 py-0.5 rounded-full text-white" style="background:${style.color}">${style.icon} ${style.label}</span>
          ${loc.pending_edit ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 ml-1">⏳ Review Edit</span>` : ''}
          <h3 class="font-bold text-sm text-slate-900 mt-1">${loc.name}</h3>
          <p class="text-xs text-slate-500">${loc.gang_address}</p>
        </div>
        <div class="flex gap-1">
          <button type="button" onclick="event.stopPropagation(); playAudioStory('${safeName}', '${safeStory}')"
            class="text-[11px] bg-amber-400 hover:bg-amber-300 px-2 py-1 rounded font-bold text-slate-900" title="Putar Audio Pemandu">🎧</button>
          <button type="button" onclick="event.stopPropagation(); openEditModal(${loc.id})"
            class="text-[11px] bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded text-slate-700" title="Edit">✏️</button>
          ${currentRole === 'admin' ? `
            <button type="button" onclick="event.stopPropagation(); deleteLocation(${loc.id}, '${safeName}')"
              class="text-[11px] bg-red-100 hover:bg-red-200 px-2 py-1 rounded text-red-700" title="Hapus">🗑️</button>
          ` : ''}
        </div>
      </div>
      <p class="text-xs text-slate-600">${loc.description || ''}</p>
      <div class="flex items-center justify-between text-[11px] text-slate-400">
        <span>🕒 ${loc.open_hours || '-'}</span>
        <span class="font-mono">${loc.latitude.toFixed(5)}, ${loc.longitude.toFixed(5)}</span>
      </div>
      <div class="flex gap-2 pt-1">
        ${cleanPhone ? `
          <a href="https://wa.me/${cleanPhone}?text=${waText}" target="_blank" class="flex-1 text-center bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-1.5 rounded-lg">💬 WhatsApp</a>
          <a href="tel:+${cleanPhone}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold px-3 py-1.5 rounded-lg">📞 Telp</a>
        ` : `<span class="flex-1 text-center text-xs text-slate-400 py-1.5 bg-slate-50 rounded-lg">Kontak belum tersedia</span>`}
        <a href="https://www.google.com/maps/dir/?api=1&destination=${loc.latitude},${loc.longitude}" target="_blank" class="bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold px-3 py-1.5 rounded-lg">🧭 Maps</a>
      </div>
    `;
    listEl.appendChild(card);
  });
}

// =========================================================
// 4. PANEL PERSETUJUAN ADMIN & FORM MODAL
// =========================================================
function renderApprovalQueue() {
  const queueItems = allLocations.filter(l => l.status === 'pending' || l.pending_edit !== null);
  document.getElementById('pendingCount').textContent = queueItems.length;

  const container = document.getElementById('pendingList');
  if (queueItems.length === 0) {
    container.innerHTML = `<p class="text-sm text-slate-400 text-center py-6">Tidak ada usulan yang menunggu persetujuan.</p>`;
    return;
  }

  container.innerHTML = queueItems.map(item => {
    const isNew = item.status === 'pending';
    const preview = isNew ? item : item.pending_edit;
    return `
      <div class="border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-2">
        <div class="flex justify-between items-center">
          <span class="text-[11px] font-bold px-2.5 py-0.5 rounded-full ${isNew ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}">
            ${isNew ? '🆕 USULAN TITIK BARU' : '✏️ USULAN EDIT DATA'}
          </span>
          <span class="text-[11px] text-slate-500">Pengusul: <b>${item.submitted_by || 'Kontributor'}</b></span>
        </div>
        <h4 class="font-bold text-sm text-slate-900">${preview.name}</h4>
        <p class="text-xs text-slate-600">${preview.gang_address} • <span class="font-mono">${preview.latitude}, ${preview.longitude}</span></p>
        <p class="text-xs text-emerald-800 bg-emerald-50 p-2 rounded">🎧 <b>Naskah Audio:</b> "${preview.audio_story || '-'}"</p>
        <div class="flex gap-2 pt-2">
          <button onclick="processApproval(${item.id}, 'approve')" class="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold py-2 rounded-lg">
            ✅ Setujui &amp; Tayangkan
          </button>
          <button onclick="processApproval(${item.id}, 'reject')" class="flex-1 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold py-2 rounded-lg">
            ❌ Tolak Usulan
          </button>
        </div>
      </div>
    `;
  }).join('');
}

async function processApproval(id, action) {
  try {
    const res = await fetch('/api/locations', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, action, role: currentRole })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    alert(result.message);
    fetchLocations();
  } catch (err) {
    alert('Gagal memproses: ' + err.message);
  }
}

function toggleApprovalModal(show) {
  document.getElementById('approvalModal').classList.toggle('hidden', !show);
}

function openCreateModal() {
  document.getElementById('addForm').reset();
  document.getElementById('fId').value = '';
  document.getElementById('modalTitle').textContent = currentRole === 'admin' ? 'Tambah Titik Lokasi Baru' : 'Usulkan Titik Lokasi Baru';
  toggleAddModal(true);
}

function openEditModal(id) {
  const loc = allLocations.find(item => item.id === id);
  if (!loc) return;

  document.getElementById('fId').value = loc.id;
  document.getElementById('fName').value = loc.name;
  document.getElementById('fCategory').value = loc.category;
  document.getElementById('fPhone').value = loc.phone || '';
  document.getElementById('fAddress').value = loc.gang_address;
  document.getElementById('fLat').value = loc.latitude;
  document.getElementById('fLng').value = loc.longitude;
  document.getElementById('fHours').value = loc.open_hours || '';
  document.getElementById('fDesc').value = loc.description || '';
  document.getElementById('fAudioStory').value = loc.audio_story || '';

  document.getElementById('modalTitle').textContent = currentRole === 'admin' ? 'Edit Titik Lokasi' : 'Usulkan Perubahan Data';
  toggleAddModal(true);
}

async function saveLocation(e) {
  e.preventDefault();
  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = 'Mengirim...';

  const id = document.getElementById('fId').value;
  const isEdit = Boolean(id);

  const payload = {
    id: isEdit ? parseInt(id) : undefined,
    role: currentRole,
    userEmail: currentUser?.email,
    name: document.getElementById('fName').value,
    category: document.getElementById('fCategory').value,
    gang_address: document.getElementById('fAddress').value,
    latitude: document.getElementById('fLat').value,
    longitude: document.getElementById('fLng').value,
    phone: document.getElementById('fPhone').value,
    open_hours: document.getElementById('fHours').value,
    description: document.getElementById('fDesc').value,
    audio_story: document.getElementById('fAudioStory').value
  };

  try {
    const res = await fetch('/api/locations', {
      method: isEdit ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Gagal menyimpan');

    alert(result.message);
    document.getElementById('addForm').reset();
    document.getElementById('fId').value = '';
    toggleAddModal(false);
    fetchLocations();
  } catch (err) {
    alert('Gagal: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Kirim Data';
  }
}

async function deleteLocation(id, name) {
  if (!confirm(`Yakin ingin menghapus titik "${name}" secara permanen?`)) return;
  try {
    const res = await fetch(`/api/locations?id=${id}&role=${currentRole}`, { method: 'DELETE' });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    fetchLocations();
  } catch (err) {
    alert('Gagal menghapus: ' + err.message);
  }
}

function focusLocation(lat, lng) { map.flyTo([lat, lng], 18); }

function locateUser() {
  if (!navigator.geolocation) return alert('Browser Anda tidak mendukung GPS.');
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude, longitude } = pos.coords;
    updateUserPositionOnMap(latitude, longitude);
    map.flyTo([latitude, longitude], 17);
  }, () => alert('Gagal mendapatkan lokasi GPS. Pastikan izin lokasi diaktifkan.'), { enableHighAccuracy: true });
}

function toggleTourRoute() {
  const btn = document.getElementById('tourBtn');
  if (tourLine) {
    map.removeLayer(tourLine);
    tourLine = null;
    btn.classList.remove('bg-emerald-700', 'text-white');
    return;
  }
  const tourStops = allLocations
    .filter(l => l.status === 'approved' && l.tour_order > 0)
    .sort((a, b) => a.tour_order - b.tour_order)
    .map(l => [l.latitude, l.longitude]);

  if (tourStops.length < 2) return alert('Minimal butuh 2 titik dengan urutan tour_order > 0.');
  tourLine = L.polyline(tourStops, { color: '#059669', weight: 5, dashArray: '8, 8' }).addTo(map);
  map.fitBounds(tourLine.getBounds(), { padding: [40, 40] });
  btn.classList.add('bg-emerald-700', 'text-white');
}

function toggleAddModal(show) {
  document.getElementById('addModal').classList.toggle('hidden', !show);
}

function startMapPick() {
  toggleAddModal(false);
  isPickingLocation = true;
  document.getElementById('pickBanner').classList.remove('hidden');
  map.getContainer().style.cursor = 'crosshair';
}