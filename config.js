/* Konfigurasi aplikasi Bucket Storage Universitas Pamulang. */
window.APP_CONFIG = Object.freeze({
  appName: 'Bucket Storage',
  institutionName: 'Universitas Pamulang',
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
    { name: 'bucket-materi', folders: [] },
    { name: 'bucket-administrasi', folders: [] },
    { name: 'bucket-arsip', folders: [] }
  ],
  allowedExtensions: ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg'],
  maxFileSizeBytes: 100 * 1024 * 1024
});