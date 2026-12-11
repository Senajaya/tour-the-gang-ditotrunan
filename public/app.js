const DITOTRUNAN_CENTER = [-8.1335, 113.2248];
const map = L.map('map').setView(DITOTRUNAN_CENTER, 16);

const osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; OpenStreetMap'
}).addTo(map);

const satelitLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
  maxZoom: 19,
  attribution: '&copy; Esri Satellite'
});

L.control.layers({ "Peta Jalan (OSM)": osmLayer, "Citra Satelit": satelitLayer }).addTo(map);

let allLocations = [];
let markersLayer = L.layerGroup().addTo(map);
let tourLine = null;
let userMarker = null;
let isPickingLocation = false;

const categoryStyle = {
  layanan:   { color: '#047857', label: 'Layanan Publik', icon: '🏛️' },
  kuliner:   { color: '#d97706', label: 'Kuliner & UMKM', icon: '🍜' },
  kesehatan: { color: '#dc2626', label: 'Kesehatan',      icon: '🏥' },
  fasilitas: { color: '#2563eb', label: 'Fasilitas Umum', icon: '🕌' }
};

// 1. Ambil Data dari Backend (/api/locations)
async function fetchLocations() {
  try {
    const res = await fetch('/api/locations');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Gagal memuat data');
    allLocations = data;
    renderLocations();
  } catch (err) {
    document.getElementById('locationList').innerHTML =
      `<div class="p-4 bg-red-50 text-red-700 text-xs rounded-lg">Gagal terhubung ke API Backend: ${err.message}</div>`;
  }
}

// 2. Render Daftar Kartu & Marker Peta
function renderLocations() {
  const keyword = document.getElementById('searchInput').value.toLowerCase();
  const cat = document.getElementById('categoryFilter').value;
  const listEl = document.getElementById('locationList');

  markersLayer.clearLayers();
  listEl.innerHTML = '';

  const filtered = allLocations.filter(item => {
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

    const customIcon = L.divIcon({
      className: '',
      html: `<div class="custom-pin" style="background:${style.color};width:34px;height:34px;font-size:15px;">${style.icon}</div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17]
    });

    const popupHtml = `
      <div class="min-w-[200px] space-y-1.5">
        <span class="text-[10px] font-bold uppercase px-2 py-0.5 rounded bg-slate-100">${style.label}</span>
        <h3 class="font-bold text-sm text-slate-900">${loc.name}</h3>
        <p class="text-xs text-slate-600">${loc.gang_address}</p>
        <p class="text-[11px] font-mono text-slate-500">${loc.latitude}, ${loc.longitude}</p>
        <div class="pt-1 flex gap-1.5">
          ${cleanPhone ? `<a href="https://wa.me/${cleanPhone}?text=${waText}" target="_blank" class="flex-1 text-center bg-emerald-600 text-white text-xs font-semibold py-1.5 rounded">WhatsApp</a>` : ''}
          ${cleanPhone ? `<a href="tel:+${cleanPhone}" class="px-2.5 bg-slate-200 text-slate-800 text-xs font-semibold py-1.5 rounded">Telp</a>` : ''}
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
          <h3 class="font-bold text-sm text-slate-900 mt-1">${loc.name}</h3>
          <p class="text-xs text-slate-500">${loc.gang_address}</p>
        </div>
        <button type="button" onclick="event.stopPropagation(); copyCoord('${loc.latitude}, ${loc.longitude}')"
          class="text-[11px] bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded font-mono text-slate-600">📋 Salin</button>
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

function focusLocation(lat, lng) { map.flyTo([lat, lng], 18); }

function copyCoord(text) {
  navigator.clipboard.writeText(text);
  alert('Koordinat berhasil disalin: ' + text);
}

function locateUser() {
  if (!navigator.geolocation) return alert('Browser Anda tidak mendukung GPS.');
  navigator.geolocation.getCurrentPosition(pos => {
    const { latitude, longitude } = pos.coords;
    if (userMarker) map.removeLayer(userMarker);
    userMarker = L.circleMarker([latitude, longitude], {
      radius: 9, fillColor: '#2563eb', color: '#ffffff', weight: 3, fillOpacity: 1
    }).addTo(map).bindPopup('<b>Posisi Anda Sekarang</b>').openPopup();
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
    .filter(l => l.tour_order > 0)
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

map.on('click', function(e) {
  if (!isPickingLocation) return;
  document.getElementById('fLat').value = e.latlng.lat.toFixed(6);
  document.getElementById('fLng').value = e.latlng.lng.toFixed(6);
  isPickingLocation = false;
  document.getElementById('pickBanner').classList.add('hidden');
  map.getContainer().style.cursor = '';
  toggleAddModal(true);
});

// 3. Kirim Data Baru ke Backend (/api/locations)
async function saveLocation(e) {
  e.preventDefault();
  const btn = document.getElementById('submitBtn');
  btn.disabled = true;
  btn.textContent = 'Menyimpan...';

  const payload = {
    name: document.getElementById('fName').value,
    category: document.getElementById('fCategory').value,
    gang_address: document.getElementById('fAddress').value,
    latitude: document.getElementById('fLat').value,
    longitude: document.getElementById('fLng').value,
    phone: document.getElementById('fPhone').value,
    open_hours: document.getElementById('fHours').value,
    description: document.getElementById('fDesc').value
  };

  try {
    const res = await fetch('/api/locations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const result = await res.json();
    if (!res.ok) throw new Error(result.error || 'Gagal menyimpan');

    document.getElementById('addForm').reset();
    toggleAddModal(false);
    fetchLocations();
  } catch (err) {
    alert('Gagal menyimpan: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Simpan ke Database';
  }
}

fetchLocations();