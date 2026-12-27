(() => {
  const api = window.pywebview?.api;
  if (!api?.get_output_folder) return;
  const controls = document.getElementById('integratedOutputControls');
  controls.hidden = false;
  const update = (folder) => {
    const label = document.getElementById('integratedOutputPath');
    label.textContent = folder.available ? `成片保存到：${folder.path}` : '尚未设置成片输出位置';
    label.title = folder.path;
    document.getElementById('integratedOpenOutput').disabled = !folder.available;
  };
  const failed = (error) => { document.getElementById('integratedOutputPath').textContent = error.message || String(error); };
  api.get_output_folder().then(update).catch(failed);
  document.getElementById('integratedChooseOutput').addEventListener('click', () => api.choose_output_folder().then(update).catch(failed));
  document.getElementById('integratedOpenOutput').addEventListener('click', () => api.open_output_folder().catch(failed));
})();
