import { createClient } from '@supabase/supabase-js';

// Mengambil kunci rahasia dari Environment Variables Vercel
const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

export default async function handler(req, res) {
  // Izinkan akses dari Frontend
  res.setHeader('Content-Type', 'application/json');

  // 1. GET: Ambil semua titik lokasi yang terverifikasi
  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from('locations')
      .select('*')
      .eq('is_verified', true)
      .order('tour_order', { ascending: true });

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  // 2. POST: Simpan titik lokasi baru dari warga/admin
  if (req.method === 'POST') {
    const { name, category, gang_address, latitude, longitude, phone, open_hours, description } = req.body;

    if (!name || !gang_address || !latitude || !longitude) {
      return res.status(400).json({ error: 'Nama, alamat gang, dan koordinat wajib diisi.' });
    }

    const { data, error } = await supabase
      .from('locations')
      .insert([{
        name: name.trim(),
        category,
        gang_address: gang_address.trim(),
        latitude: parseFloat(latitude),
        longitude: parseFloat(longitude),
        phone: (phone || '').replace(/[^0-9]/g, ''),
        open_hours: (open_hours || '08.00 - 17.00 WIB').trim(),
        description: (description || '').trim(),
        is_verified: true
      }])
      .select();

    if (error) return res.status(500).json({ error: error.message });
    return res.status(201).json(data[0]);
  }

  return res.status(405).json({ error: 'Method tidak diizinkan' });
}