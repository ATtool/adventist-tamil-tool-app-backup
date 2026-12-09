export function detectVideoPlatform(url) {
  const lower = String(url || '').toLowerCase();
  if (!lower) return { key: 'link', label: 'Video', icon: 'play-circle', color: '#00F0FF' };

  if (lower.includes('youtube.com/playlist') || (lower.includes('list=') && !extractYouTubeVideoId(url))) {
    return { key: 'youtube_playlist', label: 'YouTube Playlist', icon: 'list-circle', color: '#FF0000' };
  }
  if (lower.includes('youtube.com') || lower.includes('youtu.be')) {
    return { key: 'youtube', label: 'YouTube', icon: 'logo-youtube', color: '#FF0000' };
  }
  if (lower.includes('instagram.com')) {
    return { key: 'instagram', label: 'Instagram', icon: 'logo-instagram', color: '#E1306C' };
  }
  if (lower.includes('facebook.com') || lower.includes('fb.watch')) {
    return { key: 'facebook', label: 'Facebook', icon: 'logo-facebook', color: '#1877F2' };
  }
  if (lower.includes('whatsapp.com')) {
    return { key: 'whatsapp', label: 'WhatsApp', icon: 'logo-whatsapp', color: '#25D366' };
  }
  return { key: 'social', label: 'Social Video', icon: 'globe-outline', color: '#0A84FF' };
}

export function extractYouTubeVideoId(url) {
  const str = String(url || '').trim();
  if (!str) return null;

  const patterns = [
    /[?&]v=([a-zA-Z0-9_-]{11})/,
    /youtu\.be\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/shorts\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/live\/([a-zA-Z0-9_-]{11})/,
    /youtube\.com\/embed\/([a-zA-Z0-9_-]{11})/,
  ];

  for (const regex of patterns) {
    const match = str.match(regex);
    if (match?.[1]) return match[1];
  }
  return null;
}

export function getInstantThumbnailFromUrl(url) {
  const ytId = extractYouTubeVideoId(url);
  if (ytId) {
    return `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
  }
  return '';
}

/**
 * Resolves thumbnail, title, and creator name from a YouTube, Playlist, or Social Media URL.
 */
export async function fetchVideoMetadata(rawUrl) {
  const url = String(rawUrl || '').trim();
  if (!url) return { thumbnailUrl: '', title: '', creatorName: '' };

  let thumbnailUrl = getInstantThumbnailFromUrl(url);
  let title = '';
  let creatorName = '';

  // 1. Try YouTube oEmbed (works for both single videos and public playlists)
  if (url.toLowerCase().includes('youtube.com') || url.toLowerCase().includes('youtu.be')) {
    try {
      const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`);
      if (res.ok) {
        const data = await res.json();
        if (data?.thumbnail_url) thumbnailUrl = data.thumbnail_url;
        if (data?.title) title = data.title;
        if (data?.author_name) creatorName = data.author_name;
        if (thumbnailUrl) return { thumbnailUrl, title, creatorName };
      }
    } catch (e) {}
  }

  // 2. Try Noembed (supports YouTube, Vimeo, SoundCloud, etc.)
  try {
    const res = await fetch(`https://noembed.com/embed?url=${encodeURIComponent(url)}`);
    if (res.ok) {
      const data = await res.json();
      if (!thumbnailUrl && data?.thumbnail_url) thumbnailUrl = data.thumbnail_url;
      if (!title && data?.title) title = data.title;
      if (!creatorName && data?.author_name) creatorName = data.author_name;
      if (thumbnailUrl) return { thumbnailUrl, title, creatorName };
    }
  } catch (e) {}

  // 3. Fallback: Try reading OpenGraph tags (og:image / og:title) from social page HTML
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)',
      },
    });
    if (res.ok) {
      const html = await res.text();
      const ogImg =
        html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i)?.[1];
      const ogTitle =
        html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)?.[1] ||
        html.match(/<title>([^<]+)<\/title>/i)?.[1];

      if (!thumbnailUrl && ogImg) {
        thumbnailUrl = ogImg.replace(/&amp;/g, '&');
      }
      if (!title && ogTitle) {
        title = ogTitle.replace(/&amp;/g, '&').trim();
      }
    }
  } catch (e) {}

  return { thumbnailUrl, title, creatorName };
}
