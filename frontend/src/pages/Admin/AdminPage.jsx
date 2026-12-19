import AdminDashboard from './AdminDashboard';

function AdminPage({ admin, tracks }) {
  return (
    <AdminDashboard
      queue={admin.queue}
      stats={admin.stats}
      uploadingAll={admin.uploadingAll}
      onSelectFiles={admin.handleAdminFiles}
      onUpdateMetadata={admin.updateMetadata}
      onRemove={admin.removeQueueItem}
      onUploadSong={admin.uploadOne}
      onUploadAll={admin.uploadAll}
      onClearCompleted={admin.clearCompleted}
      tracks={tracks}
    />
  );
}

export default AdminPage;