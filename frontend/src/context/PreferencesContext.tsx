import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api/client';
import { useAuth } from './AuthContext';

interface PreferencesContextValue {
  lowMotion: boolean;
  lang: 'en' | 'fa';
  chatOpen: boolean;
  setChatOpen: React.Dispatch<React.SetStateAction<boolean>>;
  toggleLowMotion: () => void;
  toggleLang: () => void;
}

const PreferencesContext = createContext<PreferencesContextValue | null>(null);

export const PreferencesProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const [lowMotion, setLowMotion] = useState<boolean>(() => {
    const saved = localStorage.getItem('shafaq_low_motion');
    if (saved !== null) return saved === 'true';
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [lang, setLang] = useState<'en' | 'fa'>(() => {
    const saved = localStorage.getItem('shafaq_lang');
    return saved === 'fa' ? 'fa' : 'en';
  });
  const [chatOpen, setChatOpen] = useState(false);

  useEffect(() => {
    if (user?.preferences) {
      setLowMotion(Boolean(user.preferences.low_motion));
      if (user.preferences.lang === 'fa' || user.preferences.lang === 'en') {
        setLang(user.preferences.lang);
      }
    }
  }, [user]);

  useEffect(() => {
    document.body.classList.toggle('low-motion', lowMotion);
    localStorage.setItem('shafaq_low_motion', String(lowMotion));
  }, [lowMotion]);

  useEffect(() => {
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    localStorage.setItem('shafaq_lang', lang);
  }, [lang]);

  const toggleLowMotion = useCallback(() => {
    setLowMotion((prev) => {
      const next = !prev;
      if (user) {
        api.updatePreferences({ low_motion: next }).catch(() => {});
      }
      return next;
    });
  }, [user]);

  const toggleLang = useCallback(() => {
    setLang((prev) => {
      const next = prev === 'en' ? 'fa' : 'en';
      if (user) {
        api.updatePreferences({ lang: next }).catch(() => {});
      }
      return next;
    });
  }, [user]);

  return (
    <PreferencesContext.Provider
      value={{ lowMotion, lang, chatOpen, setChatOpen, toggleLowMotion, toggleLang }}
    >
      {children}
    </PreferencesContext.Provider>
  );
};

export function usePreferences() {
  const ctx = useContext(PreferencesContext);
  if (!ctx) throw new Error('usePreferences must be used within PreferencesProvider');
  return ctx;
}
