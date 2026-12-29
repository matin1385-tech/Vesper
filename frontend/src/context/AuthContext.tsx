import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getStoredToken, setStoredToken } from '../api/client';
import type { User } from '../types';
import { useToast } from './ToastContext';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string, confirm: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setAuthReady(true);
      return;
    }
    api
      .getMe()
      .then((me) => setUser(me))
      .catch(() => {
        setStoredToken(null);
        setUser(null);
      })
      .finally(() => setAuthReady(true));
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const res = await api.login(username, password);
      setStoredToken(res.token);
      setUser(res.user);
      queryClient.invalidateQueries();
      showToast(`Welcome back, ${res.user.username}.`);
    },
    [queryClient, showToast]
  );

  const register = useCallback(
    async (username: string, email: string, password: string, confirm: string) => {
      const res = await api.register(username, email, password, confirm);
      setStoredToken(res.token);
      setUser(res.user);
      queryClient.invalidateQueries();
      showToast(`Welcome to Shafaq, ${res.user.username}.`);
    },
    [queryClient, showToast]
  );

  const logout = useCallback(() => {
    setStoredToken(null);
    setUser(null);
    queryClient.removeQueries({ queryKey: ['watchlist'] });
    queryClient.removeQueries({ queryKey: ['continue-watching'] });
    queryClient.invalidateQueries({ queryKey: ['movies'] });
    showToast("You're logged out.");
  }, [queryClient, showToast]);

  return (
    <AuthContext.Provider value={{ user, authReady, login, register, logout }}>
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
