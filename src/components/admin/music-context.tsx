"use client";

import { createContext, useContext, useEffect, useRef, useState, useCallback } from "react";

export interface Track {
  id: number;
  title: string;
  artist: string;
  cover: string;
  src: string;
}

const PAINTING = "https://api.nga.gov/iiif/510e78e8-2cb7-4e66-ba9f-4f3e9f1384d9/0,0,24912,13078/!1200,630/0/default.jpg";

export const TRACKS: Track[] = [
  {
    id: 1,
    title: "Heavy Head",
    artist: "The Orwells",
    cover: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/the-orwells-terrible-human-beings-1.webp",
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Heavy%20Head%20-%20The%20Orwells.mp3",
  },
  {
    id: 2,
    title: "Toujours",
    artist: "Dernière Volonté",
    cover: PAINTING,
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Toujours%20-%20Dernie%CC%80re%20Volonte%CC%81.mp3",
  },
  {
    id: 3,
    title: "Your Dog",
    artist: "Soccer Mommy",
    cover: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/a1223441986_16.webp",
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Your%20Dog%20-%20Soccer%20Mommy.mp3",
  },
  {
    id: 4,
    title: "Gold",
    artist: "Klee",
    cover: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/600x600bb.webp",
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Gold%20-%20Klee.mp3",
  },
  {
    id: 5,
    title: "Eugh",
    artist: "Porridge Radio",
    cover: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/600x600bb%20(1).webp",
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Eugh%20-%20Porridge%20Radio.mp3",
  },
  {
    id: 6,
    title: "Bye Bye Baby",
    artist: "Requin Chagrin",
    cover: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/600x600bb%20(2).webp",
    src: "https://s3.twcstorage.ru/5e559db6-b49dc67b-2ab0-4413-9567-c6e34e6a5bd4/Bye%20Bye%20Baby%20-%20Requin%20Chagrin.mp3",
  },
];

interface MusicContextValue {
  track: Track;
  isPlaying: boolean;
  progress: number;
  togglePlay: () => void;
  prev: () => void;
  next: () => void;
  seekTo: (pct: number) => void;
}

const MusicContext = createContext<MusicContextValue | null>(null);

export function MusicProvider({ children }: { children: React.ReactNode }) {
  const [trackIdx, setTrackIdx] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const track = TRACKS[trackIdx];

  // Создаём audio один раз
  useEffect(() => {
    audioRef.current = new Audio();
    return () => { audioRef.current?.pause(); };
  }, []);

  // Меняем src при смене трека
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const wasPlaying = isPlaying;
    audio.src = track.src;
    audio.load();
    if (wasPlaying) audio.play().catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackIdx]);

  // Подписываемся на события audio
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    const onTimeUpdate = () => {
      if (audio.duration) setProgress(audio.currentTime / audio.duration * 100);
    };
    const onEnded = () => {
      setTrackIdx(i => (i + 1) % TRACKS.length);
    };
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("ended", onEnded);
    return () => {
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("ended", onEnded);
    };
  }, []);

  const togglePlay = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      audio.play().catch(() => {});
      setIsPlaying(true);
    }
  }, [isPlaying]);

  const prev = useCallback(() => setTrackIdx(i => (i - 1 + TRACKS.length) % TRACKS.length), []);
  const next = useCallback(() => setTrackIdx(i => (i + 1) % TRACKS.length), []);

  const seekTo = useCallback((pct: number) => {
    const audio = audioRef.current;
    if (audio) audio.currentTime = pct * (audio.duration || 0);
  }, []);

  return (
    <MusicContext.Provider value={{ track, isPlaying, progress, togglePlay, prev, next, seekTo }}>
      {children}
    </MusicContext.Provider>
  );
}

export function useMusicPlayer() {
  const ctx = useContext(MusicContext);
  if (!ctx) throw new Error("useMusicPlayer must be used inside MusicProvider");
  return ctx;
}
