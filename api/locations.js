import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

// Helper untuk membersihkan dan memvalidasi payload lokasi
function sanitizeLocationPayload(body) {
  const lat = parseFloat(body.latitude);
  const lng = parseFloat(body.longitude);

  if (!body.name || !body.gang_address || Number.isNaN(lat) || Number.isNaN(lng)) {
    return { error: 'Nama lokasi, alamat gang, dan koordinat (Latitude/Longitude) yang valid wajib diisi.' };
  }

  const radius = parseInt(body.trigger_radius, 10);
  const tourOrder = parseInt(body.tour_order, 10);

  return {
    data: {
      name: String(body.name).trim(),
      category: String(body.category || 'fasilitas').trim(),
      gang_address: String(body.gang_address).trim(),
      latitude: lat,
      longitude: lng,
      phone: String(body.phone || '').replace(/[^0-9]/g, ''),
      open_hours: String(body.open_hours || '08.00 - 17.00 WIB').trim(),
      description: String(body.description || '').trim(),
      audio_story: String(body.audio_story || '').trim(),
      trigger_radius: Number.isNaN(radius) ? 30 : Math.max(10, Math.min(200, radius)),
      tour_order: Number.isNaN(tourOrder) ? 0 : tourOrder
    }
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  // =========================================================
  // 1. GET: Ambil lokasi (Admin melihat semua; Kontributor hanya 'approved')
  // =========================================================
  if (req.method === 'GET') {
    const role = req.query.role || 'kontributor';

    let query = supabase
      .from('locations')
      .select('*')
      .order('tour_order', { ascending: true })
      .order('id', { ascending: true });

    if (role !== 'admin') {
      query = query.eq('status', 'approved');
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  // =========================================================
  // 2. POST: Tambah lokasi baru + naskah audio_story
  // =========================================================
  if (req.method === 'POST') {
    const { role, userEmail } = req.body;
    const { data: cleanData, error: validationErr } = sanitizeLocationPayload(req.body);

    if (validationErr) {
      return res.status(400).json({ error: validationErr });
    }

    const initialStatus = role === 'admin' ? 'approved' : 'pending';

    const { data, error } = await supabase
      .from('locations')
      .insert([{
        ...cleanData,
        status: initialStatus,
        is_verified: initialStatus === 'approved',
        submitted_by: userEmail || 'anonim'
      }])
      .select();

    if (error) return res.status(500).json({ error: error.message });

    return res.status(201).json({
      location: data[0],
      message: role === 'admin'
        ? 'Lokasi dan naskah audio pemandu berhasil ditambahkan.'
        : 'Usulan lokasi & cerita audio terkirim dan menunggu persetujuan Admin.'
    });
  }

  // =========================================================
  // 3. PUT: Edit lokasi atau Proses Persetujuan Admin (Approve / Reject)
  // =========================================================
  if (req.method === 'PUT') {
    const { action, id, role } = req.body;

    if (!id) {
      return res.status(400).json({ error: 'ID lokasi wajib disertakan.' });
    }

    // A. KHUSUS ADMIN: Setujui usulan titik baru atau usulan perubahan
    if (action === 'approve') {
      if (role !== 'admin') {
        return res.status(403).json({ error: 'Hanya Admin yang berhak menyetujui perubahan.' });
      }

      const { data: current, error: fetchErr } = await supabase
        .from('locations')
        .select('*')
        .eq('id', id)
        .single();

      if (fetchErr || !current) {
        return res.status(404).json({ error: 'Data lokasi tidak ditemukan.' });
      }

      // Gabungkan draft pending_edit ke data utama jika merupakan usulan edit
      const updatePayload = current.pending_edit
        ? { ...current.pending_edit, status: 'approved', is_verified: true, pending_edit: null }
        : { status: 'approved', is_verified: true };

      const { error } = await supabase
        .from('locations')
        .update(updatePayload)
        .eq('id', id);

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Perubahan telah disetujui dan langsung tayang di peta.' });
    }

    // B. KHUSUS ADMIN: Tolak usulan
    if (action === 'reject') {
      if (role !== 'admin') {
        return res.status(403).json({ error: 'Hanya Admin yang berhak menolak perubahan.' });
      }

      const { data: current, error: fetchErr } = await supabase
        .from('locations')
        .select('*')
        .eq('id', id)
        .single();

      if (fetchErr || !current) {
        return res.status(404).json({ error: 'Data lokasi tidak ditemukan.' });
      }

      if (current.status === 'pending') {
        await supabase.from('locations').delete().eq('id', id);
      } else {
        await supabase.from('locations').update({ pending_edit: null }).eq('id', id);
      }

      return res.status(200).json({ message: 'Usulan perubahan ditolak.' });
    }

    // C. SIMPAN PERUBAHAN DATA LOKASI (Admin langsung update, Kontributor masuk pending_edit)
    const { data: editedFields, error: validationErr } = sanitizeLocationPayload(req.body);
    if (validationErr) {
      return res.status(400).json({ error: validationErr });
    }

    if (role === 'admin') {
      const { error } = await supabase
        .from('locations')
        .update({ ...editedFields, pending_edit: null })
        .eq('id', id);

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Data lokasi dan naskah audio berhasil diperbarui.' });
    } else {
      const { error } = await supabase
        .from('locations')
        .update({ pending_edit: editedFields })
        .eq('id', id);

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Usulan perubahan terkirim dan menunggu persetujuan Admin.' });
    }
  }

  // =========================================================
  // 4. DELETE: Hapus lokasi (Hanya Admin)
  // =========================================================
  if (req.method === 'DELETE') {
    const { id, role } = req.query;

    if (!id) {
      return res.status(400).json({ error: 'ID lokasi wajib disertakan.' });
    }
    if (role !== 'admin') {
      return res.status(403).json({ error: 'Hanya Admin yang berhak menghapus lokasi.' });
    }

    const { error } = await supabase
      .from('locations')
      .delete()
      .eq('id', id);

    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ message: 'Lokasi berhasil dihapus.' });
  }

  return res.status(405).json({ error: 'Method tidak diizinkan' });
}