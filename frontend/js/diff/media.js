import { renderedUnifiedDiffs } from './state.js';

export function getMediaCategory(filePath) {
  if (!filePath || typeof filePath !== 'string') return null;
  const idx = filePath.lastIndexOf('.');
  if (idx === -1) return null;
  const ext = filePath.slice(idx + 1).toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico', 'avif'].includes(ext)) return 'image';
  if (['mp4', 'm4v', 'webm', 'mov', 'ogv'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'opus', 'flac', 'aac', 'm4a'].includes(ext)) return 'audio';
  return null;
}

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
}

export function renderMediaPreview(container, preview, filePath) {
  if (container && container.dataset) {
    delete container.dataset.diffRendered;
  }
  renderedUnifiedDiffs.delete(container);
  container.innerHTML = '';
  const wrap = document.createElement('div');
  wrap.className = 'media-preview-wrap';

  const stage = document.createElement('div');
  stage.className = 'media-preview-stage';

  const meta = document.createElement('div');
  meta.className = 'media-preview-meta';
  const sizeText = formatBytes(preview.sizeBytes);
  meta.textContent = [preview.mimeType, sizeText].filter(Boolean).join(' • ');

  if (preview.mediaType === 'image') {
    stage.classList.add('is-image');
    const img = document.createElement('img');
    img.className = 'media-preview-img';
    img.src = preview.dataUrl;
    img.alt = filePath || 'Image preview';
    img.addEventListener('load', () => {
      if (img.naturalWidth && img.naturalHeight) {
        meta.textContent = [
          preview.mimeType,
          img.naturalWidth + ' × ' + img.naturalHeight,
          sizeText,
        ].filter(Boolean).join(' • ');
      }
    });
    stage.appendChild(img);
  } else if (preview.mediaType === 'video') {
    const video = document.createElement('video');
    video.className = 'media-preview-video';
    video.src = preview.dataUrl;
    video.controls = true;
    video.preload = 'metadata';
    stage.appendChild(video);
  } else if (preview.mediaType === 'audio') {
    const audio = document.createElement('audio');
    audio.className = 'media-preview-audio';
    audio.src = preview.dataUrl;
    audio.controls = true;
    audio.preload = 'metadata';
    stage.appendChild(audio);
  }

  wrap.appendChild(stage);
  wrap.appendChild(meta);
  container.appendChild(wrap);
}
