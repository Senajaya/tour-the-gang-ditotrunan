import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

function sanitizeLocationPayload(body) {
  const lat = parseFloat(body.latitude);
  const lng = parseFloat(body.longitude);

  if (!body.name || !body.gang_address || Number.isNaN(lat) || Number.isNaN(lng)) {
    return { error: 'Nama lokasi, alamat gang, dan koordinat yang valid wajib diisi.' };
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
      access_note: String(body.access_note || 'Akses motor & pejalan kaki').trim(),
      live_status: String(body.live_status || '').trim(),
      live_status_updated_at: body.live_status ? new Date().toISOString() : null,
      trigger_radius: Number.isNaN(radius) ? 30 : Math.max(10, Math.min(200, radius)),
      tour_order: Number.isNaN(tourOrder) ? 0 : tourOrder
    }
  };
}

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  const resource = req.query.resource || req.body?.resource || 'locations';

  // =========================================================
  // RESOURCE A: PASPOR DIGITAL & CHECK-IN GPS
  // =========================================================
  if (resource === 'passport') {
    if (req.method === 'GET') {
      const { user_id } = req.query;
      if (!user_id) return res.status(400).json({ error: 'user_id wajib disertakan.' });

      const { data, error } = await supabase
        .from('passport_stamps')
        .select('id, location_id, checked_in_at, locations(name, gang_address, category)')
        .eq('user_id', user_id)
        .order('checked_in_at', { ascending: false });

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      const { user_id, user_email, location_id } = req.body;
      if (!user_id || !location_id) {
        return res.status(400).json({ error: 'Data pengguna dan lokasi wajib diisi.' });
      }

      const { data, error } = await supabase
        .from('passport_stamps')
        .upsert([{ user_id, user_email, location_id }], { onConflict: 'user_id,location_id' })
        .select();

      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ stamp: data[0], message: '🎉 Cap Paspor berhasil dikumpulkan!' });
    }
  }

  // =========================================================
  // RESOURCE B: PETA JALUR KHUSUS GANG (MICRO-NAVIGATION)
  // =========================================================
  if (resource === 'paths') {
    if (req.method === 'GET') {
      const { data, error } = await supabase
        .from('gang_paths')
        .select('*')
        .order('id', { ascending: true });

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json(data);
    }

    if (req.method === 'POST') {
      const { name, path_type, condition_note, coordinates, created_by } = req.body;
      if (!name || !Array.isArray(coordinates) || coordinates.length < 2) {
        return res.status(400).json({ error: 'Nama jalur dan minimal 2 titik koordinat wajib diisi.' });
      }

      const { data, error } = await supabase
        .from('gang_paths')
        .insert([{
          name: name.trim(),
          path_type: path_type || 'jalan_kaki',
          condition_note: (condition_note || '').trim(),
          coordinates,
          created_by: created_by || 'warga'
        }])
        .select();

      if (error) return res.status(500).json({ error: error.message });
      return res.status(201).json({ path: data[0], message: 'Jalur khusus gang berhasil dipetakan!' });
    }

    if (req.method === 'DELETE') {
      const { id, role } = req.query;
      if (role !== 'admin') return res.status(403).json({ error: 'Hanya Admin yang dapat menghapus jalur.' });
      const { error } = await supabase.from('gang_paths').delete().eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Jalur gang dihapus.' });
    }
  }

  // =========================================================
  // RESOURCE C: LOKASI, LIVE STATUS, & MODERASI ADMIN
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

  if (req.method === 'POST') {
    const { role, userEmail } = req.body;
    const { data: cleanData, error: validationErr } = sanitizeLocationPayload(req.body);
    if (validationErr) return res.status(400).json({ error: validationErr });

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
        ? 'Lokasi berhasil ditambahkan dan langsung tayang.'
        : 'Usulan lokasi terkirim dan menunggu persetujuan Admin.'
    });
  }

  if (req.method === 'PUT') {
    const { action, id, role, live_status } = req.body;
    if (!id) return res.status(400).json({ error: 'ID lokasi wajib disertakan.' });

    // Update Cepat Live Status (Bisa dilakukan langsung oleh warga/kontributor/admin)
    if (action === 'update_live_status') {
      const { error } = await supabase
        .from('locations')
        .update({
          live_status: String(live_status || '').trim(),
          live_status_updated_at: new Date().toISOString()
        })
        .eq('id', id);

      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: '📢 Live Status gang berhasil diperbarui!' });
    }

    // Persetujuan Admin
    if (action === 'approve') {
      if (role !== 'admin') return res.status(403).json({ error: 'Hanya Admin yang berhak menyetujui.' });
      const { data: current, error: fetchErr } = await supabase.from('locations').select('*').eq('id', id).single();
      if (fetchErr || !current) return res.status(404).json({ error: 'Data tidak ditemukan.' });

      const updatePayload = current.pending_edit
        ? { ...current.pending_edit, status: 'approved', is_verified: true, pending_edit: null }
        : { status: 'approved', is_verified: true };

      const { error } = await supabase.from('locations').update(updatePayload).eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Perubahan disetujui dan tayang di peta.' });
    }

    if (action === 'reject') {
      if (role !== 'admin') return res.status(403).json({ error: 'Hanya Admin yang berhak menolak.' });
      const { data: current } = await supabase.from('locations').select('*').eq('id', id).single();
      if (current?.status === 'pending') {
        await supabase.from('locations').delete().eq('id', id);
      } else {
        await supabase.from('locations').update({ pending_edit: null }).eq('id', id);
      }
      return res.status(200).json({ message: 'Usulan perubahan ditolak.' });
    }

    // Simpan Edit Lengkap
    const { data: editedFields, error: validationErr } = sanitizeLocationPayload(req.body);
    if (validationErr) return res.status(400).json({ error: validationErr });

    if (role === 'admin') {
      const { error } = await supabase.from('locations').update({ ...editedFields, pending_edit: null }).eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Data lokasi berhasil diperbarui.' });
    } else {
      const { error } = await supabase.from('locations').update({ pending_edit: editedFields }).eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Usulan perubahan terkirim menunggu persetujuan Admin.' });
    }
  }

  if (req.method === 'DELETE') {
    const { id, role } = req.query;
    if (role !== 'admin') return res.status(403).json({ error: 'Hanya Admin yang berhak menghapus lokasi.' });
    const { error } = await supabase.from('locations').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ message: 'Lokasi berhasil dihapus.' });
  }

  return res.status(405).json({ error: 'Method tidak diizinkan' });
}