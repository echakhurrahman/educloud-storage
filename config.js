/* Konfigurasi aplikasi Bucket Storage Universitas Pamulang. */
window.APP_CONFIG = Object.freeze({
  appName: 'Bucket Storage',
  institutionName: 'Universitas Pamulang',
  supabaseUrl: 'https://kohaeljhlobecwpjfegl.supabase.co',
  supabaseKey: 'sb_publishable_u2OzvexOD71qFTbyDwcFLQ_-teSUihd',
  databaseName: 'unpam-bucket-storage',
  databaseVersion: 1,
  defaultBuckets: [
    {
      name: 'bucket-akademik',
      folders: ['Data_Mahasiswa', 'Data_Nilai', 'Kartu_Rencana_Studi', 'Transkrip_Nilai']
    },
    {
      name: 'bucket-dosen',
      folders: ['Data_Dosen', 'RPS', 'Materi_Pengajaran']
    },
    {
      name: 'bucket-materi',
      folders: ['Pertemuan_01_07', 'Pertemuan_08_14', 'Modul_Praktikum']
    },
    {
      name: 'bucket-administrasi',
      folders: ['Surat_Keputusan', 'Administrasi_Umum', 'Kepegawaian']
    },
    {
      name: 'bucket-arsip',
      folders: ['Arsip_Semester', 'Laporan_Evaluasi', 'Dokumen_Akreditasi']
    }
  ],
  allowedExtensions: ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg'],
  maxFileSizeBytes: 100 * 1024 * 1024
});
