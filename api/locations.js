import { createClient } from '@supabase/supabase-js';

const supabase = createClient(
  process.env.SUPABASE_URL,
  process.env.SUPABASE_ANON_KEY
);

export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');

  // 1. GET: Ambil lokasi (Admin melihat semua termasuk pending; Kontributor hanya melihat approved)
  if (req.method === 'GET') {
    const role = req.query.role || 'kontributor';

    let query = supabase
      .from('locations')
      .select('*')
      .order('tour_order', { ascending: true });

    if (role !== 'admin') {
      query = query.eq('status', 'approved');
    }

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json(data);
  }

  // 2. POST: Tambah lokasi baru
  // Jika Admin -> langsung 'approved'. Jika Kontributor -> status 'pending' (menunggu persetujuan Admin)
  if (req.method === 'POST') {
    const { name, category, gang_address, latitude, longitude, phone, open_hours, description, role, userEmail } = req.body;

    if (!name || !gang_address || !latitude || !longitude) {
      return res.status(400).json({ error: 'Nama, alamat gang, dan koordinat wajib diisi.' });
    }

    const initialStatus = role === 'admin' ? 'approved' : 'pending';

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
        : 'Usulan lokasi baru terkirim dan menunggu persetujuan Admin.'
    });
  }

  // 3. PUT: Edit lokasi atau Proses Persetujuan Admin (Approve / Reject)
  if (req.method === 'PUT') {
    const { action, id, role, name, category, gang_address, latitude, longitude, phone, open_hours, description } = req.body;

    if (!id) return res.status(400).json({ error: 'ID lokasi wajib disertakan.' });

    // A. KHUSUS ADMIN: Setujui usulan titik baru atau usulan edit
    if (action === 'approve' && role === 'admin') {
      const { data: current, error: fetchErr } = await supabase
        .from('locations')
        .select('*')
        .eq('id', id)
        .single();

      if (fetchErr) return res.status(500).json({ error: fetchErr.message });

      // Jika ada draft perubahan (pending_edit), terapkan ke kolom utama
      const updatePayload = current.pending_edit
        ? { ...current.pending_edit, status: 'approved', is_verified: true, pending_edit: null }
        : { status: 'approved', is_verified: true };

      const { error } = await supabase.from('locations').update(updatePayload).eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Perubahan telah disetujui dan tayang di peta.' });
    }

    // B. KHUSUS ADMIN: Tolak usulan
    if (action === 'reject' && role === 'admin') {
      const { data: current } = await supabase.from('locations').select('*').eq('id', id).single();

      if (current && current.status === 'pending') {
        // Jika titik baru yang ditolak, hapus dari antrean
        await supabase.from('locations').delete().eq('id', id);
      } else {
        // Jika hanya usulan edit pada titik lama yang ditolak, hapus draft pending_edit saja
        await supabase.from('locations').update({ pending_edit: null }).eq('id', id);
      }
      return res.status(200).json({ message: 'Usulan perubahan ditolak.' });
    }

    // C. SIMPAN EDIT DATA LOKASI
    const editedFields = {
      name: name.trim(),
      category,
      gang_address: gang_address.trim(),
      latitude: parseFloat(latitude),
      longitude: parseFloat(longitude),
      phone: (phone || '').replace(/[^0-9]/g, ''),
      open_hours: (open_hours || '08.00 - 17.00 WIB').trim(),
      description: (description || '').trim()
    };

    if (role === 'admin') {
      // Admin langsung memperbarui data utama
      const { error } = await supabase
        .from('locations')
        .update({ ...editedFields, pending_edit: null })
        .eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Data lokasi berhasil diperbarui.' });
    } else {
      // Kontributor menyimpan perubahan ke kolom pending_edit (menunggu persetujuan Admin)
      const { error } = await supabase
        .from('locations')
        .update({ pending_edit: editedFields })
        .eq('id', id);
      if (error) return res.status(500).json({ error: error.message });
      return res.status(200).json({ message: 'Usulan perubahan terkirim dan menunggu persetujuan Admin.' });
    }
  }

  // 4. DELETE: Hapus lokasi (Hanya Admin)
  if (req.method === 'DELETE') {
    const { id, role } = req.query;
    if (role !== 'admin') {
      return res.status(403).json({ error: 'Hanya Admin yang berhak menghapus lokasi.' });
    }
    const { error } = await supabase.from('locations').delete().eq('id', id);
    if (error) return res.status(500).json({ error: error.message });
    return res.status(200).json({ message: 'Lokasi berhasil dihapus.' });
  }

  return res.status(405).json({ error: 'Method tidak diizinkan' });
}