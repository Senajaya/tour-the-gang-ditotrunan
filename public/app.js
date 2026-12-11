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
let gangPathsLayer = null;
let tourLine = null;
let userMarker = null;
let userAccuracyCircle = null;
let currentUserCoords = null; // Menyimpan posisi GPS terkini pengguna

let isPickingLocation = false;
let allLocations = [];
let allGangPaths = [];
let userStamps = [];

// State Gambar Jalur Mikro Gang
let isDrawingPath = false;
let draftPathCoords = [];
let draftPathPolyline = null;

// State Audio Pemandu Otomatis
let isAudioGuideActive = false;
let watchId = null;
let spokenLocationIds = new Set();

const categoryStyle = {
  layanan:   { color: '#047857', label: 'Layanan Publik', icon: '🏛️' },
  kuliner:   { color: '#d97706', label: 'Kuliner & UMKM', icon: '🍜' },
  kesehatan: { color: '#dc2626', label: 'Kesehatan',      icon: '🏥' },
  fasilitas: { color: '#2563eb', label: 'Fasilitas Umum', icon: '🕌' }
};

const pathStyleMap = {
  jalan_kaki: { color: '#059669', label: '🚶 Khusus Pejalan Kaki / Sepeda', dash: null },
  motor:      { color: '#f97316', label: '🛵 Muat Motor / Gang Sempit', dash: null },
  portal:     { color: '#e11d48', label: '🚧 Jalur Berportal / Jam Tutup', dash: '8, 6' }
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
    fetchAllData();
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
      alert('Pendaftaran berhasil! Silakan cek email untuk klik tautan konfirmasi.');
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
    .select('role')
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
// 2. HITUNG JARAK GPS & PASPOR DIGITAL WARGA (CHECK-IN < 30M)
// =========================================================
function getDistanceMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const p1 = lat1 * Math.PI / 180;
  const p2 = lat2 * Math.PI / 180;
  const dp = (lat2 - lat1) * Math.PI / 180;
  const dl = (lon2 - lon1) * Math.PI / 180;
  const a = Math.sin(dp / 2) * Math.sin(dp / 2) +
            Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function fetchPassportStamps() {
  if (!currentUser) return;
  try {
    const res = await fetch(`/api/locations?resource=passport&user_id=${currentUser.id}`);
    const data = await res.json();
    if (res.ok) {
      userStamps = data;
      updatePassportUI();
    }
  } catch (err) {
    console.error('Gagal memuat paspor:', err);
  }
}

function updatePassportUI() {
  const count = userStamps.length;
  const pct = Math.min(100, (count / 5) * 100);

  document.getElementById('stampCountBadge').textContent = count;
  document.getElementById('passportProgressText').textContent = `${count} / 5 Cap`;
  document.getElementById('passportProgressBar').style.width = `${pct}%`;

  // Tampilkan Lencana & Voucher jika sudah >= 5 cap
  document.getElementById('rewardCard').classList.toggle('hidden', count < 5);

  const historyEl = document.getElementById('stampHistoryList');
  if (count === 0) {
    historyEl.innerHTML = `<p class="text-slate-400 text-center py-4">Belum ada cap paspor. Datangi titik lokasi (&lt; 30m) dan tekan Check-in!</p>`;
    return;
  }

  historyEl.innerHTML = userStamps.map(s => `
    <div class="flex items-center justify-between bg-slate-50 border rounded-lg p-2.5">
      <div>
        <div class="font-bold text-slate-800">✅ ${s.locations?.name || 'Titik Lokasi'}</div>
        <div class="text-[11px] text-slate-500">${s.locations?.gang_address || ''}</div>
      </div>
      <span class="text-[10px] font-bold bg-indigo-100 text-indigo-800 px-2 py-1 rounded">TERCAP</span>
    </div>
  `).join('');
}

async function checkInLocation(locationId, locName, locLat, locLng) {
  if (!currentUser) return alert('Silakan login terlebih dahulu.');

  // Ambil posisi GPS terbaru pengguna untuk validasi < 30 meter
  navigator.geolocation.getCurrentPosition(
    async (pos) => {
      const { latitude, longitude } = pos.coords;
      updateUserPositionOnMap(latitude, longitude);

      const distance = getDistanceMeters(latitude, longitude, locLat, locLng);
      if (distance > 30) {
        alert(`❌ Anda masih berjarak ${Math.round(distance)} meter dari "${locName}". Dekati lokasi hingga jarak kurang dari 30 meter untuk mendapatkan Cap Paspor!`);
        return;
      }

      try {
        const res = await fetch('/api/locations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            resource: 'passport',
            user_id: currentUser.id,
            user_email: currentUser.email,
            location_id: locationId
          })
        });
        const result = await res.json();
        if (!res.ok) throw new Error(result.error);

        alert(`🎉 Selamat! Anda berhasil Check-in dan mendapat Cap Paspor di "${locName}" (Jarak: ${Math.round(distance)}m).`);
        await fetchPassportStamps();
        renderLocations();
      } catch (err) {
        alert('Gagal Check-in: ' + err.message);
      }
    },
    () => alert('Gagal membaca GPS HP Anda. Pastikan izin lokasi aktif.'),
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

function togglePassportModal(show) {
  document.getElementById('passportModal').classList.toggle('hidden', !show);
}

// =========================================================
// 3. LIVE STATUS REAL-TIME TINGKAT GANG
// =========================================================
async function promptLiveStatus(locationId, currentStatus) {
  const newStatus = prompt(
    'Masukkan Kabar Live / Pengumuman Real-Time untuk titik ini:\n(Contoh: "Kue lupis baru matang hangat!" atau "Posyandu pindah ke Balai RW 02")',
    currentStatus || ''
  );
  if (newStatus === null) return; // Pengguna menekan Cancel

  try {
    const res = await fetch('/api/locations', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update_live_status',
        id: locationId,
        live_status: newStatus
      })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);
    alert(result.message);
    fetchLocations();
  } catch (err) {
    alert('Gagal memperbarui Live Status: ' + err.message);
  }
}

// =========================================================
// 4. PETA JALUR MIKRO GANG (MICRO-NAVIGATION POLYLINES)
// =========================================================
async function fetchGangPaths() {
  try {
    const res = await fetch('/api/locations?resource=paths');
    const data = await res.json();
    if (res.ok) {
      allGangPaths = data;
      renderGangPaths();
    }
  } catch (err) {
    console.error('Gagal memuat jalur gang:', err);
  }
}

function renderGangPaths() {
  gangPathsLayer.clearLayers();
  allGangPaths.forEach(path => {
    const style = pathStyleMap[path.path_type] || pathStyleMap.jalan_kaki;
    const poly = L.polyline(path.coordinates, {
      color: style.color,
      weight: 5,
      opacity: 0.85,
      dashArray: style.dash
    }).addTo(gangPathsLayer);

    poly.bindPopup(`
      <div class="min-w-[190px] space-y-1">
        <span class="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100">${style.label}</span>
        <h4 class="font-bold text-sm text-slate-900">${path.name}</h4>
        <p class="text-xs text-slate-600">${path.condition_note || 'Tidak ada catatan khusus.'}</p>
        ${currentRole === 'admin' ? `<button onclick="deleteGangPath(${path.id})" class="text-[11px] text-rose-600 underline pt-1">Hapus Jalur</button>` : ''}
      </div>
    `);
  });
}

function startDrawGangPath() {
  isDrawingPath = true;
  draftPathCoords = [];
  if (draftPathPolyline) map.removeLayer(draftPathPolyline);
  document.getElementById('pathPointCount').textContent = '0';
  document.getElementById('drawPathBanner').classList.remove('hidden');
  map.getContainer().style.cursor = 'crosshair';
}

function finishDrawGangPath() {
  if (draftPathCoords.length < 2) {
    alert('Klik minimal 2 titik di peta untuk membentuk jalur gang.');
    return;
  }
  isDrawingPath = false;
  document.getElementById('drawPathBanner').classList.add('hidden');
  map.getContainer().style.cursor = '';
  document.getElementById('pathModal').classList.remove('hidden');
}

function cancelDrawGangPath() {
  isDrawingPath = false;
  draftPathCoords = [];
  if (draftPathPolyline) map.removeLayer(draftPathPolyline);
  document.getElementById('drawPathBanner').classList.add('hidden');
  map.getContainer().style.cursor = '';
}

async function saveGangPath(e) {
  e.preventDefault();
  try {
    const res = await fetch('/api/locations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        resource: 'paths',
        name: document.getElementById('pName').value,
        path_type: document.getElementById('pType').value,
        condition_note: document.getElementById('pNote').value,
        coordinates: draftPathCoords,
        created_by: currentUser?.email
      })
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error);

    alert(result.message);
    if (draftPathPolyline) map.removeLayer(draftPathPolyline);
    document.getElementById('pathModal').classList.add('hidden');
    e.target.reset();
    fetchGangPaths();
  } catch (err) {
    alert('Gagal menyimpan jalur: ' + err.message);
  }
}

async function deleteGangPath(id) {
  if (!confirm('Hapus jalur gang ini?')) return;
  await fetch(`/api/locations?resource=paths&id=${id}&role=${currentRole}`, { method: 'DELETE' });
  fetchGangPaths();
}

// =========================================================
// 5. AUDIO PEMANDU OTOMATIS (GEOFENCE 30M)
// =========================================================
function playAudioStory(title, storyText) {
  if (!('speechSynthesis' in window)) return alert('Browser tidak mendukung suara pemandu.');
  window.speechSynthesis.cancel();

  const textToSpeak = storyText?.trim() || `Anda berada di sekitar ${title}, Kelurahan Ditotrunan.`;
  document.getElementById('audioTitle').textContent = title;
  document.getElementById('audioSubtitle').textContent = textToSpeak;
  document.getElementById('audioPlayerBar').classList.remove('hidden');

  const utterance = new SpeechSynthesisUtterance(textToSpeak);
  utterance.lang = 'id-ID';
  utterance.rate = 0.96;
  utterance.onend = () => document.getElementById('audioPlayerBar').classList.add('hidden');
  window.speechSynthesis.speak(utterance);
}

function stopAudioStory() {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  document.getElementById('audioPlayerBar').classList.add('hidden');
}

function toggleAudioGuide() {
  isAudioGuideActive ? stopAudioGuide() : startAudioGuide();
}

function startAudioGuide() {
  if (!navigator.geolocation) return alert('Perangkat tidak mendukung GPS.');
  playAudioStory('Pemandu Otomatis Aktif', 'Mode pemandu otomatis aktif. Narasi akan berbunyi saat Anda berada dalam radius tiga puluh meter dari titik lokasi.');
  isAudioGuideActive = true;
  spokenLocationIds.clear();

  const btn = document.getElementById('audioGuideToggle');
  btn.classList.add('guide-active', 'bg-emerald-950', 'border-emerald-400');
  document.getElementById('guideStatusText').textContent = 'ON';

  watchId = navigator.geolocation.watchPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      updateUserPositionOnMap(latitude, longitude);

      allLocations.filter(l => l.status === 'approved').forEach(loc => {
        const dist = getDistanceMeters(latitude, longitude, loc.latitude, loc.longitude);
        if (dist <= (loc.trigger_radius || 30) && !spokenLocationIds.has(loc.id)) {
          spokenLocationIds.add(loc.id);
          map.flyTo([loc.latitude, loc.longitude], 18);
          playAudioStory(`${loc.name} (${Math.round(dist)}m)`, loc.audio_story || loc.description);
        }
      });
    },
    (err) => { alert('GPS error: ' + err.message); stopAudioGuide(); },
    { enableHighAccuracy: true, maximumAge: 3000 }
  );
}

function stopAudioGuide() {
  isAudioGuideActive = false;
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; }
  stopAudioStory();
  const btn = document.getElementById('audioGuideToggle');
  btn.classList.remove('guide-active', 'bg-emerald-950', 'border-emerald-400');
  document.getElementById('guideStatusText').textContent = 'OFF';
}

function updateUserPositionOnMap(lat, lng) {
  currentUserCoords = { lat, lng };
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
// 6. INISIALISASI PETA & RENDER KARTU LOKASI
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
  gangPathsLayer = L.layerGroup().addTo(map);

  map.on('click', function(e) {
    // Mode 1: Ambil titik koordinat form lokasi
    if (isPickingLocation) {
      document.getElementById('fLat').value = e.latlng.lat.toFixed(6);
      document.getElementById('fLng').value = e.latlng.lng.toFixed(6);
      isPickingLocation = false;
      document.getElementById('pickBanner').classList.add('hidden');
      map.getContainer().style.cursor = '';
      toggleAddModal(true);
      return;
    }

    // Mode 2: Gambar garis jalur mikro gang
    if (isDrawingPath) {
      draftPathCoords.push([Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))]);
      document.getElementById('pathPointCount').textContent = draftPathCoords.length;
      if (draftPathPolyline) map.removeLayer(draftPathPolyline);
      draftPathPolyline = L.polyline(draftPathCoords, { color: '#f97316', weight: 5, dashArray: '6, 6' }).addTo(map);
    }
  });
}

async function fetchAllData() {
  await Promise.all([fetchLocations(), fetchGangPaths(), fetchPassportStamps()]);
}

async function fetchLocations() {
  try {
    const res = await fetch(`/api/locations?role=${currentRole}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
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

  const stampedIds = new Set(userStamps.map(s => s.location_id));
  const approvedLocations = allLocations.filter(item => item.status === 'approved');

  const filtered = approvedLocations.filter(item => {
    const matchCat = cat === 'all' || item.category === cat;
    const matchKey = item.name.toLowerCase().includes(keyword) ||
                     item.gang_address.toLowerCase().includes(keyword) ||
                     (item.live_status || '').toLowerCase().includes(keyword);
    return matchCat && matchKey;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<p class="text-sm text-slate-400 text-center py-6">Tidak ada lokasi yang cocok.</p>`;
    return;
  }

  filtered.forEach(loc => {
    const style = categoryStyle[loc.category] || categoryStyle.fasilitas;
    const cleanPhone = (loc.phone || '').replace(/[^0-9]/g, '');
    const waText = encodeURIComponent(`Halo ${loc.name}, saya melihat info Anda di Tour The Gang Ditotrunan.`);
    const safeName = loc.name.replace(/'/g, "\\'");
    const safeStory = (loc.audio_story || loc.description || '').replace(/'/g, "\\'").replace(/\n/g, ' ');
    const safeLive = (loc.live_status || '').replace(/'/g, "\\'");
    const isStamped = stampedIds.has(loc.id);

    L.circle([loc.latitude, loc.longitude], {
      radius: loc.trigger_radius || 30,
      color: style.color, fillColor: style.color, fillOpacity: 0.08, weight: 1, dashArray: '4, 4'
    }).addTo(geofenceLayer);

    const customIcon = L.divIcon({
      className: '',
      html: `<div class="custom-pin" style="background:${style.color};width:34px;height:34px;font-size:15px;">${style.icon}</div>`,
      iconSize: [34, 34], iconAnchor: [17, 17]
    });

    const popupHtml = `
      <div class="min-w-[220px] space-y-1.5">
        <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100">${style.label}</span>
        <h3 class="font-bold text-sm text-slate-900">${loc.name}</h3>
        <p class="text-xs text-slate-600">${loc.gang_address}</p>
        ${loc.live_status ? `<div class="text-[11px] bg-amber-100 text-amber-900 p-1.5 rounded font-medium">${loc.live_status}</div>` : ''}
        <div class="grid grid-cols-2 gap-1 pt-1">
          <button onclick="playAudioStory('${safeName}', '${safeStory}')" class="bg-amber-400 text-slate-900 text-xs font-bold py-1.5 rounded">🎧 Cerita</button>
          <button onclick="checkInLocation(${loc.id}, '${safeName}', ${loc.latitude}, ${loc.longitude})" class="bg-indigo-600 text-white text-xs font-bold py-1.5 rounded">
            ${isStamped ? '✅ Tercap' : '🛂 Cap GPS'}
          </button>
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
          ${isStamped ? `<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 ml-1">✅ Tercap</span>` : ''}
          <h3 class="font-bold text-sm text-slate-900 mt-1">${loc.name}</h3>
          <p class="text-xs text-slate-500">${loc.gang_address}</p>
        </div>
        <div class="flex gap-1">
          <button type="button" onclick="event.stopPropagation(); playAudioStory('${safeName}', '${safeStory}')"
            class="text-[11px] bg-amber-400 hover:bg-amber-300 px-2 py-1 rounded font-bold text-slate-900" title="Putar Audio Pemandu">🎧</button>
          <button type="button" onclick="event.stopPropagation(); promptLiveStatus(${loc.id}, '${safeLive}')"
            class="text-[11px] bg-rose-100 hover:bg-rose-200 px-2 py-1 rounded text-rose-800" title="Update Live Status Gang">📢</button>
          <button type="button" onclick="event.stopPropagation(); openEditModal(${loc.id})"
            class="text-[11px] bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded text-slate-700" title="Edit">✏️</button>
          ${currentRole === 'admin' ? `
            <button type="button" onclick="event.stopPropagation(); deleteLocation(${loc.id}, '${safeName}')"
              class="text-[11px] bg-red-100 hover:bg-red-200 px-2 py-1 rounded text-red-700" title="Hapus">🗑️</button>
          ` : ''}
        </div>
      </div>

      <!-- Banner Live Status Real-Time -->
      ${loc.live_status ? `
        <div class="bg-amber-50 border border-amber-300 text-amber-950 text-xs px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2">
          <span>${loc.live_status}</span>
          <span class="text-[10px] font-bold uppercase text-amber-700 shrink-0">LIVE</span>
        </div>
      ` : ''}

      <p class="text-xs text-slate-600">${loc.description || ''}</p>

      <!-- Info Akses Mikro Gang -->
      <div class="text-[11px] text-slate-500 bg-slate-50 px-2.5 py-1 rounded border flex justify-between">
        <span>🛵 ${loc.access_note || 'Akses motor & pejalan kaki'}</span>
        <span>🕒 ${loc.open_hours || '-'}</span>
      </div>

      <!-- Baris Tombol Aksi + Check-in Paspor -->
      <div class="flex flex-wrap gap-1.5 pt-1">
        <button onclick="checkInLocation(${loc.id}, '${safeName}', ${loc.latitude}, ${loc.longitude})"
          class="${isStamped ? 'bg-indigo-100 text-indigo-800' : 'bg-indigo-600 hover:bg-indigo-500 text-white'} text-xs font-bold px-3 py-1.5 rounded-lg">
          ${isStamped ? '✅ Tercap' : '🛂 Check-in GPS'}
        </button>

        ${cleanPhone ? `
          <a href="https://wa.me/${cleanPhone}?text=${waText}" target="_blank" class="flex-1 text-center bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold py-1.5 rounded-lg">💬 WA</a>
          <a href="tel:+${cleanPhone}" class="bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold px-2.5 py-1.5 rounded-lg">📞</a>
        ` : ''}

        <a href="https://www.google.com/maps/dir/?api=1&destination=${loc.latitude},${loc.longitude}" target="_blank" class="bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold px-2.5 py-1.5 rounded-lg">🧭 Maps</a>
      </div>
    `;
    listEl.appendChild(card);
  });
}

// =========================================================
// 7. MODERASI ADMIN & MODAL FORM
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
        <p class="text-xs text-slate-600">${preview.gang_address} • ${preview.access_note || ''}</p>
        <p class="text-xs text-emerald-800 bg-emerald-50 p-2 rounded">🎧 <b>Audio:</b> "${preview.audio_story || '-'}"</p>
        <div class="flex gap-2 pt-2">
          <button onclick="processApproval(${item.id}, 'approve')" class="flex-1 bg-emerald-600 text-white text-xs font-bold py-2 rounded-lg">✅ Setujui</button>
          <button onclick="processApproval(${item.id}, 'reject')" class="flex-1 bg-rose-600 text-white text-xs font-bold py-2 rounded-lg">❌ Tolak</button>
        </div>
      </div>
    `;
  }).join('');
}

async function processApproval(id, action) {
  const res = await fetch('/api/locations', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, action, role: currentRole })
  });
  const result = await res.json();
  alert(result.message || result.error);
  fetchLocations();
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
  document.getElementById('fAccessNote').value = loc.access_note || '';
  document.getElementById('fLiveStatus').value = loc.live_status || '';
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
    access_note: document.getElementById('fAccessNote').value,
    live_status: document.getElementById('fLiveStatus').value,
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
    if (!res.ok) throw new Error(result.error);

    alert(result.message);
    document.getElementById('addForm').reset();
    document.getElementById('fId').value = '';
    toggleAddModal(false);
    fetchLocations();
  } catch (err) {
    alert('Gagal: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan Data';
  }
}

async function deleteLocation(id, name) {
  if (!confirm(`Hapus permanen titik "${name}"?`)) return;
  const res = await fetch(`/api/locations?id=${id}&role=${currentRole}`, { method: 'DELETE' });
  const result = await res.json();
  if (!res.ok) return alert(result.error);
  fetchLocations();
}

function focusLocation(lat, lng) { map.flyTo([lat, lng], 18); }

function locateUser() {
  if (!navigator.geolocation) return alert('Browser tidak mendukung GPS.');
  navigator.geolocation.getCurrentPosition(pos => {
    updateUserPositionOnMap(pos.coords.latitude, pos.coords.longitude);
    map.flyTo([pos.coords.latitude, pos.coords.longitude], 17);
  }, () => alert('Gagal membaca GPS. Pastikan izin lokasi aktif.'), { enableHighAccuracy: true });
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