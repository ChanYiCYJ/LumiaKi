import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { AdminIcon } from '@/components/admin/AdminIcon';
import '@/styles/media-display.css';

export interface AudioPlayerProps {
  src: string;
  title?: string;
  poster?: string;
  caption?: string;
  className?: string;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function isSafeAudioSrc(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  return /^(https?:\/\/|\/(?!\/)|blob:|data:audio\/)/i.test(trimmed);
}

/**
 * Unified public audio player: cover, title, play/pause, seekable progress
 * and caption. Uses the native audio element for decoding and all controls
 * are keyboard accessible buttons/range input. Playback never autoplays.
 */
export function AudioPlayer({ src, title, poster, caption, className }: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [failed, setFailed] = useState(false);
  const [coverFailed, setCoverFailed] = useState(false);
  const safeSrc = isSafeAudioSrc(src) ? src.trim() : '';
  const displayTitle = title?.trim() || '音频';
  const hasPoster = Boolean(poster && /^(https?:\/\/|\/(?!\/))/i.test(poster) && !coverFailed);

  useEffect(() => {
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setFailed(false);
    setCoverFailed(false);
  }, [src]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio || failed) return;
    if (audio.paused) {
      const result = audio.play();
      if (result && typeof result.catch === 'function') {
        result.catch(() => setFailed(true));
      }
    } else {
      audio.pause();
    }
  };

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    const next = Math.max(0, Math.min(value, duration || 0));
    try {
      audio.currentTime = next;
    } catch {
      // Some browsers reject seeking before metadata is loaded.
    }
    setCurrentTime(next);
  };

  const percent = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <figure className={['lumia-audio-player', className].filter(Boolean).join(' ')} data-lumia-audio>
      <span aria-hidden="true" className="lumia-audio-player__cover">
        {hasPoster ? (
          <img alt="" decoding="async" loading="lazy" onError={() => setCoverFailed(true)} src={poster} />
        ) : (
          <AdminIcon name="audio" size={20} />
        )}
      </span>
      <div className="lumia-audio-player__body">
        <div className="lumia-audio-player__head">
          <span className="lumia-audio-player__title">{displayTitle}</span>
          <span className="lumia-audio-player__time" aria-live="off">
            {formatTime(currentTime)} / {duration > 0 ? formatTime(duration) : '--:--'}
          </span>
        </div>
        {failed || !safeSrc ? (
          <p className="lumia-audio-player__error" role="status">
            {safeSrc ? '当前浏览器无法播放该音频，可下载原文件查看。' : '音频地址无效。'}
          </p>
        ) : (
          <div className="lumia-audio-player__controls">
            <button
              aria-label={playing ? '暂停' : '播放'}
              aria-pressed={playing}
              className="lumia-audio-player__toggle"
              onClick={toggle}
              type="button"
            >
              <AdminIcon name={playing ? 'pause' : 'play'} size={14} />
            </button>
            <div className="lumia-audio-player__seek-wrap">
              <input
                aria-label="播放进度"
                className="lumia-audio-player__seek"
                disabled={duration <= 0}
                max={duration > 0 ? duration : 1}
                min={0}
                onChange={(event) => seek(Number(event.target.value))}
                step={0.1}
                style={{ '--audio-progress': `${percent}%` } as CSSProperties}
                type="range"
                value={currentTime}
              />
            </div>
          </div>
        )}
        {caption?.trim() ? <figcaption className="lumia-audio-player__caption">{caption.trim()}</figcaption> : null}
      </div>
      <audio
        onDurationChange={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
        }}
        onError={() => {
          setFailed(true);
          setPlaying(false);
        }}
        onLoadedMetadata={(event) => {
          const value = event.currentTarget.duration;
          if (Number.isFinite(value) && value > 0) setDuration(value);
        }}
        onPause={() => setPlaying(false)}
        onPlay={() => setPlaying(true)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        preload="metadata"
        ref={audioRef}
        src={safeSrc || undefined}
      />
    </figure>
  );
}

export default AudioPlayer;
